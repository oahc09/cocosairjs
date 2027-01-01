# U12 material copy and transmission capture ownership (2027-01-02)

A genuine camera-owned scene-color texture was copied into a new authored
material when the caller cloned a live capturing instance. After disable
the clone retained its old capture color; after the capture target was
destroyed it retained an invalid texture and visibly rendered black.
The independent self-built control material using an external texture
remained correct, even after the original directly imported GLB was unloaded.

The fix distinguishes temporary capture overrides from authored material
properties at Material.copy; ordinary property copies remain untouched.
The existing capture continues to expose live render bindings through
getProperty. Runtime metadata uses weak material ownership and is removed
when the capture releases the recorded material. Copying a construction
from a source that has explicitly changed its property since capture
continues normal copy semantics (only the exact temporary value is replaced).
The CPU test uses real Material and MaterialInstance copies, two distinct
slots and external textures, and actual capture CPU reclassification;
the native fixture verifies the actual GLB HTTP DirectLoader and pixels.

Use the source-bound SDK338 with its original build and vendor files:

    python runner.py /path/to/checkout /path/to/chromium result.json 0
    python runner.py /path/to/checkout /path/to/chromium projected.json 1
    python adjacent-native.py /path/to/checkout /path/to/chromium adjacent.json

Playwright, Pillow and NumPy are needed. The replay uses a normal browser
sandbox and original independently authored GLB. The adjacent script loads
the repository's original mixed-slot and multiview fixtures unchanged via
loopback, independently checks scoped original lifecycle/optical invariants,
and records 78 native PNGs. It is not a rerun of the formal browser/Gallery
matrix. Native screenshots include the original RED and both corrected cases,
and the separate independent-oracle can be run after extracting
native-images.tar.gz.

No new production API or support for arbitrary deferred graph/unsupported
projected/mip WebGPU path is implied. Actual current SDK338 WebGL2 software,
CPU checks and build evidence are distinct from complete formal G12,
physical GPU, independent acceptance, and historical SDK336 results.
