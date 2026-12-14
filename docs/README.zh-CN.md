# Ticktoon 文档

- [3.0 更新说明](release-3.0.zh-CN.md) · [English](release-3.0.md)
- [引擎使用与安装](engine.zh-CN.md) · [English](engine.md)
- [设计与实现](internals.zh-CN.md) · [English](internals.md)
- [3.0 协议类型](../src/protocol.ts)
- [多文件编译器与 source map](../src/compiler/index.ts)

当前运行时模型是 **一个 FilmContext + 一个绝对时间 `tick(frame)`**：一个项目、一个编译后的 tick、一个全局时间坐标。源码文件、`imp` 函数和分派表属于源码组织，不是 scene 生命周期，也不是额外的运行时模块协议。
