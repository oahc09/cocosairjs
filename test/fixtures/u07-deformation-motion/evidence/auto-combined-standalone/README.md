# Exact combined shader and native GPU palette snapshot standalone PASS

Native Chromium 158 software WebGPU, exact production WGSL and compute
snapshot shader extracted before build; compile-time joint palette rows 90.
This test uses identical binding classes and actual indexed UBO LBS with
independent morph delta texture and current/previous weights. The actual
moving joint rotates while morph changes, with two weighted joint influences
(.25 identity, .75 animated). A separate GPU compute pass after each raster
captures its current palette into a dedicated prior resource.

Natural exit 0, compiler messages [], native validation null for all frames.
Precomputed independent 64×64 interior coverage 495/587/509; first frame
495 invalid/495, forward 587/587 nonzero, return 509/509 nonzero.
Max correct analytic UV errors 0.0001604440672480223 and
0.00021151663895579986, depth error zero.

Wrong history controls use the same actual native velocity pixels and
independently evaluate two incorrect prior poses:
- current morph / previous joint: forward error 0.15435227691792586,
  return 0.08582745895766042.
- previous morph / current joint: forward error 0.045670313549286246,
  return 0.06446272432032041.

These establish that both independent actual previous states are needed,
not simply the correct current geometry. They are not engine glTF acceptance;
the source-bound actual combined scene and lifecycle must also pass.
