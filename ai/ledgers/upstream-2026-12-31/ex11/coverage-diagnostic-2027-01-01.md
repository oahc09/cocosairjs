# EX11 low-resolution actual coverage diagnostic

Prior matrix4 fixed ROI core67 .9555983924469129, core50 .9405293546380643 FAIL. Fixed target .95 unchanged. Actual before image crop demonstrates stair-step depth silhouette. Original source depth-aware filter rejected opposite depth, extending nearest layer over reconstructed native pixel. WIP positive coverage uses same untouched 100% algorithm, same-layer Lanczos unchanged, only upscaled mixed-depth positive central 2x2 footprint. Existing reprojection/depth/motion rejection unchanged. No claim regressions cleared until actual 14+13 motion/dual/depth native and second backend finish.

New native actual 31 states natural exit0, core67 .9691078950168417 / core50 .9594015244121671 both PASS, upper67 .9610802139709124 / upper50 .9499520315780646, full .9772354286322787 / .9702232730138238. Native 100 image is EXACT byte-for-byte same as matrix4 (SHA256 c4083f89c229c6732be624cfd1111e86f56e35b59bb7b7c6c8622759f895ed03). Raw browser and screenshots saved. Capture same sequence, same composition, same fixed ROI, unchanged feedback.

SDK b54b57c27160c44b166c2f5f089c881ce6d2af783e83fb02e789a736c111e748, matching compiler source map {'compared': 1092, 'mismatches': [], 'matches': True, 'receiptSha256': 'd8b9ea3d44326b1d4e3c81e4e60391f292798525c272905e9c2ee395e45e4a14', 'origin': 'compiler-map'}
actual webgpu 31 states, closed True, errors [], nativeError []

## Existing authoritative native regression matrix
- webgpu: natural exit 0; 14 original cases / 38 actual frames. Real original assertions unchanged (depth/motion, native UI, second camera, lifecycle and unsupported cases). SDK b54b57c27160c44b166c2f5f089c881ce6d2af783e83fb02e789a736c111e748; exact compiler sources 1092/1092. Raw result coverage-taau-webgpu-green.json.gz.
- auto: natural exit 0; 13 original cases / 36 actual frames. Real original assertions unchanged (depth/motion, native UI, second camera, lifecycle and unsupported cases). SDK b54b57c27160c44b166c2f5f089c881ce6d2af783e83fb02e789a736c111e748; exact compiler sources 1092/1092. Raw result coverage-taau-auto-green.json.gz.
- webgl2: natural exit 0; 14 original cases / 38 actual frames. Real original assertions unchanged (depth/motion, native UI, second camera, lifecycle and unsupported cases). SDK b54b57c27160c44b166c2f5f089c881ce6d2af783e83fb02e789a736c111e748; exact compiler sources 1092/1092. Raw result coverage-taau-webgl2-green.json.gz.
No physical GPU throughput or complete flagship artistic effect claim. Main scene true reflection later identified as occluded by authored below-plane ground, separately investigated without modifying these exact results.
