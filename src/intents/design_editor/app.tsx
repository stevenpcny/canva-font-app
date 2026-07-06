import {
  Alert,
  Button,
  FormField,
  MultilineInput,
  NumberInput,
  ProgressBar,
  Rows,
  Text,
  Title,
} from "@canva/app-ui-kit";
import { useState } from "react";
import * as styles from "styles/components.css";
import type { PageResult } from "./resize_captions";
import { resizeAllCaptions, resizeCurrentPage } from "./resize_captions";

export const App = () => {
  const [targetFontSize, setTargetFontSize] = useState<number>(80);
  const [minFontSize, setMinFontSize] = useState<number>(0);
  const [keywordsText, setKeywordsText] = useState<string>("");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [results, setResults] = useState<PageResult[]>();
  const [error, setError] = useState<string>();

  const run = async (mode: "all" | "current") => {
    if (!targetFontSize || targetFontSize < 1 || targetFontSize > 800) {
      setError("目标字号需在 1–800 之间");
      return;
    }
    setRunning(true);
    setError(undefined);
    setResults(undefined);
    setProgress(undefined);
    const opts = {
      targetFontSize,
      minFontSize: minFontSize || 0,
      userKeywords: keywordsText.split(/[,，\n]/),
      onProgress: (done: number, total: number) => setProgress({ done, total }),
    };
    try {
      const res =
        mode === "all"
          ? await resizeAllCaptions(opts)
          : [await resizeCurrentPage(opts)];
      setResults(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  };

  const totals = results?.reduce(
    (acc, r) => {
      acc.changed += r.changed;
      acc.watermark += r.skippedWatermark;
      acc.locked += r.lockedElements;
      return acc;
    },
    { changed: 0, watermark: 0, locked: 0 },
  );
  const problemPages = results?.filter(
    (r) => r.status !== "ok" || r.lockedElements > 0,
  );

  return (
    <div className={styles.scrollContainer}>
      <Rows spacing="2u">
        <Title size="small">字幕字号统一</Title>
        <FormField
          label="目标字号"
          control={(props) => (
            <NumberInput
              {...props}
              value={targetFontSize}
              min={1}
              max={800}
              onChange={(v) => setTargetFontSize(v ?? 0)}
            />
          )}
        />
        <FormField
          label="只改当前字号 ≥ 此值的文字（0 = 全改）"
          control={(props) => (
            <NumberInput
              {...props}
              value={minFontSize}
              min={0}
              max={800}
              onChange={(v) => setMinFontSize(v ?? 0)}
            />
          )}
        />
        <FormField
          label="水印关键词（逗号/换行分隔；内置已跳过 AI generated、elevenlabs）"
          control={(props) => (
            <MultilineInput
              {...props}
              value={keywordsText}
              minRows={2}
              onChange={(v) => setKeywordsText(v)}
              placeholder="如：my-brand.com"
            />
          )}
        />
        <Button
          variant="primary"
          onClick={() => run("all")}
          loading={running}
          stretch
        >
          应用到所有页面
        </Button>
        <Button
          variant="secondary"
          onClick={() => run("current")}
          disabled={running}
          stretch
        >
          只改当前页（诊断）
        </Button>
        {progress && running && (
          <ProgressBar value={(progress.done / progress.total) * 100} />
        )}
        {error && <Alert tone="critical">{error}</Alert>}
        {results && totals && (
          <Rows spacing="1u">
            <Alert tone={problemPages?.length ? "warn" : "positive"}>
              完成：共 {results.length} 页，改了 {totals.changed} 段文字，跳过
              {totals.watermark} 处水印
              {totals.locked > 0 ? `，${totals.locked} 个元素被锁定未改` : ""}
            </Alert>
            {problemPages?.map((r) => (
              <Text key={r.pageNumber} size="small" tone="tertiary">
                第 {r.pageNumber} 页：
                {r.status === "locked" && "页面被锁定，跳过"}
                {r.status === "unsupported" && "页面类型不支持"}
                {r.status === "error" && `出错：${r.error}`}
                {r.status === "ok" &&
                  r.lockedElements > 0 &&
                  `${r.lockedElements} 个文本被锁定未改`}
              </Text>
            ))}
            {results.flatMap((r) =>
              r.samples.map((s, idx) => (
                <Text key={`${r.pageNumber}-${idx}`} size="small" tone="tertiary">
                  P{r.pageNumber || "当前"} {s}
                </Text>
              )),
            )}
          </Rows>
        )}
      </Rows>
    </div>
  );
};
