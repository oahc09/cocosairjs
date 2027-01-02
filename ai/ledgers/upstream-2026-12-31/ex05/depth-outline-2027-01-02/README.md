# U06 experimental depth-based outer outline (2027-01-02)

Existing Code First extension points suffice for this narrowly scoped P2
prototype: an application-owned Effect reuses the existing DeferredTAA0
input layout, not temporal history, and a BasePass inserted after forward
transparency reads the actual current camera color and depth. The shader
colors outside pixels with one of four occupied neighbors. It leaves the
entire interior and distant background untouched, including alpha cutout
boundaries and the animated skinned silhouette. No production API is added.

Replay using the exact SDK336 (the browser-run DEV hash is in receipt.json),
its original files at vendor/builtin-source/generated/custom-effects.json
and custom-layout.bin, and an installed official Chromium with normal
sandbox:

    python runner.py /path/to/sdk-and-vendor /path/to/chromium new-result.json
    python independent-oracle.py new-result-images

Python requires Playwright, Pillow and NumPy. The separate mathematical
oracle derives the shape by inverse parameterization of a parallelogram,
not by reading the JavaScript oracle or GPU depth. Positive evidence and
negative controls are in independent-oracle.json; native-images.tar.gz
contains the 12 original native images. Different GPU/backend results
must be treated as new observations.

This is a color/depth compositing prototype limited to an opaque or
binary MASK foreground on an empty depth background, one full-size
camera, and a two-joint skinned quad. Not a general material outline,
transparent outline, interior depth crease detector, complete CSM,
formal G06 pass or physical/device/independent acceptance. The existing
engine and original gate statuses remain unchanged.
