# U07 opt-in WebGL2 temporal upscaling — scoped software-GPU evidence

Source candidate e3e385e20c682dd73440c284e277540283b1b2f4; native runner 04d97bb3da38b908b29546f1e7e91fbe90a1b2cd. SDK SHA256 b675a7acb306298391176be23ab5ee61a7a53af12dad6bceace807f07f9f9f4a, compiler-source binding 1089/1089; Node 24.24.0, Chromium 158.0.8127.0, headless native WebGL2 ANGLE/SwiftShader. Native SDK build exit 0 (ccbuild 154.9 s); first tsc RED: Uniform metadata used structurally invalid objects; corrected Uniform instances, full tsc exit 0. Existing stock TAA/HDR Jest 12/12 (two suites). Strict browser matrix 12/12, 30 controlled frames, natural exit 0, no page errors.

- Prior depth disocclusion: actual far surface x74 current-only 0, stock TAA 185, candidate 0; neighboring far bright x75 = 224. Same-depth changing surface x121 current-only 142, stock 214, candidate 216, demonstrating history remains active, not globally suppressed.
- Native UI: separate real Canvas/Graphics camera and target; scene scale 50/67/100% native UI byte-identical SHA256 02dd1994289bfaca36a1791da52d3926ab2122c454c35308a743f9b3194c78fb; original half-scale before correction blurred one-pixel bars to zero. Real low depth targets 80×48 / 107×64 / 160×96; native resolve always 160×96, later actual resize 192×112.
- Authored scene-raster RGBA32F UV motion on an actual moving rendered mesh: x81 with rigid fallback/no vector 142, valid authored vector+prior eye depth 216, wrong depth 99 returns 142. This demonstrates consumed motion, not automatic per-object motion generation; unregistered objects still rely on camera reprojection/prior-depth and registered rigid bounds reject conservatively.
- Actual jitter phases differ. Sequence feedback [0,.9,.9,0,0,0,0,.9] on first frame, retained camera movement, camera cut, 50→67→100% scale changes, resize and stable following frame; all UI hashes identical. Bilinear variant active, FSR skipped after temporal resolve, stock FSR remains two actual passes; simultaneous transparent isolation explicitly uses stock isolation with inactive status.
- First native observations had pooled instrumentation contamination in earlier graph rows; kept raw separately with caveat. Final strict frozen records in taau-runtime-matrix-green.json and 26 PNGs are authoritative for graph/reset assertions.

Remaining: full native automatic object-velocity render and skin/morph/alpha/deforming motion; perspective/camera numerical oracle, per-camera temporal depth lifetime and device restoration tests, EX11 water scene and independent 3D/UI/other scene cases, WebGPU or explicitly scoped fallback, unsupported alpha-mask/transparent ordering combination tests, fixed-snapshot pixel quality and physical GPU performance. 50/67% thin source geometry may alias in source raster; the test does not establish SSIM, flagship visual acceptance or G07. No physical-device data.

Screenshot manifest:
- candidate-bilinear-fsr-main-1.png: `a34b7a8750f680abab700083d830fa3adcacef627644b57d1fc48acbda9d922e`
- candidate-bilinear-fsr-ui-1.png: `6a76917166136d48ca07106fde55eb92f07875a6a238941b21077699bcc30a16`
- candidate-full-main-1.png: `1da4ccfc09fc9a972001ea22537b05c9b765b0685b02236cf2f4856abe2d6009`
- candidate-full-ui-1.png: `6a76917166136d48ca07106fde55eb92f07875a6a238941b21077699bcc30a16`
- candidate-half-main-1.png: `5c1fc0dc3612dcbbcbe1110f1f4bc8f635dec833db4bdf7c16868a99498d13ae`
- candidate-half-ui-1.png: `6a76917166136d48ca07106fde55eb92f07875a6a238941b21077699bcc30a16`
- candidate-sequence-main-1.png: `7cdfaa1c6d56f17e263c66494b2a6afc1318d46c8374b759c03b5363f777aeee`
- candidate-sequence-main-7.png: `281da81661a5cca4e16300a87a72759b3d56cedaae8e4b0725441ba1d04dc373`
- candidate-sequence-ui-1.png: `6a76917166136d48ca07106fde55eb92f07875a6a238941b21077699bcc30a16`
- candidate-sequence-ui-7.png: `6a76917166136d48ca07106fde55eb92f07875a6a238941b21077699bcc30a16`
- candidate-two-thirds-main-1.png: `39c061b14619cafb12fe01fe91575fcca78be46eee2507ad29554d9582b891f2`
- candidate-two-thirds-ui-1.png: `6a76917166136d48ca07106fde55eb92f07875a6a238941b21077699bcc30a16`
- fallback-isolation-main-1.png: `6e7535f77d692f8383b470b585cbee562b191f35cfd7568787e5523bfe9b29a8`
- fallback-isolation-ui-1.png: `6a76917166136d48ca07106fde55eb92f07875a6a238941b21077699bcc30a16`
- motion-none-main-1.png: `8e14a275a8550101af46083adcc8a549afddb833a246611dd6c5524bfd57b3b4`
- motion-none-ui-1.png: `6a76917166136d48ca07106fde55eb92f07875a6a238941b21077699bcc30a16`
- motion-valid-main-1.png: `986be0995d44ab6e3e5f12cd07bbdd5ecd9fa9cc7eca7cc77a4b127b0e2eef25`
- motion-valid-ui-1.png: `6a76917166136d48ca07106fde55eb92f07875a6a238941b21077699bcc30a16`
- motion-wrong-depth-main-1.png: `8e14a275a8550101af46083adcc8a549afddb833a246611dd6c5524bfd57b3b4`
- motion-wrong-depth-ui-1.png: `6a76917166136d48ca07106fde55eb92f07875a6a238941b21077699bcc30a16`
- off-full-main-1.png: `852148998813ca44532513546ad1710f36648c27883b097c007c273d8d01d7dc`
- off-full-ui-1.png: `6a76917166136d48ca07106fde55eb92f07875a6a238941b21077699bcc30a16`
- stock-fsr-control-main-1.png: `ed3a0936361ae5826138f5cee22fec9d655d971fce9cb4ca9519fa06f6f5fbe5`
- stock-fsr-control-ui-1.png: `6a76917166136d48ca07106fde55eb92f07875a6a238941b21077699bcc30a16`
- stock-full-main-1.png: `6e7535f77d692f8383b470b585cbee562b191f35cfd7568787e5523bfe9b29a8`
- stock-full-ui-1.png: `6a76917166136d48ca07106fde55eb92f07875a6a238941b21077699bcc30a16`

## Independent two-camera matrix

Same source-bound SDK, actual second 107×64 and first 80×48 depth histories, distinct native color resources per camera. 14/14 scenario matrix, 38 controlled native frames, natural exit 0, no page errors. Second camera exact output hash in every frame equals the isolated actual control without first-camera TAA; first camera cut preserves second feedback .9, second disable emits no TAAU pass and re-enable seeds feedback0, first history unaffected. This tests camera-scoped runtime ownership and reuse, not a device-loss / physical allocation proof.

- aux-only-control-aux-1.png: `9373aa9700b344204594189be5790cda93ff7429fc9c47b088cdf0b079bc6d62`
- aux-only-control-aux-3.png: `f6514af2c952f2e774c0222e674a3552d7089f91ea2736addfad41e95ace2ee6`
- aux-only-control-main-1.png: `842e97d13ebcfbdc73f1fe281d22d40f2e973cf28d8bc03d0163cf69c10dcc26`
- aux-only-control-main-3.png: `842e97d13ebcfbdc73f1fe281d22d40f2e973cf28d8bc03d0163cf69c10dcc26`
- aux-only-control-ui-1.png: `6a76917166136d48ca07106fde55eb92f07875a6a238941b21077699bcc30a16`
- aux-only-control-ui-3.png: `6a76917166136d48ca07106fde55eb92f07875a6a238941b21077699bcc30a16`
- two-temporal-aux-1.png: `9373aa9700b344204594189be5790cda93ff7429fc9c47b088cdf0b079bc6d62`
- two-temporal-aux-3.png: `f6514af2c952f2e774c0222e674a3552d7089f91ea2736addfad41e95ace2ee6`
- two-temporal-main-1.png: `b9e582de1f9e0fc30aa7829d7e56356d1a1b17c9282f279ab6419b9d30fffdde`
- two-temporal-main-3.png: `4247146090bdbbdf74d5c3d46bdb0e04f528e7053a61b4cff54d28c5af9e76e1`
- two-temporal-ui-1.png: `6a76917166136d48ca07106fde55eb92f07875a6a238941b21077699bcc30a16`
- two-temporal-ui-3.png: `6a76917166136d48ca07106fde55eb92f07875a6a238941b21077699bcc30a16`
