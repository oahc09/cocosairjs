# Historical observed U12 dual-pipeline RED, 03:31 Beijing

Original Dot host reset before the local raw receipt/16 PNGs could be published. Local receipt and screenshots were actually generated but lost; this file records only the terminal observations already reported, not synthetic replacement raw data. Retain the earlier fully published legacy native red in mixed-slot-red.json.

Same source-bound SDK b675a7acb306298391176be23ab5ee61a7a53af12dad6bceace807f07f9f9f4a, source receipt 9943d517a8c39a6e895e4454044221ab67364847b63904ba525d82051281bf76 (1089 paths, 0 mismatches), Chromium158.0.8127.0 software WebGL2. Runner AIR_EXPECT_RED=1 actually exited0. Terminal counts (captureGreen, mainGreen, captureRed, mainRed):
- Legacy separate (870,870,0,0), mixed(0,870,0,0).
- Custom separate (870,870,0,0), mixed(0,870,0,0).
- Legacy with ordinary alpha blend separate(870,870,630,360), mixed(0,870,0,360).
- Custom with ordinary alpha blend separate(870,870,630,630), mixed(0,870,0,360).
- Separate green center [16,222,31,255]; mixed capture gray [51,51,51,255] legacy, [51,51,51,0] Custom.

Local fixture+evidence commits observed 751eaed and 018633ea3e198884e5c4554d8f68f0c3d247e24f; they are not remote durable commits. Reconstructed fixture from exact prior edit steps, must run fresh RED again and save actual raw receipt before production GREEN. No physical GPU claim.
