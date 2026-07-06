# Canva 字幕字号统一 App

Canva Apps SDK 应用（编辑器侧边栏），用官方 Design Editing API 批量统一所有页面的字幕字号。替代 Chrome 插件里"转录面板逐段点击"的方案——API 直接按元素改，不受"只有当前播放时刻的字幕段被渲染"的限制。

## 启动

```bash
# 必须用 Node 22（系统默认 25 不满足 engines 要求）
PATH="/usr/local/opt/node@22/bin:$PATH" npm start
# dev server: http://localhost:8080
```

启动后在 Canva 开发者后台（https://www.canva.com/developers/apps）打开 app 详情页点 Preview；之后在任意设计里从左侧 Apps 面板打开。

## 开发者后台必要配置

- Code upload → Development URL: `http://localhost:8080/`
- Scopes → 勾选 Design content 的 **Read + Write**（缺 write 会报 `missing_permission: canva:design:content:write`）
- "Translation is required" 警告仅上架审核需要，自用忽略

## 使用

侧栏输入目标字号（**与 Canva 界面字号框同单位**）、可选阈值（只改 ≥ 此值的文字，0=全改）、自定义水印关键词 → "应用到所有页面"。内置跳过含 "AI generated" / "elevenlabs" 的文本框。

## 关键实现约束（改代码前必读）

- **单位**：SDK `fontSize` 是 px，Canva 界面字号框是 pt（1pt = 4/3px）。所有用户输入/展示走 pt，写入时 ×4/3。见 `resize_captions.ts` 的 `PX_PER_PT`。
- **多页提交范式**：`openDesign({type:'all_pages'})` 下，改动在各 `openPage` 回调里做，**最后统一调一次外层 `session.sync()`**；`openPage` 回调内调 sync 会抛错。
- **锁定元素**：SDK `locked` 是只读，无解锁接口。Canva 自动字幕组是锁定的——用户需在设计里手动解锁该页字幕组，app 会把锁定数量报告在结果里。
- **`all_pages` 需要 @canva/design ≥ 2.10.0**（稳定版即可，不用 beta）。

## 文件

- `src/intents/design_editor/resize_captions.ts` — 遍历/过滤/写入核心逻辑
- `src/intents/design_editor/app.tsx` — 侧栏 UI（含"只改当前页（诊断）"按钮和每段改前→改后字号回显）
