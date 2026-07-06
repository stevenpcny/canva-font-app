import {
  Alert,
  Button,
  Checkbox,
  Columns,
  Column,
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
import type { PageResult } from "./caption_ops";
import {
  applyPositionAll,
  readCurrentPosition,
  resizeCaptions,
} from "./caption_ops";
import { addBlankPages } from "./add_pages";

type Busy =
  | "none"
  | "resize"
  | "position"
  | "readpos"
  | "readpos-title"
  | "readpos-body"
  | "addpages";

export const App = () => {
  // 字号
  const [targetFontSize, setTargetFontSize] = useState<number>(80);
  const [splitMode, setSplitMode] = useState(false);
  const [splitBoundaryY, setSplitBoundaryY] = useState<number>(960);
  const [titleSize, setTitleSize] = useState<number>(90);
  const [bodySize, setBodySize] = useState<number>(60);
  const [minFontSize, setMinFontSize] = useState<number>(0);
  const [currentOnly, setCurrentOnly] = useState(false);
  // 水印（字号和位置共用）
  const [keywordsText, setKeywordsText] = useState<string>("");
  // 位置（不分档：单组；分档：标题/正文各一组）
  const [posX, setPosX] = useState<number>(0);
  const [posY, setPosY] = useState<number>(0);
  const [titleX, setTitleX] = useState<number>(0);
  const [titleY, setTitleY] = useState<number>(0);
  const [bodyX, setBodyX] = useState<number>(0);
  const [bodyY, setBodyY] = useState<number>(0);
  // 加页
  const [pageCount, setPageCount] = useState<number>(1);
  // 运行状态
  const [busy, setBusy] = useState<Busy>("none");
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [results, setResults] = useState<PageResult[]>();
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();

  const userKeywords = () => keywordsText.split(/[,，\n]/);

  const begin = (kind: Busy) => {
    setBusy(kind);
    setError(undefined);
    setNotice(undefined);
    setResults(undefined);
    setProgress(undefined);
  };
  const fail = (e: unknown) =>
    setError(e instanceof Error ? e.message : String(e));

  const runResize = async () => {
    if (splitMode) {
      if (!titleSize || !bodySize) {
        setError("分档模式需填写标题字号、正文字号");
        return;
      }
    } else if (!targetFontSize || targetFontSize < 1 || targetFontSize > 800) {
      setError("目标字号需在 1–800 之间");
      return;
    }
    begin("resize");
    try {
      const res = await resizeCaptions({
        mode: splitMode
          ? {
              kind: "split",
              boundaryY: splitBoundaryY,
              titleSize,
              bodySize,
            }
          : { kind: "uniform", target: targetFontSize },
        minFontSize: minFontSize || 0,
        userKeywords: userKeywords(),
        currentPageOnly: currentOnly,
        onProgress: (done, total) => setProgress({ done, total }),
      });
      setResults(res);
    } catch (e) {
      fail(e);
    } finally {
      setBusy("none");
    }
  };

  const runReadPos = async (which: "any" | "title" | "body") => {
    const busyKind =
      which === "title"
        ? "readpos-title"
        : which === "body"
          ? "readpos-body"
          : "readpos";
    begin(busyKind);
    try {
      const pos = await readCurrentPosition(
        userKeywords(),
        which,
        splitBoundaryY,
      );
      if (pos) {
        if (which === "title") {
          setTitleX(pos.x);
          setTitleY(pos.y);
        } else if (which === "body") {
          setBodyX(pos.x);
          setBodyY(pos.y);
        } else {
          setPosX(pos.x);
          setPosY(pos.y);
        }
        setNotice(`已读取「${pos.label}」位置：X ${pos.x}，Y ${pos.y}`);
      } else {
        setError(
          which === "title"
            ? "当前页没有找到标题字幕（字号 ≥ 分界值）"
            : which === "body"
              ? "当前页没有找到正文字幕（字号 < 分界值）"
              : "当前页没有找到字幕元素",
        );
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy("none");
    }
  };

  const runPosition = async () => {
    begin("position");
    try {
      const res = await applyPositionAll({
        mode: splitMode
          ? {
              kind: "split",
              boundaryY: splitBoundaryY,
              titleX,
              titleY,
              bodyX,
              bodyY,
            }
          : { kind: "uniform", x: posX, y: posY },
        userKeywords: userKeywords(),
        onProgress: (done, total) => setProgress({ done, total }),
      });
      setResults(res);
    } catch (e) {
      fail(e);
    } finally {
      setBusy("none");
    }
  };

  const runAddPages = async () => {
    if (!pageCount || pageCount < 1 || pageCount > 100) {
      setError("添加页数需在 1–100 之间");
      return;
    }
    begin("addpages");
    try {
      const { added, error: err } = await addBlankPages(pageCount, (done, total) =>
        setProgress({ done, total }),
      );
      if (err) {
        setError(`添加了 ${added} 页后失败：${err}`);
      } else {
        setNotice(`已添加 ${added} 个空白页`);
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy("none");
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

  const running = busy !== "none";

  return (
    <div className={styles.scrollContainer}>
      <Rows spacing="2u">
        <Title size="small">字幕字号</Title>
        <Checkbox
          checked={splitMode}
          onChange={(_, checked) => setSplitMode(checked)}
          label="标题/正文分开处理（按上下位置划分）"
        />
        {!splitMode && (
          <FormField
            label="目标字号（所有字幕统一设为）"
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
        )}
        {splitMode && (
          <Rows spacing="1u">
            <FormField
              label="上下分界 Y（字幕 Y 坐标 < 此值算上方=标题，否则下方=正文）"
              control={(props) => (
                <NumberInput
                  {...props}
                  value={splitBoundaryY}
                  min={0}
                  max={100000}
                  onChange={(v) => setSplitBoundaryY(v ?? 0)}
                />
              )}
            />
            <Columns spacing="1u">
              <Column>
                <FormField
                  label="标题改为"
                  control={(props) => (
                    <NumberInput
                      {...props}
                      value={titleSize}
                      min={1}
                      max={800}
                      onChange={(v) => setTitleSize(v ?? 0)}
                    />
                  )}
                />
              </Column>
              <Column>
                <FormField
                  label="正文改为"
                  control={(props) => (
                    <NumberInput
                      {...props}
                      value={bodySize}
                      min={1}
                      max={800}
                      onChange={(v) => setBodySize(v ?? 0)}
                    />
                  )}
                />
              </Column>
            </Columns>
          </Rows>
        )}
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
        <Checkbox
          checked={currentOnly}
          onChange={(_, checked) => setCurrentOnly(checked)}
          label="仅当前页（不勾选 = 所有页面）"
        />
        <Button
          variant="primary"
          onClick={runResize}
          loading={busy === "resize"}
          disabled={running && busy !== "resize"}
          stretch
        >
          应用字号
        </Button>

        <Title size="small">字幕位置统一</Title>
        {!splitMode && (
          <Columns spacing="1u" alignY="end">
            <Column>
              <FormField
                label="X"
                control={(props) => (
                  <NumberInput
                    {...props}
                    value={posX}
                    onChange={(v) => setPosX(v ?? 0)}
                  />
                )}
              />
            </Column>
            <Column>
              <FormField
                label="Y"
                control={(props) => (
                  <NumberInput
                    {...props}
                    value={posY}
                    onChange={(v) => setPosY(v ?? 0)}
                  />
                )}
              />
            </Column>
            <Column width="content">
              <Button
                variant="secondary"
                onClick={() => runReadPos("any")}
                loading={busy === "readpos"}
                disabled={running && busy !== "readpos"}
              >
                读取当前页
              </Button>
            </Column>
          </Columns>
        )}
        {splitMode && (
          <Rows spacing="1u">
            <Text size="small" tone="tertiary">
              分档模式：上方（Y &lt; 分界值）为标题，下方为正文，分别定位
            </Text>
            <Columns spacing="1u" alignY="end">
              <Column>
                <FormField
                  label="标题 X"
                  control={(props) => (
                    <NumberInput
                      {...props}
                      value={titleX}
                      onChange={(v) => setTitleX(v ?? 0)}
                    />
                  )}
                />
              </Column>
              <Column>
                <FormField
                  label="标题 Y"
                  control={(props) => (
                    <NumberInput
                      {...props}
                      value={titleY}
                      onChange={(v) => setTitleY(v ?? 0)}
                    />
                  )}
                />
              </Column>
              <Column width="content">
                <Button
                  variant="secondary"
                  onClick={() => runReadPos("title")}
                  loading={busy === "readpos-title"}
                  disabled={running && busy !== "readpos-title"}
                >
                  读取标题
                </Button>
              </Column>
            </Columns>
            <Columns spacing="1u" alignY="end">
              <Column>
                <FormField
                  label="正文 X"
                  control={(props) => (
                    <NumberInput
                      {...props}
                      value={bodyX}
                      onChange={(v) => setBodyX(v ?? 0)}
                    />
                  )}
                />
              </Column>
              <Column>
                <FormField
                  label="正文 Y"
                  control={(props) => (
                    <NumberInput
                      {...props}
                      value={bodyY}
                      onChange={(v) => setBodyY(v ?? 0)}
                    />
                  )}
                />
              </Column>
              <Column width="content">
                <Button
                  variant="secondary"
                  onClick={() => runReadPos("body")}
                  loading={busy === "readpos-body"}
                  disabled={running && busy !== "readpos-body"}
                >
                  读取正文
                </Button>
              </Column>
            </Columns>
          </Rows>
        )}
        <Button
          variant="primary"
          onClick={runPosition}
          loading={busy === "position"}
          disabled={running && busy !== "position"}
          stretch
        >
          应用位置到所有页面
        </Button>

        <Title size="small">批量添加空白页</Title>
        <Columns spacing="1u" alignY="end">
          <Column>
            <FormField
              label="添加页数"
              control={(props) => (
                <NumberInput
                  {...props}
                  value={pageCount}
                  min={1}
                  max={100}
                  onChange={(v) => setPageCount(v ?? 1)}
                />
              )}
            />
          </Column>
          <Column width="content">
            <Button
              variant="primary"
              onClick={runAddPages}
              loading={busy === "addpages"}
              disabled={running && busy !== "addpages"}
            >
              添加空白页
            </Button>
          </Column>
        </Columns>

        {progress && running && (
          <ProgressBar value={(progress.done / progress.total) * 100} />
        )}
        {error && <Alert tone="critical">{error}</Alert>}
        {notice && <Alert tone="positive">{notice}</Alert>}
        {results && totals && (
          <Rows spacing="1u">
            <Alert tone={problemPages?.length ? "warn" : "positive"}>
              完成：共 {results.length} 页，改了 {totals.changed} 处，跳过
              {totals.watermark} 处水印
              {totals.locked > 0 ? `，${totals.locked} 个元素被锁定未改` : ""}
            </Alert>
            {problemPages?.map((r) => (
              <Text key={r.pageNumber} size="small" tone="tertiary">
                第 {r.pageNumber || "当前"} 页：
                {r.status === "locked" && "页面被锁定，跳过"}
                {r.status === "unsupported" && "页面类型不支持"}
                {r.status === "error" && `出错：${r.error}`}
                {r.status === "ok" &&
                  r.lockedElements > 0 &&
                  `${r.lockedElements} 个元素被锁定未改`}
              </Text>
            ))}
            {results.flatMap((r) =>
              r.samples.map((s, idx) => (
                <Text
                  key={`${r.pageNumber}-${idx}`}
                  size="small"
                  tone="tertiary"
                >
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
