# Exact native production float joint texture and owned GPU history PASS

Native Chromium 158 software WebGPU, exact production SKIN_TEXTURE_WGSL
and SKIN_TEXTURE_SNAPSHOT_WGSL extracted before build. Actual current
RGBA32F 256×3 texture (no COPY_SRC), owned prior 768 vec4 uniform/storage
palette, native indexed interleaved buffer stride88 with uint32x4 joints
at offset24 and float32x4 weights at40. Moving weighted joint slot255,
two influences .25/.75, actual current texture rows copied by compute
after native raster (not CPU current-as-prior). Real joint translation
and 15° rotation over 0→1→.25.

Independently computed 64×64 barycentric interior coverage 495/571/514.
Naturally exited 0, native compilation [] and validation null throughout:
rest 495/495 invalid; forward 571/571 nonzero with max analytic UV
.00038806035049387955, return 514/514 nonzero with max analytic UV
.0003623533923794442, depth max0. Non-rest return disproves fixed
bind-pose/aliased current history. Exact production source, render shader
and snapshot shader hashes in standalone-green.json.

This is native shader/layout/history proof only, not complete engine
descriptor, actual scene transition or real-time texture integration
acceptance. The actual source-bound legal GLTF256 and Code First
257-joint fixture must subsequently pass.
