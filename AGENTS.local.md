# AGENTS.local

本文件补充 [AGENTS.md](AGENTS.md)，记录会话声音提醒插件的开发约定。

## 项目文档

- [README.md](README.md) 是英文使用说明，[README.zh.md](README.zh.md) 是中文使用说明。
- [DESIGN.md](DESIGN.md) 是产品设计入口，修改产品行为前先阅读它，了解用户问题、目标体验、边界与可观察的成功标准。
- 实现契约、方案与实际验证记录与产品设计分开，通过[项目文档索引](docs/README.md)查阅。
- `CHANGELOG.md` 按版本记录变化；进度、排期与调试记录留在任务记录中，
  任务收尾前将已确认的产品决定写回 [DESIGN.md](DESIGN.md) 并留链接。
- 插件管理器元数据存放于 `locale/*.json`，同步维护 `en zh ja de es fr pt ru`。
- [英文详情](docs/DETAIL.md)和[中文详情](docs/DETAIL.zh.md)保持简短，使用绝对 HTTPS 链接指向对应语言的指南。
  只展示用户当下需要知道或操作的内容，细节按需展开。

## 源码与检查

Host、Client 和私有模块的 TypeScript 源码分别位于 `src/host/`、`src/client/` 和 `src/lib/`。
[构建脚本](scripts/build.mts) 生成 `index.js`、`client.js` 与 `lib/` 下的 JavaScript。
Git 忽略这些产物，npm 发布包须包含它们。DSH 类型依赖用 `import type` 引入。
`pnpm run build:tools` 从 `scripts/` 下的 `.mts` 生成同路径 `.mjs`，Git 跟踪 TypeScript 源码。
Node.js 22.18 或更新版本直接运行 `test/` 下的 `.test.mts`。

修改源码或升级 DSH 后，按[项目文档](docs/README.md)构建和检查。
测试应覆盖四个提醒场景、请求透传、提示音的合并与清理、设置和音频文件校验。
升级时同时核对事件接入、设置面板和桌面音频输出。

## 复用 DSH 原生界面

- 优先复用 DSH 原生组件、行为、主题 token 和同类界面布局，以减少自写代码和维护成本。
- 当前版本有受支持的运行时入口且性能可接受时，优先通过公开插槽、
  组件工厂或宿主提供的可加载模块动态复用，让宿主提供组件实现。
  只有现有组件和扩展点无法满足需求时，才补足必要的插件实现。
- 静态引入或打包官方代码或资源时，在引用处标注上游包名、版本或提交、源码路径及符号名，便于升级时回看和同步，
  并保留适用的许可证与署名。

## 开发约束

- 常见操作按钮优先使用易识别的图标，仅在图标无法明确表达操作含义时使用可见文字。
- 编写插件时，除非有特殊说明，否则使用 TypeScript。
  复用与目标 DSH 版本匹配的官方类型，在接口、配置和事件中保留类型信息，并同步维护类型依赖。
- 只用 DSH 支持的插件 API 和扩展点实现新行为。
  禁止修改 DSH 源码或安装产物，也禁止用全局猴子补丁或覆写内部实现绕过边界。
  扩展点不足时说明缺口，并将实现限制在插件能力内。

## Markdown

Markdown 用 `docs/scripts/reflow md <path>` 重排，命令需要 Python 3.11 或更新版本。
每个检出目录运行一次 `prek install`。
在 DSH 沙箱内提交时，用 `PREK_HOME="${TMPDIR:?}/prek-dsh" git commit -m "<commit message>"`，
让 reflow 钩子照常运行，并把 `prek` 的缓存和日志写到可写的临时目录。
保持生成的 [AGENTS.md](AGENTS.md) 与工作区模板一致。
