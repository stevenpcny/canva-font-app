import type { DesignEditing } from "@canva/design";
import { openDesign } from "@canva/design";

// 内置水印关键词（与 Chrome 插件保持一致），大小写不敏感
export const BUILTIN_WATERMARK_KEYWORDS = [
  "ai generated",
  "ai-generated",
  "elevenlabs",
];

export type PageResult = {
  pageNumber: number;
  status: "ok" | "locked" | "unsupported" | "error";
  changed: number;
  skippedWatermark: number;
  skippedBelowThreshold: number;
  lockedElements: number;
  error?: string;
  // 诊断：每段文字的 改前→改后 字号（改后值为 formatParagraph 后立即读回的本地状态）
  samples: string[];
};

export type RunOptions = {
  targetFontSize: number;
  // 只改当前字号 >= 该值的文本；0 表示全改
  minFontSize: number;
  userKeywords: string[];
  onProgress?: (done: number, total: number) => void;
};

// SDK 的 fontSize 单位是 px；Canva 界面字号框显示的是 pt（1pt = 4/3 px）。
// 用户输入按界面单位（pt）理解，内部转 px。
const PX_PER_PT = 4 / 3;

function isWatermark(text: string, keywords: string[]): boolean {
  const lower = text.toLowerCase();
  return keywords.some((k) => k && lower.includes(k));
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

function applyToText(
  el: DesignEditing.TextElement,
  opts: RunOptions,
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
  const readSizesPt = () =>
    range
      .readTextRegions()
      .map((r) => r.formatting?.fontSize)
      .filter((s): s is number => typeof s === "number")
      .map((px) => Math.round((px / PX_PER_PT) * 10) / 10);
  if (opts.minFontSize > 0) {
    const sizes = readSizesPt();
    // 读不到字号时不套阈值，直接改（阈值只用于排除明确的小字）
    if (sizes.length > 0 && Math.max(...sizes) < opts.minFontSize) {
      result.skippedBelowThreshold++;
      return;
    }
  }
  const before = readSizesPt();
  range.formatParagraph(
    { index: 0, length: plaintext.length },
    { fontSize: Math.round(opts.targetFontSize * PX_PER_PT * 100) / 100 },
  );
  const after = readSizesPt();
  result.samples.push(
    `「${plaintext.slice(0, 10)}」${before.join("/") || "?"}→${after.join("/") || "?"}`,
  );
  result.changed++;
}

export async function resizeAllCaptions(
  opts: RunOptions,
): Promise<PageResult[]> {
  const keywords = [
    ...BUILTIN_WATERMARK_KEYWORDS,
    ...opts.userKeywords.map((k) => k.trim().toLowerCase()).filter(Boolean),
  ];
  const results: PageResult[] = [];

  await openDesign({ type: "all_pages" }, async (session) => {
    const refs: DesignEditing.PageRef[] = [];
    session.pageRefs.forEach((r) => refs.push(r));
    const total = refs.length;

    for (let i = 0; i < total; i++) {
      const ref = refs[i]!;
      const result: PageResult = {
        pageNumber: i + 1,
        status: "ok",
        changed: 0,
        skippedWatermark: 0,
        skippedBelowThreshold: 0,
        lockedElements: 0,
        samples: [],
      };
      if (ref.type !== "absolute") {
        result.status = "unsupported";
        results.push(result);
        opts.onProgress?.(i + 1, total);
        continue;
      }
      if (ref.locked) {
        result.status = "locked";
        results.push(result);
        opts.onProgress?.(i + 1, total);
        continue;
      }
      try {
        const response = await session.helpers.openPage(
          ref,
          async ({ page }: DesignEditing.OpenPageResult<DesignEditing.AbsolutePage>) => {
            const all: DesignEditing.AbsoluteElement[] = [];
            page.elements.forEach((el: DesignEditing.AbsoluteElement) =>
              all.push(el),
            );
            const { texts, lockedCount } = collectTextElements(all);
            result.lockedElements = lockedCount;
            for (const t of texts) {
              applyToText(t, opts, keywords, result);
            }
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
      results.push(result);
      opts.onProgress?.(i + 1, total);
    }

    // 官方范式：所有页的改动攒到最后一次性提交（openPage 回调内禁止 sync）
    if (results.some((r) => r.changed > 0)) {
      await session.sync();
    }
  });

  return results;
}

// 诊断用：只处理当前页（current_page 模式有独立 sync，用于隔离 all_pages 提交问题）
export async function resizeCurrentPage(
  opts: RunOptions,
): Promise<PageResult> {
  const keywords = [
    ...BUILTIN_WATERMARK_KEYWORDS,
    ...opts.userKeywords.map((k) => k.trim().toLowerCase()).filter(Boolean),
  ];
  const result: PageResult = {
    pageNumber: 0,
    status: "ok",
    changed: 0,
    skippedWatermark: 0,
    skippedBelowThreshold: 0,
    lockedElements: 0,
    samples: [],
  };
  await openDesign({ type: "current_page" }, async (session) => {
    if (session.page.type !== "absolute") {
      result.status = "unsupported";
      return;
    }
    const all: DesignEditing.AbsoluteElement[] = [];
    session.page.elements.forEach((el) => all.push(el));
    const { texts, lockedCount } = collectTextElements(all);
    result.lockedElements = lockedCount;
    for (const t of texts) {
      applyToText(t, opts, keywords, result);
    }
    if (result.changed > 0) {
      await session.sync();
    }
  });
  return result;
}
