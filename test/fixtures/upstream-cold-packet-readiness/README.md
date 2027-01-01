# U02 explicit cold draw packet native readiness

This is a controlled actual WebGPU material-first-draw fixture using the ordinary PipelineStateManager cache and GFX command buffer, not an automatic scene-graph cold collector. The material contains actual opaque/depth-write and reversed-winding transparent BLEND (cull NONE) passes. The authored real camera/local uniform buffers and real Material tint resources are used by the actual native WGSL shader. A missing active global camera binding must reject preparation. A real offscreen AirMRT target is used, with actual rgba8/1x and non-default rgba16float/4x MSAA. A green deeper triangle is an additional depth control.

The explicit packet prepares native PSOs from actual framebuffer, renderPass, IA, material pass and three real descriptor sets before any authored graphics draw. Subsequent first ordinary command-buffer draw looks up the same PipelineStateManager cache, binds the three actual sets and exact native prepared pipeline identities. The oracle checks no synchronous material pipeline creation, three actual native draws, center red+blue blend (green deeper draw rejected) and clear outside. Native RGBA/HDR texture readbacks become two PNGs.

This fixture does not claim automatic Custom glTF graph admission, because its real late-bound camera/shadow render-graph resources are unavailable until graph setup. The separate upstream-native-pso-readiness fixture verifies real ordinary glTF OPAQUE/MASK after graph discovery. Only when the automatic graph itself enumerates all real packets before any submission may a complete scene-first-frame readiness claim be made.

Execution on an actual integrated source-bound SDK:

```bash
AIR_SOURCE_ROOT=/path/to/checkout AIR_SDK_DIR=/path/to/checkout/build AIR_EXPECT_SDK_SHA=<actual SHA256> CHROME_BIN=/tmp/chromium AIR_RECEIPT_PNG_DIR=/new/evidence/png node tools/verify/upstream-cold-packet-readiness.cjs
```

Status before new integrated SDK native run: fixture compiled/static only; no native acceptance yet.
