# Canva 字幕工具 App（Apps SDK）

Canva Apps SDK 应用（编辑器侧边栏），用官方 Design Editing API 做数据编辑类批量操作。替代 Chrome 插件里"转录面板逐段点击"的方案——API 直接按元素改，不受"只有当前播放时刻的字幕段被渲染"的限制。

## 与 Chrome 插件的功能分工

| 功能 | 归属 |
|---|---|
| 字幕字号统一 / 标题正文分档 / 阈值 / 水印跳过 | **本 App** |
| 字幕位置统一（X/Y + 读取当前页） | **本 App** |
| 批量添加空白页 | **本 App** |
| 高亮动画 Highlight、一键应用 | 插件（SDK 无动画接口） |
| Uploads 文件夹放视频到各页 | 插件（SDK 无法访问用户媒体库列表） |
| AI 校对 | 插件（app iframe 调第三方 API 的 CSP 限制未验证） |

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

- **字号**：目标字号（**与 Canva 界面字号框同单位**）或勾选分档（按每段当前字号 ≥ 分界值判定标题/正文）；阈值只改 ≥ 此值的文字（0=全改）；支持仅当前页。已是目标字号的段落自动跳过。
- **位置**：先在某页摆好字幕 → "读取当前页"回填 X/Y → "应用位置到所有页面"（移动字幕组整体；单位与 Canva Position 面板一致）。
- **加页**：输入页数批量添加空白页（限速 3 页/秒，自动重试）。
- 水印关键词对字号和位置两个功能都生效；内置跳过含 "AI generated" / "elevenlabs" 的文本框。

## 分发（土办法）

把 `dist/app.js` 发给对方：对方在 https://www.canva.com/developers/apps 创建自己的 app → Code upload 选 **JavaScript bundle** 上传 → Scopes 勾 Design content Read+Write → 编辑器 Apps 面板即可使用。无需审核。

## 关键实现约束（改代码前必读）

- **单位**：SDK `fontSize` 是 px，Canva 界面字号框是 pt（1pt = 4/3px）。所有用户输入/展示走 pt，写入时 ×4/3。见 `resize_captions.ts` 的 `PX_PER_PT`。
- **多页提交范式**：`openDesign({type:'all_pages'})` 下，改动在各 `openPage` 回调里做，**最后统一调一次外层 `session.sync()`**；`openPage` 回调内调 sync 会抛错。
- **锁定元素**：SDK `locked` 是只读，无解锁接口。Canva 自动字幕组是锁定的——用户需在设计里手动解锁该页字幕组，app 会把锁定数量报告在结果里。
- **`all_pages` 需要 @canva/design ≥ 2.10.0**（稳定版即可，不用 beta）。

## 文件

- `src/intents/design_editor/resize_captions.ts` — 遍历/过滤/写入核心逻辑
- `src/intents/design_editor/app.tsx` — 侧栏 UI（含"只改当前页（诊断）"按钮和每段改前→改后字号回显）
