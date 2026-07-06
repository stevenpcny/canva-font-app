import type { DesignEditing } from "@canva/design";
import { openDesign } from "@canva/design";

// 内置水印关键词（与 Chrome 插件保持一致），大小写不敏感
export const BUILTIN_WATERMARK_KEYWORDS = [
  "ai generated",
  "ai-generated",
  "elevenlabs",
];

// SDK 的 fontSize 单位是 px；Canva 界面字号框显示的是 pt（1pt = 4/3 px）。
// 用户输入按界面单位（pt）理解，内部转 px。位置（top/left）两边单位一致，无需换算。
const PX_PER_PT = 4 / 3;

export type PageResult = {
  pageNumber: number;
  status: "ok" | "locked" | "unsupported" | "error";
  changed: number;
  skippedWatermark: number;
  skippedBelowThreshold: number;
  lockedElements: number;
  error?: string;
  // 每项改动的 改前→改后 摘要
  samples: string[];
};

export type SizeMode =
  | { kind: "uniform"; target: number }
  | { kind: "split"; boundary: number; titleSize: number; bodySize: number };

export type ResizeOptions = {
  mode: SizeMode;
  // 只改当前字号 >= 该值的文本；0 表示全改
  minFontSize: number;
  userKeywords: string[];
  currentPageOnly: boolean;
  onProgress?: (done: number, total: number) => void;
};

export type PositionOptions = {
  x: number;
  y: number;
  userKeywords: string[];
  onProgress?: (done: number, total: number) => void;
};

function buildKeywords(userKeywords: string[]): string[] {
  return [
    ...BUILTIN_WATERMARK_KEYWORDS,
    ...userKeywords.map((k) => k.trim().toLowerCase()).filter(Boolean),
  ];
}

function isWatermark(text: string, keywords: string[]): boolean {
  const lower = text.toLowerCase();
  return keywords.some((k) => k && lower.includes(k));
}

function newResult(pageNumber: number): PageResult {
  return {
    pageNumber,
    status: "ok",
    changed: 0,
    skippedWatermark: 0,
    skippedBelowThreshold: 0,
    lockedElements: 0,
    samples: [],
  };
}

function collectTextElements(
  elements: Iterable<DesignEditing.AbsoluteElement>,
): {
  texts: DesignEditing.TextElement[];
  lockedCount: number;
} {
  const texts: DesignEditing.TextElement[] = [];
  let lockedCount = 0;
  for (const el of elements) {
    if (el.type === "text") {
      if (el.locked) {
        lockedCount++;
      } else {
        texts.push(el);
      }
    } else if (el.type === "group") {
      const inner: DesignEditing.GroupContentElement[] = [];
      el.contents.forEach((c) => inner.push(c));
      for (const c of inner) {
        if (c.type === "text") {
          if (el.locked || c.locked) {
            lockedCount++;
          } else {
            texts.push(c as DesignEditing.TextElement);
          }
        }
      }
    }
  }
  return { texts, lockedCount };
}

function readSizesPt(range: DesignEditing.TextElement["text"]): number[] {
  return range
    .readTextRegions()
    .map((r) => r.formatting?.fontSize)
    .filter((s): s is number => typeof s === "number")
    .map((px) => Math.round((px / PX_PER_PT) * 10) / 10);
}

function applyResizeToText(
  el: DesignEditing.TextElement,
  opts: ResizeOptions,
  keywords: string[],
  result: PageResult,
) {
  const range = el.text;
  const plaintext = range.readPlaintext();
  if (!plaintext.trim()) {
    return;
  }
  if (isWatermark(plaintext, keywords)) {
    result.skippedWatermark++;
    return;
  }
  const before = readSizesPt(range);
  if (opts.minFontSize > 0) {
    // 读不到字号时不套阈值，直接改（阈值只用于排除明确的小字）
    if (before.length > 0 && Math.max(...before) < opts.minFontSize) {
      result.skippedBelowThreshold++;
      return;
    }
  }
  let targetPt: number;
  if (opts.mode.kind === "uniform") {
    targetPt = opts.mode.target;
  } else {
    const cur = before.length > 0 ? Math.max(...before) : 0;
    targetPt = cur >= opts.mode.boundary ? opts.mode.titleSize : opts.mode.bodySize;
  }
  // 已经是目标字号则不动，避免无谓的脏数据提交
  if (before.length > 0 && before.every((s) => Math.abs(s - targetPt) < 0.5)) {
    return;
  }
  range.formatParagraph(
    { index: 0, length: plaintext.length },
    { fontSize: Math.round(targetPt * PX_PER_PT * 100) / 100 },
  );
  const after = readSizesPt(range);
  result.samples.push(
    `「${plaintext.slice(0, 10)}」${before.join("/") || "?"}→${after.join("/") || "?"}`,
  );
  result.changed++;
}

// 每页的处理函数：拿到页面元素列表，往 result 里记录改动
type PageProcessor = (
  elements: DesignEditing.AbsoluteElement[],
  result: PageResult,
) => void;

// 共享的多页遍历框架：all_pages 打开 → 逐页 openPage 处理 → 最后统一 sync
async function forEachPage(
  processor: PageProcessor,
  onProgress?: (done: number, total: number) => void,
): Promise<PageResult[]> {
  const results: PageResult[] = [];
  await openDesign({ type: "all_pages" }, async (session) => {
    const refs: DesignEditing.PageRef[] = [];
    session.pageRefs.forEach((r) => refs.push(r));
    const total = refs.length;

    for (let i = 0; i < total; i++) {
      const ref = refs[i]!;
      const result = newResult(i + 1);
      if (ref.type !== "absolute") {
        result.status = "unsupported";
      } else if (ref.locked) {
        result.status = "locked";
      } else {
        try {
          const response = await session.helpers.openPage(
            ref,
            async ({
              page,
            }: DesignEditing.OpenPageResult<DesignEditing.AbsolutePage>) => {
              const all: DesignEditing.AbsoluteElement[] = [];
              page.elements.forEach((el: DesignEditing.AbsoluteElement) =>
                all.push(el),
              );
              processor(all, result);
            },
          );
          if (response.status === "skipped") {
            result.status = "error";
            result.error = response.reason;
          }
        } catch (e) {
          result.status = "error";
          result.error = e instanceof Error ? e.message : String(e);
        }
      }
      results.push(result);
      onProgress?.(i + 1, total);
    }

    // 官方范式：所有页的改动攒到最后一次性提交（openPage 回调内禁止 sync）
    if (results.some((r) => r.changed > 0)) {
      await session.sync();
    }
  });
  return results;
}

// 单页版本：current_page 模式有独立 sync
async function forCurrentPage(processor: PageProcessor): Promise<PageResult[]> {
  const result = newResult(0);
  await openDesign({ type: "current_page" }, async (session) => {
    if (session.page.type !== "absolute") {
      result.status = "unsupported";
      return;
    }
    const all: DesignEditing.AbsoluteElement[] = [];
    session.page.elements.forEach((el) => all.push(el));
    processor(all, result);
    if (result.changed > 0) {
      await session.sync();
    }
  });
  return [result];
}

// ===== 功能 1：字幕字号（统一 / 标题正文分档）=====
export async function resizeCaptions(
  opts: ResizeOptions,
): Promise<PageResult[]> {
  const keywords = buildKeywords(opts.userKeywords);
  const processor: PageProcessor = (elements, result) => {
    const { texts, lockedCount } = collectTextElements(elements);
    result.lockedElements = lockedCount;
    for (const t of texts) {
      applyResizeToText(t, opts, keywords, result);
    }
  };
  return opts.currentPageOnly
    ? forCurrentPage(processor)
    : forEachPage(processor, opts.onProgress);
}

// ===== 功能 2：字幕位置统一 =====
// 字幕载体：含非水印文本的组（整组移动），或页面顶层的非水印文本元素
type MovableElement = DesignEditing.GroupElement | DesignEditing.TextElement;

function findPositionTargets(
  elements: DesignEditing.AbsoluteElement[],
  keywords: string[],
  result: PageResult,
): { el: MovableElement; label: string }[] {
  const targets: { el: MovableElement; label: string }[] = [];
  for (const el of elements) {
    if (el.type === "group") {
      const innerTexts: string[] = [];
      el.contents.forEach((c) => {
        if (c.type === "text") {
          innerTexts.push(c.text.readPlaintext());
        }
      });
      const captionTexts = innerTexts.filter(
        (t) => t.trim() && !isWatermark(t, keywords),
      );
      if (captionTexts.length > 0) {
        if (el.locked) {
          result.lockedElements++;
        } else {
          targets.push({ el, label: captionTexts[0]!.slice(0, 10) });
        }
      }
    } else if (el.type === "text") {
      const t = el.text.readPlaintext();
      if (!t.trim()) {
        continue;
      }
      if (isWatermark(t, keywords)) {
        result.skippedWatermark++;
        continue;
      }
      if (el.locked) {
        result.lockedElements++;
      } else {
        targets.push({ el, label: t.slice(0, 10) });
      }
    }
  }
  return targets;
}

export async function applyPositionAll(
  opts: PositionOptions,
): Promise<PageResult[]> {
  const keywords = buildKeywords(opts.userKeywords);
  const processor: PageProcessor = (elements, result) => {
    for (const { el, label } of findPositionTargets(
      elements,
      keywords,
      result,
    )) {
      const before = `(${Math.round(el.left)},${Math.round(el.top)})`;
      if (
        Math.round(el.left) === Math.round(opts.x) &&
        Math.round(el.top) === Math.round(opts.y)
      ) {
        continue;
      }
      el.left = opts.x;
      el.top = opts.y;
      result.samples.push(
        `「${label}」${before}→(${Math.round(opts.x)},${Math.round(opts.y)})`,
      );
      result.changed++;
    }
  };
  return forEachPage(processor, opts.onProgress);
}

// 读取当前页第一个字幕载体的位置，用于回填输入框
export async function readCurrentPosition(
  userKeywords: string[],
): Promise<{ x: number; y: number; label: string } | null> {
  const keywords = buildKeywords(userKeywords);
  let found: { x: number; y: number; label: string } | null = null;
  await openDesign({ type: "current_page" }, async (session) => {
    if (session.page.type !== "absolute") {
      return;
    }
    const all: DesignEditing.AbsoluteElement[] = [];
    session.page.elements.forEach((el) => all.push(el));
    const dummy = newResult(0);
    // 读取时不排除锁定元素：锁定组也能读位置
    for (const el of all) {
      if (el.type === "group") {
        const innerTexts: string[] = [];
        el.contents.forEach((c) => {
          if (c.type === "text") {
            innerTexts.push(c.text.readPlaintext());
          }
        });
        const cap = innerTexts.find(
          (t) => t.trim() && !isWatermark(t, keywords),
        );
        if (cap) {
          found = { x: el.left, y: el.top, label: cap.slice(0, 10) };
          return;
        }
      } else if (el.type === "text") {
        const t = el.text.readPlaintext();
        if (t.trim() && !isWatermark(t, keywords)) {
          found = { x: el.left, y: el.top, label: t.slice(0, 10) };
          return;
        }
      }
    }
    void dummy;
  });
  return found;
}
