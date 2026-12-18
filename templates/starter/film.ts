// 创作契约：node_modules/ticktoon/docs/AGENTS.md（随引擎版本走，项目 README.md 也指向它）

import { drawScene1 } from './scenes/scene1.ts';

export function tick(frame: number): void {
  drawScene1();
}
