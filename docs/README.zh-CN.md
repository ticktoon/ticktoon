# Ticktoon 文档

**读者：** 所有想了解 Ticktoon 的人。本页只是导航，按角色选择下面的入口：

- 写影片（人或 AI agent）→ [`AGENTS.md`](AGENTS.md)，这是唯一的创作契约，随引擎发布；项目里的 `README.md` 指向它。
- 集成引擎到自有应用 → [引擎使用](engine.zh-CN.md) / [English](engine.md)。
- 理解引擎实现、参与维护 → [设计与实现](internals.zh-CN.md) / [English](internals.md)。
- 评估 3.0 或从 2.x 升级 → [3.0 更新说明](release-3.0.zh-CN.md) / [English](release-3.0.md)。

其他参考：

- [3.0 协议类型](../dist/protocol.d.ts)（npm 包内以编译产物为准；仓库源码在 `src/protocol.ts`）
- [多文件编译器与 source map](../src/compiler/index.ts)（仓库源码，不在 npm 包内）

当前运行时模型是 **一个 FilmContext + 一个绝对时间 `tick(frame)`**：一个项目、一个编译后的 tick、一个全局时间坐标。源码文件和 helper 函数属于源码组织，不是 scene 生命周期，也不是额外的运行时模块协议。
