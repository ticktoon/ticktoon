# Ticktoon 文档

- [引擎使用与安装](engine.zh-CN.md)
- [宿主浏览器：一个实例，所有截图](host.zh-CN.md)
- [设计与实现](internals.zh-CN.md)
- [粗粒度资产组流式加载](asset-streaming.zh-CN.md)
- [Engine usage in English](engine.md)
- [Internals in English](internals.md)
- [3.0 协议类型](../src/protocol.ts)
- [多文件编译器与 source map](../src/compiler/index.ts)

当前运行时模型是 **一个 FilmContext + 一个绝对时间 `tick(frame)`**。源码文件、`imp` 函数和分派表属于上层组织，不是 scene 生命周期，也不是额外的运行时模块协议。

旧的 scene 编写指南与 v1.0 协议文档已随 3.0 删除；不要再依据它们接入 `CanvasCompositor`、场景相对时间、`scene.setup`、`api.cache` 或 `resource.start`。
