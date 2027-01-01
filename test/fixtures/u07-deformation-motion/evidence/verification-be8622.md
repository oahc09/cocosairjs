# U07 independent native skin pipeline repair — integrated candidate

The original strict RED receipts remain unchanged. Both actual independent
plain and temporal verifiers were run sequentially against the primary
integrated checkout HEAD 0da9391722ee490aff28c5bada22dfd008baafb6 before launch,
using the actual immutable DEV ESM bytes SHA256
be8622b8f589c183e37f51431cd17cdc64e7a17ac5445e73d0fa7d367b95cca7 and
compiler-source receipt SHA256
43a4de53fc6188a4333741ce2e7686c84eb22a246efd11757f2c5b150034e874,
1092/1092 exact sources. The native Dot Chromium 158 software WebGPU
runs **both naturally exited 0**; neither fixture changed. This receipt
does not establish hardware/physical GPU performance.

- Plain no-TAA morph control: 1572 → 1945 pixels (unchanged from baseline).
- Plain no-TAA pure real-time skin: 0 → 0 baseline validation failure;
  now 1572 → 1945 (909 silhouette pixels changed) and native validation null.
  Actual shader attributes and native descriptors now omit inactive location 18.
- Temporal morph and skin: each [1572,1945,1572,1945,0] for auto-rest,
  auto-deformed, authored-rest, authored-deformed and hidden control.
  Actual root matrices stay fixed; the morph weight or joint moves. Both
  auto frames reject unsupported visible geometry, select mode 0, feedback 0.
  Each authored-deformed selects mode 1 and feedback 0.9; hidden control
  selects mode 2. Independent native authored raster and actual native current
  geometry silhouettes intersect/union 1945/1945 in both cases.
- Independent authored oracle per case: 1413 interior samples; maximal UV error
  0.00021597055288458122; previous eye-depth error 8.881784197001252e-16;
  velocity horizontal min/max -0.199951171875/-0.01250457763671875.
- No native validation errors, page errors, or external requests.
- Focused test before production repair: 5 failed/13 passed. After repair:
  24/24 in new decorated-input and existing morph-vertex-id test suites.
  Primary independently verified TypeScript/provenance.

This proves the separate native skin rendering defect is repaired and the
existing authored motion path can represent and actually reproject these
deformations. **Automatic deforming-geometry motion remains unimplemented.**
Neither the actual authored oracle nor the skin pipeline repair is evidence
of automatic skin or morph motion. Mixed skin+morph, baked skin, other
GPU backends and physical hardware are not accepted by this fixture.
