import type { DesignEditing } from "@canva/design";
import { openDesign } from "@canva/design";

// 内置水印关键词（与 Chrome 插件保持一致），大小写不敏感
export const BUILTIN_WATERMARK_KEYWORDS = [
  "ai generated",
  "ai-generated",
  "elevenlabs",
];

// SDK 的 fontSize 单位是 px；Canva 界面字号框显示的是 pt（1pt = 4/3 px）。
// 字号相关的用户输入按界面单位（pt）处理，内部转 px。位置（top/left）两边单位一致。
const PX_PER_PT = 4 / 3;

// 分档时判定"存在标题/正文两簇"的最小间隙（占页高比例）。
// 上下两簇之间的空隙必须超过页高的这个比例，才认为该页有标题；
// 否则视为整页同一类（全正文），避免把逐句正文的最上面一句误判成标题。
const TITLE_GAP_RATIO = 0.1;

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

// 分档时标题/正文按每页内相对位置自动划分（靠上=标题，靠下=正文），无需绝对分界。
export type SizeMode =
  | { kind: "uniform"; target: number }
  | { kind: "split"; titleSize: number; bodySize: number };

export type ResizeOptions = {
  mode: SizeMode;
  // 只改当前字号 >= 该值的文本；0 表示全改
  minFontSize: number;
  userKeywords: string[];
  currentPageOnly: boolean;
  onProgress?: (done: number, total: number) => void;
};

export type PositionMode =
  // 整组移动：把含字幕的组（或顶层字幕文本）整体移到 (x,y)
  | { kind: "uniform"; x: number; y: number }
  // 分档逐段：每页内靠上的段对齐到标题位置，靠下的对齐到正文位置
  | {
      kind: "split";
      titleX: number;
      titleY: number;
      bodyX: number;
      bodyY: number;
    };

export type PositionOptions = {
  mode: PositionMode;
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

function readSizesPt(range: DesignEditing.TextElement["text"]): number[] {
  return range
    .readTextRegions()
    .map((r) => r.formatting?.fontSize)
    .filter((s): s is number => typeof s === "number")
    .map((px) => Math.round((px / PX_PER_PT) * 10) / 10);
}

// 一个字幕文本段的可操作单元：读绝对位置/字号、改字号、按绝对坐标定位。
// 组内元素坐标相对组原点，故换算 元素坐标 = 绝对坐标 − 组左上角。
type CaptionUnit = {
  label: string;
  absX: number;
  absY: number;
  fontPt: number;
  readSizesPt: () => number[];
  setAbsolute: (x: number, y: number) => void;
  setFontSize: (pt: number) => void;
};

function makeUnit(
  range: DesignEditing.TextElement["text"],
  plaintext: string,
  absX: number,
  absY: number,
  setLeftTop: (left: number, top: number) => void,
  gx: number,
  gy: number,
): CaptionUnit {
  const sizes = readSizesPt(range);
  return {
    label: plaintext.slice(0, 10),
    absX,
    absY,
    fontPt: sizes.length ? Math.max(...sizes) : 0,
    readSizesPt: () => readSizesPt(range),
    // 传入的是绝对坐标，换算回元素相对坐标（顶层元素 gx=gy=0）
    setAbsolute: (x, y) => setLeftTop(x - gx, y - gy),
    setFontSize: (pt) =>
      range.formatParagraph(
        { index: 0, length: plaintext.length },
        { fontSize: Math.round(pt * PX_PER_PT * 100) / 100 },
      ),
  };
}

// 收集页面里所有字幕文本段（含组内），过滤空文本/水印，统计锁定。
function collectCaptionUnits(
  elements: DesignEditing.ElementList,
  keywords: string[],
  result: PageResult,
  includeLocked: boolean,
): CaptionUnit[] {
  const units: CaptionUnit[] = [];
  elements.forEach((el) => {
    if (el.type === "group") {
      const gx = el.left;
      const gy = el.top;
      const gLocked = el.locked;
      el.contents.forEach((c) => {
        if (c.type !== "text") {
          return;
        }
        const t = c.text.readPlaintext();
        if (!t.trim()) {
          return;
        }
        if (isWatermark(t, keywords)) {
          result.skippedWatermark++;
          return;
        }
        if ((gLocked || c.locked) && !includeLocked) {
          result.lockedElements++;
          return;
        }
        units.push(
          makeUnit(
            c.text,
            t,
            gx + c.left,
            gy + c.top,
            (left, top) => {
              c.left = left;
              c.top = top;
            },
            gx,
            gy,
          ),
        );
      });
    } else if (el.type === "text") {
      const t = el.text.readPlaintext();
      if (!t.trim()) {
        return;
      }
      if (isWatermark(t, keywords)) {
        result.skippedWatermark++;
        return;
      }
      if (el.locked && !includeLocked) {
        result.lockedElements++;
        return;
      }
      units.push(
        makeUnit(
          el.text,
          t,
          el.left,
          el.top,
          (left, top) => {
            el.left = left;
            el.top = top;
          },
          0,
          0,
        ),
      );
    }
  });
  return units;
}

// 每页内相对划分标题：靠上的一簇为标题，其余为正文。
// - 多段：按 absY 排序，在最大间隙处切分；间隙需超过页高的 TITLE_GAP_RATIO 才算有标题，
//   否则整页视为正文（返回空集），避免逐句正文被误判。
// - 单段：页高已知时按页面上半判标题，否则视为正文。
function classifyTitles(
  units: CaptionUnit[],
  pageHeight: number | undefined,
): Set<CaptionUnit> {
  const titles = new Set<CaptionUnit>();
  if (units.length === 0) {
    return titles;
  }
  if (units.length === 1) {
    if (pageHeight && units[0]!.absY < pageHeight / 2) {
      titles.add(units[0]!);
    }
    return titles;
  }
  const sorted = [...units].sort((a, b) => a.absY - b.absY);
  let gapIdx = -1;
  let maxGap = -1;
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i]!.absY - sorted[i - 1]!.absY;
    if (gap > maxGap) {
      maxGap = gap;
      gapIdx = i;
    }
  }
  const threshold = pageHeight ? pageHeight * TITLE_GAP_RATIO : 0;
  if (maxGap < threshold) {
    return titles; // 无显著间隙 → 整页正文
  }
  for (let i = 0; i < gapIdx; i++) {
    titles.add(sorted[i]!);
  }
  return titles;
}

// 整组移动的载体（不分档位置用）：含非水印文本的组，或顶层字幕文本元素
type MovableElement = DesignEditing.GroupElement | DesignEditing.TextElement;

function findPositionTargets(
  elements: DesignEditing.ElementList,
  keywords: string[],
  result: PageResult,
): { el: MovableElement; label: string }[] {
  const targets: { el: MovableElement; label: string }[] = [];
  elements.forEach((el) => {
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
        return;
      }
      if (isWatermark(t, keywords)) {
        result.skippedWatermark++;
        return;
      }
      if (el.locked) {
        result.lockedElements++;
      } else {
        targets.push({ el, label: t.slice(0, 10) });
      }
    }
  });
  return targets;
}

// 每页的处理函数：拿到页面（含尺寸/元素），往 result 里记录改动
type PageProcessor = (
  page: DesignEditing.AbsolutePage,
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
              processor(page, result);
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
    processor(session.page, result);
    if (result.changed > 0) {
      await session.sync();
    }
  });
  return [result];
}

// ===== 功能 1：字幕字号（统一 / 按上下位置分档）=====
export async function resizeCaptions(
  opts: ResizeOptions,
): Promise<PageResult[]> {
  const keywords = buildKeywords(opts.userKeywords);
  const mode = opts.mode;
  const processor: PageProcessor = (page, result) => {
    const all = collectCaptionUnits(page.elements, keywords, result, false);
    // 先按阈值过滤，剩余的参与（可能的）标题/正文划分
    const eligible = all.filter((u) => {
      if (opts.minFontSize > 0 && u.fontPt > 0 && u.fontPt < opts.minFontSize) {
        result.skippedBelowThreshold++;
        return false;
      }
      return true;
    });
    const titles =
      mode.kind === "split"
        ? classifyTitles(eligible, page.dimensions?.height)
        : new Set<CaptionUnit>();
    for (const u of eligible) {
      const before = u.readSizesPt();
      const targetPt =
        mode.kind === "uniform"
          ? mode.target
          : titles.has(u)
            ? mode.titleSize
            : mode.bodySize;
      // 已是目标字号则不动，避免无谓的脏数据提交
      if (
        before.length > 0 &&
        before.every((s) => Math.abs(s - targetPt) < 0.5)
      ) {
        continue;
      }
      u.setFontSize(targetPt);
      const after = u.readSizesPt();
      result.samples.push(
        `「${u.label}」${before.join("/") || "?"}→${after.join("/") || "?"}`,
      );
      result.changed++;
    }
  };
  return opts.currentPageOnly
    ? forCurrentPage(processor)
    : forEachPage(processor, opts.onProgress);
}

// ===== 功能 2：字幕位置（整组统一 / 按上下位置分档）=====
export async function applyPositionAll(
  opts: PositionOptions,
): Promise<PageResult[]> {
  const keywords = buildKeywords(opts.userKeywords);
  const mode = opts.mode;
  const processor: PageProcessor = (page, result) => {
    if (mode.kind === "uniform") {
      for (const { el, label } of findPositionTargets(
        page.elements,
        keywords,
        result,
      )) {
        const before = `(${Math.round(el.left)},${Math.round(el.top)})`;
        if (
          Math.round(el.left) === Math.round(mode.x) &&
          Math.round(el.top) === Math.round(mode.y)
        ) {
          continue;
        }
        el.left = mode.x;
        el.top = mode.y;
        result.samples.push(
          `「${label}」${before}→(${Math.round(mode.x)},${Math.round(mode.y)})`,
        );
        result.changed++;
      }
      return;
    }
    // split：每页内靠上的段对齐到标题位置，靠下的对齐到正文位置
    const units = collectCaptionUnits(page.elements, keywords, result, false);
    const titles = classifyTitles(units, page.dimensions?.height);
    for (const u of units) {
      const isTitle = titles.has(u);
      const tx = isTitle ? mode.titleX : mode.bodyX;
      const ty = isTitle ? mode.titleY : mode.bodyY;
      if (
        Math.round(u.absX) === Math.round(tx) &&
        Math.round(u.absY) === Math.round(ty)
      ) {
        continue;
      }
      u.setAbsolute(tx, ty);
      result.samples.push(
        `「${u.label}」${isTitle ? "标" : "正"}(${Math.round(u.absX)},${Math.round(u.absY)})→(${Math.round(tx)},${Math.round(ty)})`,
      );
      result.changed++;
    }
  };
  return forEachPage(processor, opts.onProgress);
}

// 读取当前页某段字幕的绝对位置，用于回填输入框。
// which: any=第一段；title=当前页判为标题的第一段；body=判为正文的第一段。
export async function readCurrentPosition(
  userKeywords: string[],
  which: "any" | "title" | "body" = "any",
): Promise<{ x: number; y: number; label: string } | null> {
  const keywords = buildKeywords(userKeywords);
  let found: { x: number; y: number; label: string } | null = null;
  await openDesign({ type: "current_page" }, async (session) => {
    if (session.page.type !== "absolute") {
      return;
    }
    // 读取时包含锁定元素：锁定组也能读位置
    const units = collectCaptionUnits(
      session.page.elements,
      keywords,
      newResult(0),
      true,
    );
    let match: CaptionUnit | undefined;
    if (which === "any") {
      match = units[0];
    } else {
      const titles = classifyTitles(units, session.page.dimensions?.height);
      match = units.find((u) =>
        which === "title" ? titles.has(u) : !titles.has(u),
      );
    }
    if (match) {
      found = {
        x: Math.round(match.absX),
        y: Math.round(match.absY),
        label: match.label,
      };
    }
  });
  return found;
}
