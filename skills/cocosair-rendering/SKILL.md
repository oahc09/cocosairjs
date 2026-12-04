---
name: cocosair-rendering
description: "Configure lighting, shadows, render targets, MSAA and sRGB. Use for offscreen pixels, timed VFX visual review, AirVfxSpec, post-processing, AIR_E_RENDER_TARGET_SAMPLES or AIR_E_TEXTURE_COLOR."
license: MIT
compatibility: "Cocos AIR source checkout or installed cocosair.js package. Browser rendering requires WebGL 2; source tooling requires Node.js >=18. Use the host-provided tools and user-authorized workspace."
allowed-tools: Read Edit Write Bash
when_to_use:
  - scene brightness looks wrong
  - no shadows from lights
  - render mirror or refraction into a texture
  - texture looks washed out after load
  - can bloom or post-processing run
  - author or review layered VFX at exact frames
owns: [lighting, shadows, render-target, msaa, srgb, post-process]
not_for:
  - material property types -> cocosair-materials-effects
  - camera framing or projection -> cocosair-camera
  - DOM offscreen textures -> cocosair-graphics-and-dom
layer: subsystem
metadata:
  author: "oahc09@gmail.com"
  version: "1.0.0"
  last-updated: "2026-10-13"
  description_zh: "配置灯光、阴影、渲染目标、MSAA、颜色契约和管线可达性。用于光照、阴影、离屏渲染、读回或后处理问题。"
---

# Cocos AIR rendering contracts

Stop once you can answer the task. Do not read another same-topic reference for the same question.

Scope: legacy forward lighting, shadows, offscreen targets, color contracts, pipeline reachability and timed VFX visual review.

Environment: use package imports in apps; source paths require an AIR checkout. See [context](references/context.md).

## Quick Start

For complete setup and teardown, read [Quick Start](references/quick-start.md).

For Code First HDR, multiscale Bloom, ACES/Reinhard and exposure, use [the HDR output recipe](references/pipeline-reachability.md#code-first-hdr-output). It also covers cinematic light studies and mirrored-camera capture.

Siblings: [direct dependencies](references/context.md#related-skills); reuse loaded skills.

## Triggers

- Wrong brightness or competing directional lights
- Missing shadows or unsupported light types
- Mirror, refraction or second-view camera texture
- Resize bindings, pixel readback or MSAA negotiation
- Glass or gem transmission capture
- Texture format and sRGB decode mismatch
- Bloom, post-processing or custom-pipeline availability
- Layered VFX timing, keyframes or impact-sequence review

Exact API and symptom mappings: [triggers](references/triggers.md).

## Contracts

Legacy forward uses one effective main directional light. Check the shadow support matrix and all cast/receive switches. Report requested versus effective MSAA and verify actual pixels.

ShadowMap needs `light.shadowEnabled`, caster `shadowCastingMode = MeshRenderer.ShadowCastingMode.ON`, and receivers' `receiveShadow`.

In diagnostic answers, cite the specific reference paths or links actually read and tie conclusions to those sources. Distinguish documented support, historical browser evidence and verification of the current scene; a configuration snippet is not a current runtime PASS.

Read [references/contracts.md](references/contracts.md) only when the task needs exact option rules, limits, error behavior or source annotations. Prefer the topic references below for a narrower question.

## Common Mistakes

- [HIGH] Shadow maps need all cast/receive switches.
- [HIGH] Pipeline imports do not activate post-processing.
- [HIGH] A second directional light is not an independent fill light.
- [MEDIUM] Requested MSAA may differ; validation does not build textures.

Read relevant [wrong/right examples](references/common-mistakes.md) before implementation.

## Reference map

- [Wrong brightness?](references/lighting-units.md) - Units and main light
- [No shadows?](references/shadow-matrix.md) - Support grid and switches
- [Offscreen pixels?](references/render-target.md) - Targets, MSAA and capture
- [Washed-out textures?](references/color-contract.md) - Format and decode
- [Can bloom run?](references/pipeline-reachability.md) - Pipeline reachability
- [VFX timing and visual review](references/vfx-visual-review.md) - Beats, layer roles, deterministic capture and negative controls
- For repeated layer structures, use the [AirVfxSpec field handbook](references/air-vfx-spec-fields.md) and [source authoring examples](../../tools/vfx-spec/README.md). This is not an Effect JSON replacement.
