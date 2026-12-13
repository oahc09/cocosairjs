/**
 * Cocos AIR 统一公共入口（源码形态）。
 *
 * 构建产物（build/cocosair.module.js）以 src/exports/air.ts 为入口，
 * 两者导出面保持一致：Code First API + 引擎公共类型。
 * 导出顺序与 src/exports/air.ts 一致（含物理后端注册顺序：
 * 后注册者胜出，默认 2D box2d + 3D builtin，见 air.ts 决策 D7/D12 注释）；
 * test/smoke/source-entry-export-parity.test.ts 守卫两者不漂移。
 */

export * from './exports/base';
export * from './exports/3d';
export * from './exports/animation';
export * from './exports/skeletal-animation';
export * from './exports/primitive';
export * from './exports/tween';
export * from './exports/profiler';
export * from './exports/video';
export * from './exports/webview';
export * from './exports/2d';
export * from './exports/graphics';
export * from './exports/mask';
export * from './exports/sorting';
export * from './exports/physics-2d-framework';
export * from './exports/particle-2d';
export * from './exports/tiled-map';
export * from './exports/ui';
export * from './exports/spine';
export * from './exports/dragon-bones';
export * from './exports/intersection-2d';
export * from './exports/sorting-2d';
export * from './exports/geometry-renderer';
export * from './exports/physics-2d-box2d';
export * from './exports/physics-framework';
export * from './exports/physics-builtin';
export * from './exports/physics-cannon';
export * from './exports/custom-pipeline-post-process';
export * from './exports/audio';

export * from './air';

export * from './exports/worker';
export * from './exports/worker-pool';
export * from './exports/webassembly';
