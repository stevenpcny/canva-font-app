import { addPage } from "@canva/design";
import { CanvaError } from "@canva/error";

// addPage 限速 3 页/秒，留余量取 450ms 间隔
const ADD_PAGE_INTERVAL_MS = 450;

export async function addBlankPages(
  count: number,
  onProgress?: (done: number, total: number) => void,
): Promise<{ added: number; error?: string }> {
  let added = 0;
  for (let i = 0; i < count; i++) {
    try {
      await addPage({});
      added++;
      onProgress?.(added, count);
    } catch (e) {
      if (e instanceof CanvaError && e.code === "rate_limited") {
        // 撞限速：等一秒重试当前页
        await new Promise((r) => setTimeout(r, 1100));
        i--;
        continue;
      }
      const msg =
        e instanceof CanvaError && e.code === "quota_exceeded"
          ? "设计页数已达上限"
          : e instanceof Error
            ? e.message
            : String(e);
      return { added, error: msg };
    }
    if (i < count - 1) {
      await new Promise((r) => setTimeout(r, ADD_PAGE_INTERVAL_MS));
    }
  }
  return { added };
}
