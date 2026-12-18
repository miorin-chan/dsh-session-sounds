# 项目文档

- [产品设计](../DESIGN.md)说明用户问题、目标体验、边界与成功标准。
- [中文使用说明](../README.zh.md) · [English guide](../README.md)
- [中文插件详情](DETAIL.zh.md) · [English plugin details](DETAIL.md)
- 开发约定见 [AGENTS.md](../AGENTS.md) 与 [AGENTS.local.md](../AGENTS.local.md)。

## 构建与检查

使用 Node.js 22.18 或更新版本，在 DSH 终端进入插件目录。
新检出后用 `pnpm install --frozen-lockfile` 安装锁定的依赖并构建插件。
改动源码后用 `pnpm run build` 更新产物，或用 `pnpm test` 重新构建并运行测试。

`pnpm run check` 校验现有运行文件与源码是否一致，运行测试，检查 TypeScript 类型并核对 DSH 类型包版本。
升级 DSH 后先执行 `node scripts/sync-types.mjs`，根据输出更新类型依赖，再重新构建和检查。

- 运行 `node --check index.js` 和 `node --check client.js` 检查两个入口的语法。
- 用 `npm pack --dry-run --json` 确认发布清单包含 `index.js`、`client.js`、`lib/` 下的运行模块、八语元数据与中英文详情。
- 用 `docs/scripts/reflow md --check README.md README.zh.md DESIGN.md AGENTS.local.md docs/` 检查文档排版。
- 在工作区根目录运行 `node tools/new-dsh-plugin/cli.mts --check plugins/dsh-session-sounds` 校验骨架。

## 验证提示音

测试应覆盖四种场景的筛选、请求透传、播放合并与停用清理，以及设置保存和音频文件校验。
对照检查 250 毫秒前已结束与仍等待的请求、符合限制与超出大小或时长限制的文件，并检查失败后原设置是否保留。

在 macOS、Windows 和 Linux 桌面版的一次性 profile 中，分别检查独立插件与包含该版本的 **会话模块化改良计划**。

1. 打开设置，核对中英文详情、指南链接和[四行默认音效](../README.zh.md#设置提示音)。
   切到其他应用，让主会话正常回复完毕，应听到一次完成提示音。
2. 分别触发助手提问、计划审阅和请求审批，让请求保持等待，应听到对应提示音。
   静音提问，单独更换审批音效并试听，再触发三类请求，核对每项独立生效。
   确认试听、停止、切换试听和保存期间行高不变，静音时不可试听，只有偏离本机默认值的行可重置。
   在深浅主题和窄屏下用键盘操作，核对焦点、音效长文件名和按钮对齐。
3. 用 `session_sounds` 查看、试听或更换音效，核对面板中的设置。
   确认工具不能从文件路径导入新音频。
4. 展开底部的 **导入音频**，点击目标场景后取消选取，确认设置不变。
   换一个场景导入，检查只改动该行。
   让两行共用这段音频，逐行恢复默认音效，确认最后一行改回后才移除副本，原件仍在。
   用超限或损坏的文件重试，检查原设置是否保留。
   再次导入有效文件，模拟副本丢失，检查面板提示和静默行为。
5. 播放时停用插件，确认当前音效停止、待播放和后续提醒均不响铃。
   另在 Web 端核对静默行为。
6. 用其他系统的声音名称和手动静音配置启动，核对面板、工具、试听与真实提醒使用同一组本机音效。
   不可用的系统音应提示回退，静音保持不变。
   另检查没有系统音和缺少播放器这两种情况。
