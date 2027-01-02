# Actual source-bound native combined Morph→skin and pure regression PASS

Integrated checkout HEAD 6b684696fb0d4cfb81b7557f8b07d506d0b62689, actual
DEV bd28eea90cdfff2048f2599827e29ab441f41db6535f69d580acc53b327b0650,
compiler receipt 3aae6103dfd97591e6d745e3faac30f078105742dc13f7b91c965f1e914b2dd7.
Latest compiler source graph **1093/1093** matches exactly. Native Chromium
158 software WebGPU, strict combined and pure Morph/skin verifiers both
naturally exited 0 in sequential actual executions. No GPU validation,
page or external errors. Two complete raw receipts and 24 original PNGs
archived here and in sibling pure-controls-bd28eea9.

Combined actual legal glTF scene includes both CC_USE_MORPH and
CC_USE_SKINNING with GPU POSITION deltas, interleaved mapped joint inputs,
real-time UBO and two weighted joints. Morph weight and animated joint
rotate/move 0→1→.25, so both actual previous states must independently match.
Native geometry pixels 1572→1829→1620 with unchanged root.

| Actual condition | Result |
| --- | --- |
| Correct Morph→skin order | 1829/1829 actual vs independent native geometry, IoU 1 |
| Wrong Skin→morph order | 1601/1853 IoU .8640043173, 252 pixels different |
| Auto forward field | 1320/1320 nonzero sampled interior; actual/independent mask 1829/1829, IoU 1 |
| Forward max analytic UV / depth error | .00024418222085847985 / 8.881784197001252e-16 |
| Auto non-rest return | 1150/1150 nonzero; actual/independent mask 1620/1620, IoU 1 |
| Return max analytic UV / depth error | .0002318175518128962 / 8.881784197001252e-16 |
| Auto vs independent authored GPU forward/return | max per-channel errors 3.0517578125e-05 / 1.52587890625e-05, all alpha exactly equal |
| History and controls | mode 2 feedback 0→.9→.9, authored mode 1 priority, hidden native rigid mode 2 |
| Reset | 1829/1829 invalid → all 1829 valid, stable max UV .00028870769661324433 |

Pure controls: both actual glTF pure Morph and pure real-time UBO skin show
identical prior established geometry 1572→1945→1665, 1413/1187 nonzero
samples, IoU 1 against actual and independent GPU masks, analytic UV max
.00021597055288458122 / .00028734528616575217 and depth error
8.881784197001252e-16. Auto vs independent GPU max 1.52587890625e-05,
alpha exactly equal. Reset invalid/valid 1945/1945 unchanged, stable max UV
.00036398115981215123. Both authored and hidden controls remain unchanged.

Separate exact production shader standalone evidence establishes the two
wrong mixed previous state alternatives have clear errors. The archived
actual baseline RED showed combined visible motion unsupported before repair.
This is bounded software-native WebGPU support for verified float GPU
POSITION Morph and pure/combined real-time UBO LBS with confirmed static
interleaved joint/weight layout. Real-time joint texture, baked skin,
packed/precomputed morph, additional vertex formats, physical GPU/mobile
performance, broad production scenes or all U07 requirements are not
accepted by these fixtures.
