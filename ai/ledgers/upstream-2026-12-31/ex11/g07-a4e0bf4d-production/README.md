# Actual production HBAO native-grid activation and quality verification

Exact integrated source HEAD 580a297720fcee41ea0d3ebd748c78883e15ea2f, DEV a4e0bf4d5d2f8af1159919fc266b36f1369d0f7462bd00999b3ddf37513f9723, compiler source-map receipt 06fdc9f47cafe1818ad779971015bcdffe801db1e2097625998f3a81f83dc432, 1096/1096 exact. Separate actual native WebGPU activation probe naturally exited zero: HBAOPass material, registered variant, and four real material pass programs use `air-hbao-native-grid`; current actual remapped DepthTex declaration is set0/binding3, and the three changed GLSL4 macros use real textureSize. Original effect still retains its macros. No local HTTP shader override.

Unmodified official verifier: WebGPU 31 states and WebGL2 explicit fallback 2 states, natural exit 0, both browser pages closed, no page/native/external errors or warnings. 26 of 33 PNGs byte-identical to the archived old official matrix, including WebGL2 fallback and native 100% reference. Quality scores computed against the unchanged old 100% screenshot and the exact fixed x40:600 y65:390 Gaussian11x11 sigma1.5 crop5 core:

| Scale | Stock | Production fix | Strict .95 gate |
|---|---:|---:|---|
|100%|1|1, PNG byte-identical|reference|
|67%|.955993431064|.958875445850|PASS|
|50%|.909095817283|.947445800608|FAIL|

Actual production 100/67/50 image RGB byte arrays exactly match the isolated shader intervention from prior native diagnosis. Production HBAO repair is verified, but G07 50% quality remains strictly FAILED/experimental. No change to ROI, threshold, construction, AO setting or reference. Software GPU only, no physical GPU/mobile timing acceptance. All 33 actual official PNGs and both raw receipts preserved in private Library libfile_fde3_f-d5d8b58d89508191a44d12a997416105_ed6c7e5d2b30819199f7ccaf30186847 (4,627,298 bytes, SHA256 c548b1daef1df83831f42902deb420c4b0678608629c8518c21a9bdd4fd0df62). Individual PNG hashes and SSIM report are retained beside this file.
