import { EventTool } from '@webav/internal-utils';
import { Rect } from './rect';

/**
 * Sprite 动画实现接口。
 *
 * 由上层（如基于 GSAP 的实现）提供，在 {@link BaseSprite._render} 建立的
 * 中心坐标系里追加变换（scale/skew/rotate/blur/opacity/位移），
 * 预览（{@link VisibleSprite}）与导出（{@link OffscreenSprite}）共享同一实现。
 */
export interface ISpriteAnimation {
  /**
   * 在 sprite 本地坐标系（原点已在中心）追加变换，在 drawImage 之前生效。
   * @param ctx 画布上下文
   * @param localTime 当前时刻，微秒，相对 clip 起点
   */
  applyTransform(
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    localTime: number,
  ): void;
  /** clone / 预览↔导出转换时重建（内部 timeline 有状态，不能共享实例） */
  clone(): ISpriteAnimation;
}

/**
 * Sprite 基类
 *
 * @see {@link OffscreenSprite}
 * @see {@link VisibleSprite}
 */
export abstract class BaseSprite {
  /**
   * 控制素材在视频中的空间属性（坐标、旋转、缩放）
   */
  rect = new Rect();

  /**
   * 控制素材在的时间偏移、时长、播放速率，常用于剪辑场景时间轴（轨道）模块
   * duration 不能大于引用 {@link IClip} 的时长，单位 微秒
   *
   * playbackRate 控制当前素材的播放速率，1 表示正常播放；
   * **注意**
   *    1. 设置 playbackRate 时需要主动修正 duration
   *    2. 音频使用最简单的插值算法来改变速率，所以改变速率后音调会产生变化，自定义算法请使用 {@link MP4Clip.tickInterceptor} 配合实现
   *
   */
  #time = {
    offset: 0,
    duration: 0,
    playbackRate: 1,
  };
  get time(): { offset: number; duration: number; playbackRate: number } {
    return this.#time;
  }
  set time(v: { offset: number; duration: number; playbackRate?: number }) {
    Object.assign(this.#time, v);
  }

  #evtTool = new EventTool<{
    propsChange: (
      value: Partial<{ rect: Partial<Rect>; zIndex: number }>,
    ) => void;
  }>();
  /**
   * 监听属性变更事件
   * @example
   * sprite.on('propsChange', (changedProps) => {})
   */
  on = this.#evtTool.on;

  #zIndex = 0;
  get zIndex(): number {
    return this.#zIndex;
  }

  /**
   * 控制素材间的层级关系，zIndex 值较小的素材会被遮挡
   */
  set zIndex(v: number) {
    const changed = this.#zIndex !== v;
    this.#zIndex = v;
    if (changed) this.#evtTool.emit('propsChange', { zIndex: v });
  }

  /**
   * 不透明度
   */
  opacity = 1;

  /**
   * 水平或垂直方向翻转素材
   */
  flip: 'horizontal' | 'vertical' | null = null;

  /**
   * 动画实现，由上层注入（如基于 GSAP）。未设置时无动画。
   * @see {@link ISpriteAnimation}
   */
  spriteAnimation?: ISpriteAnimation;

  // 当前渲染时刻（微秒，相对 clip 起点），由 animate() 记录，供 _render 的动画钩子求值
  #lastAnimTime = 0;

  /**
   * @see {@link IClip.ready}
   */
  ready = Promise.resolve();

  constructor() {
    this.rect.on('propsChange', (props) => {
      this.#evtTool.emit('propsChange', { rect: props });
    });
  }

  protected _render(
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  ): void {
    const {
      rect: { center, angle },
    } = this;
    ctx.setTransform(
      // 水平 缩放、倾斜
      this.flip === 'horizontal' ? -1 : 1,
      0,
      // 垂直 倾斜、缩放
      0,
      this.flip === 'vertical' ? -1 : 1,
      // 坐标原点偏移 x y
      center.x,
      center.y,
    );
    // 任意方向翻转，旋转角度转为负值，才能与控制点同步
    ctx.rotate((this.flip == null ? 1 : -1) * angle);

    ctx.globalAlpha = this.opacity;

    // 在中心坐标系建立后、drawImage 之前追加动画变换
    this.spriteAnimation?.applyTransform(ctx, this.#lastAnimTime);
  }

  /**
   * 记录当前渲染时刻，供 {@link BaseSprite._render} 的动画钩子（{@link ISpriteAnimation}）求值。
   *
   * 由 {@link VisibleSprite.render}（预览）与 {@link OffscreenSprite.offscreenRender}（导出）调用，
   * 是两条渲染线共享动画的时间枢纽。
   * @param time 当前时刻，微秒，相对 clip 起点
   */
  animate(time: number): void {
    this.#lastAnimTime = time;
  }

  /**
   * 将当前 sprite 的属性赋值到目标
   *
   * 用于 clone，或 {@link VisibleSprite} 与 {@link OffscreenSprite} 实例间的类型转换
   */
  copyStateTo<T extends BaseSprite>(target: T) {
    target.zIndex = this.zIndex;
    target.opacity = this.opacity;
    target.flip = this.flip;
    target.rect = this.rect.clone();
    target.time = { ...this.time };
    // 动画实现内部 timeline 有状态，clone 重建而非共享实例
    target.spriteAnimation = this.spriteAnimation?.clone();
  }

  protected destroy() {
    this.#evtTool.destroy();
  }
}

