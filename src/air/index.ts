/*
 Copyright (c) 2026-2027 oahc09@gmail.com

 Permission is hereby granted, free of charge, to any person obtaining a copy
 of this software and associated documentation files (the "Software"), to deal
 in the Software without restriction, including without limitation the rights
 to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 copies of the Software, and to permit persons to whom the Software is
 furnished to do so, subject to the following conditions:

 The above copyright notice and this permission notice shall be included in
 all copies or substantial portions of the Software.

 THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 THE SOFTWARE.
*/
/**
 * Cocos AIR — Agent-first Interactive Runtime.
 *
 * src/air/ 只保存 Cocos AIR 新增的 Code First 入口与少量 DX 工具，
 * 不修改引擎抽象（见计划书 §4.4）。
 */

export * from './app';
export * from './bootstrap';
export * from './html-source';
export * from './physics-backend';
export { loadBox2D3, selectPhysics2DBackend, getBox2D3Stats } from './physics-2d/box2d3';
export type { Box2D3Options } from './physics-2d/box2d3';
export * from './context-health';
export { createSessionScope } from './session-scope';
export type { AirSessionScope, AirSessionToken, AirSessionChange, AirCleanupReceipt } from './session-scope';
export type { AirDiagnostics, AirDiagnosticMessage, AirDiagnosticMode } from './diagnostics';
export * from './step-clock';
export * from './action-state';
export * from './action-input';
export * from './gamepad-action-input';
export * from './ui-kit';
export * from './menu-focus';
export * from './ui-mesh';
export * from './ui-content-size-fitter';
export * from './ui-pixel-perfect';
export * from './dom-overlay';
export * from './texture-sprite';
export { parseBone2dProject, sampleBone2dProject } from './bone2d/project';
export type { Bone2dProject, Bone2dProjectOptions, Bone2dMarker, Bone2dSample, Bone2dAttachmentGeometry } from './bone2d/project';
export type { Bone2dPlaybackOptions, Bone2dSavedPlayback } from './bone2d/playback';
export { createAirBone2dPlayer } from './bone2d/player';
export type { AirBone2dPlayer, AirBone2dOptions, Bone2dCrossfadeOptions, Bone2dLayerOptions } from './bone2d/player';
export * from './graphics-commands';
export * from './graphics-raster';
export * from './ui-blend';
export * from './effects/sprite-mask';
export * from './scene-stack';
export * from './audio-service';
export * from './audio-mixer';
export * from './utils';
export * from './primitive-geometry';
export * from './particles';
export { Billboard } from '../cocos/particle/billboard';
export * from './assets/gltf';
export * from './assets/bmfont';
export * from './assets/tiled-loader';
export * from './assets/tiled-object-factory';
export * from './assets/atlas/atlas-parser';
export * from './assets/atlas/atlas-factory';
export * from './assets/atlas/atlas-loader';
export * from './rendering/transmission-capture';
export { createAirUnlitFogEffect } from './effects/unlit-fog';
export * from './rendering/render-target';
export * from './rendering/resolution';
export * from './rendering/render-target-pool';
export * from './rendering/render-graph';
export * from './animation/skinned-group';
export * from './animation/animation-batch';
export * from './rendering/mrt-target';
export * from './rendering/screen-effect';
export * from './rendering/screen-pass';
export * from './rendering/glass-layer';
export * from './rendering/glass-dom';
export * from './rendering/post-process';
export * from './rendering/gaussian-glow';
export * from './rendering/marching-cubes';
export * from './rendering/marching-mesh';
export * from './rendering/instance-batch';
export * from './rendering/buffer-update-ranges';
export { createAirInstanceMaterial, AIR_INSTANCE_ATTRIBUTES } from './rendering/instance-material';
export * from './rendering/morph-field';
export * from './rendering/point-shapes';
export * from './rendering/point-text';
export * from './effects/vignette';
export * from './effects/bloom';
export * from './rendering/color-contract';
export * from './rendering/physical-material';
export * from './rendering/environment-prefilter';
export * from './rendering/gpu-particle-field';
export * from './rendering/volumetric-particle-field';
export * from './rendering/voxel-probe-baker';
export * from './rendering/volumetric-particle-fallback';
export { makeAirVolumeAtlasLayout, airVolumeTransmittance, airVolumeRayInterval } from './rendering/volumetric-particle-contract';
export * from './rendering/webgpu-render-target';
export * from './rendering/material-diagnostics';
export * from './rendering/engine-contracts';
export * from './ui-glyph-tags';
export * from './ui-glyph-text';
export * from './ui-glyph-icons';
export * from './ui-typewriter';

export { createAirGradientEffect } from './effects/gradient';

export { registerBox3DBeforeStep, readBox3DBodyMotion, readBox3DConstraintState } from './box3d-controls';
export type {
    Box3DBeforeStepContext,
    Box3DBeforeStepHandle,
    Box3DBeforeStepCallback,
    Box3DBodyMotion,
    Box3DBodyMotionVector,
    Box3DBodyMotionRotation,
} from './box3d-controls';

export * from './box3d-queries';

export * from './motion/timeline';
export * from './motion/targets';
export * from './motion/stagger';
export * from './animation/flat-track';

export * from './i18n';

export * from './assets/game-manifest';
export * from './assets/asset-packs';

export { createAirNativeKTX2Texture, readAirNativeKTX2 } from './assets/native-ktx2';
export type { AirNativeKTX2, AirNativeKTX2Level } from './assets/native-ktx2';
export { readAirRawASTC, createAirRawASTCTexture } from './assets/raw-astc';
export { createAirSharedTexture } from './assets/shared-texture';
export type { AirSharedTextureSource, AirSharedTextureLease, AirTextureSubresourceView } from './assets/shared-texture';
