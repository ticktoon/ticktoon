# 粗粒度资产组流式加载：背景、问题与实现

| | |
|---|---|
| 日期 | 2026-12-13 |
| 状态 | `AssetStream`、一行式 `api.model(src)` 与单 clip 全局时间动画已接通；真实 GLB/浏览器验证、多实例、任意 `imp` 自动分组和共享依赖处理待完成 |
| 范围 | ticktoon 引擎运行时、Player 资源调度、上层编译/Three 适配层 |
| 读者 | 引擎维护者、编译器与 Three kit 维护者；不是 agent 创作协议 |

## 1. 背景

3.0 把影片收敛为一个 context 和一个绝对时间 `tick(frame)`，删除了 scene 的局部时间与生命周期。原始图片、字体、data 已有资源池和 LRU，视频也有独立的解码帧缓存，但 Three 的 geometry、material、texture 没有对应的运行时淘汰机制。

在 1080p、3D/2D 混合、十分钟甚至半小时的目标下，这会带来一个新的问题：**如果每个阶段都创建新模型，而 GPU 对象全片常驻，显存占用会随不同资产数量持续增长。**

游戏通常不会把整个流程中的模型一次性加载到 GPU，而是按关卡、区域和当前视野流式加载。视频的时间线更确定，因此也可以按当前内容做粗粒度驻留管理，而不必把全部模型保留到 Player 销毁。

但这不意味着需要给每个 geometry、material、texture 建一套复杂引用计数。当前方案优先解决“旧环境无限累积”，不追求精确显存管理或最优分组。

## 2. 问题陈述

### 2.1 全片常驻会无限累积

一部短片只有少量模型时，全片持有没有问题。长片若不断引入新环境、新角色和新 GLB，即使每个模型只出现一次，驻留总量也会随时间增长。

需要控制的是这条增长曲线，而不是影片帧数本身。程序化几何、共享材质很多时，半小时也可能很稳定；大量独立 4K PBR 模型则可能在十分钟内超过设备预算。

### 2.2 OS / 驱动回收不能替代引擎策略

操作系统会换出内存页，GPU 驱动也可能把资源 spill 到系统内存，但它们不理解 scene graph，也不知道某个模型是否还会出现，更不会调用：

```js
geometry.dispose()
material.dispose()
texture.dispose()
```

依赖底层回收可能带来磁盘交换、PCIe 传输、驱动卡顿，严重时出现 WebGL context lost。引擎主动释放是为了避免走到这一步。

### 2.3 细粒度 GPU registry 复杂度偏高

逐对象引用计数、跨 layer 共享、自动摘除和重建会引入：

- geometry/material/texture 的多 owner 计数；
- 驱逐时仍被 scene 引用的问题；
- 旧 Mesh 句柄失效与重新挂载；
- 共享 GLB 模板的依赖组；
- 估算误差和反复重建。

在没有真实项目证明收益前，这些机制的实现和验证成本过高。

### 2.4 2 GB 是策略阈值，不是物理上限

2 GB 是可配置的软预算，不代表电脑只有 2 GB 可用，也不保证绝不 OOM。短时超过高水位、当前工作集本身超预算、或所有组都 pinned，都可以接受。

因此策略必须允许超限，不能为了凑数字在帧中间强制释放正在使用的对象。

## 3. 设计决策

### 3.1 组是粗粒度所有权单位

一个 group 对应一个可独立构建和销毁的模型包、环境或连续视觉实现，而不是单个 geometry。每个组提供：

```ts
interface AssetGroup<T = unknown> {
  id: string;
  bytes?: number;
  pinned?: boolean;
  build: () => T | Promise<T>;
  dispose: (value: T) => void;
}
```

`bytes` 是粗略驻留估算，只用于软预算。估算不精确不影响正确性，只影响释放时机。

### 3.2 组级 LRU，不做最优时间切分

第一版明确不做：

- 逐帧 dry-run 资产使用表；
- 按 2 GB 做最优时间片切分；
- 每帧计算复杂边界；
- geometry/material 级引用计数；
- 必须实现的 lookahead 预取。

运行时只记录组的最近使用时间。当前帧使用过的组受到保护，帧成功结束后才考虑释放其他旧组。

### 3.3 高低水位与迟滞

默认值：

```text
highWaterBytes = 2 GiB
lowWaterBytes  = highWaterBytes × 0.75 = 1.5 GiB
```

只有 `bytes > highWaterBytes` 时才触发回收。回收一直进行到：

- `bytes <= lowWaterBytes`，或
- 没有可释放的候选组。

以下对象不会被选为候选：

- 当前帧使用过的组；
- `pinned: true` 的共享组；
- 正在加载、尚未 ready 的组。

如果当前工作集本身超过预算，允许超限并停止回收。

### 3.4 释放后必须可重建

`dispose()` 后组进入 idle 状态，但注册信息和 `build()` 仍保留。再次访问时重新构建，因此任意 seek、回跳都走同一条路径：

```text
use(id)
  → idle：启动 build，抛出 AssetPending
  → loading：抛出同一个加载 Promise 的等待信号
  → ready：返回实例并更新 lastUsed / usedThisFrame
```

Player 在 tick 外等待，然后重试同一帧。重建后的动画、相机和材质参数仍必须由全局 `t` 重算，不能恢复上一帧的累计状态。

### 3.5 上层不感知资源调度

agent 和 storyboard 不写 group、LRU、预算、预加载或重建。它们仍使用普通模型/绘制 API。

必要的接入只存在于编译/Three 适配层：它知道如何把生成代码中的模型包表示成 `build/dispose`。`api.assets.use(id)` 因此标记为 `@internal`，不进入创作契约。

## 4. 当前实现

### 4.1 文件与入口

- `src/runtime/asset-stream.ts`：组注册、状态机、LRU、统计和最终 dispose。
- `src/film/model-manager.ts`：一行式 `api.model(src)` 的取数、解析、默认 layer、相机/灯光、transform、显存估算和整组释放。
- `src/film/code-film.ts`：内部 `api.assets.use()`、`api.model()`、帧内保护、成功帧后的 `endFrame()`。
- `src/player.ts`：`PlayerOptions` 继承 `AssetStreamOptions`，持有并销毁 AssetStream；`assetStats()` 提供统计。
- `src/index.ts`：导出 `AssetStream` 和相关类型，供宿主/适配层集成。

### 4.2 注册示例

```ts
const player = new Player(film, {
  groups: [
    {
      id: 'city',
      bytes: 800 * 1024 * 1024,
      build: async () => buildCityModel(),
      dispose: (city) => disposeCityModel(city),
    },
    {
      id: 'hero',
      bytes: 120 * 1024 * 1024,
      pinned: true,
      build: () => buildHero(),
      dispose: (hero) => disposeHero(hero),
    },
  ],
  highWaterBytes: 2 * 1024 ** 3,
  lowWaterBytes: 1.5 * 1024 ** 3,
});
```

这属于宿主/编译器集成示例，不是 agent 需要填写的 storyboard 字段。

### 4.3 状态

每个 entry 的状态为：

```text
idle → loading → ready
  ↑                 │
  └──── dispose ────┘
```

运行时维护：

- `lastUsed`：逻辑时钟，用于 LRU；
- `usedThisFrame`：当前帧保护；
- `loading`：并发调用共享同一次构建；
- `disposeWhenReady`：Player/stream 在构建途中被销毁时，构建完成后立即释放；
- `bytes / peakBytes / builds / evictions`：统计信息。

`endFrame()` 在完整帧绘制成功、原始资源和视频帧 trim 之后执行。失败帧不会清理 `usedThisFrame`，也不会触发组淘汰。

### 4.4 销毁

`AssetStream.dispose()`：

- ready 组立即调用 `group.dispose(value)`；
- loading 组标记 `disposeWhenReady`，构建完成后再 dispose；
- pinned 只阻止 LRU，不阻止最终销毁。

Player 先 `inner.dispose()`，再 `assets.dispose()`。Three 适配层接入时必须协调 layer 自身的 dispose 与 group dispose，避免重复释放或释放后继续绘制。

### 4.5 统计

```ts
player.assetStats()
```

返回：

```ts
{
  groups: number;
  ready: number;
  loading: number;
  bytes: number;
  peakBytes: number;
  builds: number;
  evictions: number;
}
```

这些数据用于判断是否真的存在持续增长、重建是否过于频繁，以及估算是否严重偏离实际。

## 5. 一次典型切换

```text
frame N
  tick → api.assets.use('B')
  B idle → build() 开始 → AssetPending
Player.render() 等待 B ready
  重试 frame N
  B ready → 绘制成功
  endFrame()
  bytes > highWater
  A 最久未用且非当前、非 pinned → dispose A
  直到 bytes <= lowWater 或无可淘汰组
```

之后跳回 A：

```text
use('A') → idle → build → 等待 → 重试同一帧 → 绘制
```

整个过程中 `frame` 和全局 `api.t` 都没有被重置，A/B 也不拥有自己的局部时间。

## 6. 验证

`scripts/smoke.mjs` 使用三个不分配真实 GPU 内存的假组验证状态机：

- A/B/C 各 10 单位；
- high = 20，low = 12；
- 依次访问 A、B、C；
- C 成功后，A/B 被整组释放，当前 C 保留；
- 跳回 A 时重新 build；
- `builds = 4`、`evictions = 2`、`peakBytes = 30`；
- 当前工作集超预算时不强制淘汰。

同时通过 TypeScript、完整 build 和 compiler smoke。该测试验证的是调度逻辑，不验证真实 Three/GLB 的显存释放。

## 7. 已知限制

1. **只有 `api.model(src)` 会自动按 src 注册 group。** 任意 `imp`、程序化 layer 和多模型组合仍不会自动分组；底层 `PlayerOptions.groups` 用于其他粗粒度组合。
2. **真实 GLB 尚未做浏览器验收。** 默认解析依赖宿主注入 `THREE.GLTFLoader`，也可传 `modelParser`；已有假 parser 端到端测试，但尚未验证实际 GLB 纹理、动画和外部资源。
3. **共享依赖仍采用保守策略。** 不同 `api.model(src)` 各自拥有 layer；同一 src 共享一个实例。跨组共享 geometry/material 的依赖计数或 pin 尚未实现。
4. **字节数是估算。** shader、render target、驱动开销和浏览器基线未精确计入。
5. **没有预取。** 第一次进入新组会等待构建；预览可显示 loading，导出在该帧等待。
6. **不解决单帧超大工作集。** 同一帧必须使用的资产超过设备能力时，只能减模型、降纹理或允许超限。
7. **不保证任意时长都可导出。** 本机制只控制资产驻留增长；代码体积、draw calls、帧耗时、音轨内存、编码稳定性和长时运行恢复仍需分别处理。

### 为什么当前仍需要适配层提供 build/dispose

对任意 `imp` 的低层 Three 代码，这不是最终要求用户或 agent 手动管理资源，而是当前实现缺少两项自动推断所需的信息；标准 GLB 已由 `api.model()` 提供受管构建入口：

1. **边界信息**：编译成单一 `code` 后，引擎不知道哪个 Mesh 属于哪个 `imp`、源文件或环境。编译器可以保留这份映射并自动注入 group id。
2. **可重建入口**：任意顶层 `new Mesh()`、`scene.add()` 代码只在工厂实例化时执行一次。引擎可以 dispose 图层，却无法凭空重跑其中一段初始化逻辑。统一的 `api.model(...)` / Three kit 或编译器生成的纯 `build()` 才能提供重建入口。

因此 `PlayerOptions.groups` 只是当前底层扩展与测试入口。最终形态应由模型 API 和编译产物自动注册；对于不遵守可重建约定的任意低层 Three 代码，引擎无法安全保证局部自动重建，只能保守地全片持有或在压力时重建整个 Player。

## 8. 剩余接入顺序

推荐对 agent 提供**一行式高层模型 API**。已实现的 `api.model('city.glb')` 在调用位置绘制，不需要 `layer`、`group` 或 build 回调：

```js
function tick(frame) {
  api.model('city.glb', {
    position: [0, 0, 0],
    rotation: [0, t * 0.2, 0],
    scale: 1,
  })
}
```

引擎内部负责默认 layer、相机和灯光、取数解析、group 注册、LRU 与重建。`managedThree(key, build)` 这类回调只作为内部适配接口，不作为常规创作 API；常用程序化模型后续由 `TT.model.*` 等 kit 封装成一行。

对于完全任意的程序化 Three 场景，引擎无法从 `'city'` 这个 key 推断需要创建哪些 geometry/material，因此不能把模型内容本身也凭空变成一行。这类低频自定义视觉可继续使用低层 `api.three`，并保守地全片持有；需要流式释放时，再由 kit 提供受控的模型/图层实现。

剩余工作：

1. 用真实 GLB 在浏览器验证加载、纹理、默认取景、释放和重建。
2. 定义编译器/Three kit 对任意 `imp`、程序化模型组合的 group 生成规则。
3. 对跨组共享的主角、geometry、material 和纹理使用 pinned 模板，或按依赖组统一失效。
4. 用真实长片记录 `peakBytes / builds / evictions / loading 时间`，校准估算和高低水位。
5. 确有需要时再增加 lookahead 预取或时间窗元数据；它只优化等待，不影响正确性。

## 9. 明确暂不采用的方案

- **逐 geometry/material 引用计数 registry**：共享关系和失效处理过复杂。
- **固定秒数窗口**：无法反映不同段落的资产密度。
- **编译期逐帧 dry-run 最优 2 GB 切分**：分析成本高，且动态资源名和条件分支会使使用表不完整。
- **每次超预算就重建整个 Player**：可作为极端项目的粗粒度恢复手段，但不适合作为常规策略。
- **完全依赖 OS/驱动回收**：缺少语义释放，容易产生不可控卡顿和 context loss。
