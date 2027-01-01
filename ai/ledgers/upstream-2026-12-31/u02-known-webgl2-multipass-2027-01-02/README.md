# U02 known WebGL2 multi-pass scene (2027-01-02)

A real ordinary Code First image compositing application is verified using
SDK336, including two material programs (opaque red depth-writing and
half-alpha blue overlay) in the producer camera and a dependent camera that
samples the producer texture into RGBA16F. Different render-pass attachment
descriptors, three real shaders and native draw queues are actually used.

An application with exact known mesh/camera/target packets can invoke the
already exposed PipelineStateManager.getOrCreatePipelineState before the
first paused-scene step. This **synchronous explicit WebGL2** call is not
automatic scene-graph enumeration, does not validate every descriptor or
future dynamic packet, and is not a native asynchronous shader API. The
general U02 scene-first-frame and native async Custom WebGPU multi-pass
gates remain open.

Replay with the same source-bound SDK336 and a locally available official
Chromium normal sandbox binary:

    python runner.py /path/to/sdk-build-root /path/to/chromium new-result.json
    python independent-oracle.py new-result.json

Requires Python Playwright, Pillow, and NumPy. The script serves an original
solid white PNG through a local HTTP gate, waits for the actual request,
cancels just one subscriber and releases the active request. No fixed
sleep claims assets or material readiness. The deliberate second-program
shader syntax failure must produce native AIR_E_SHADER_COMPILE with actual
fragment source/error, zero native draws and no completed frame. Retrying
the corrected material reuses the identical already-linked base and adds
the other two programs. The first draw, resize 64→96, and restore 96→64
have three producer FBO generations and stable consumer FBO, with no
native shader compile in the three frames.

The initial fixture assertion was wrong about when base linked: actual
prior base identity was reused. That native observation is preserved as
initial-actual.json.gz, not represented as a production defect. The
intermediate two-frame pass and final three-frame receipt are preserved
separately. Final raw binaries (little-endian float32 and uint8) and six
actual PNGs are in native-readback.tar.gz. The independent parameter-free
color oracle checks every one of 106496 elements, and checks exact binary
restore and explicit negative alternatives. The runner records original
driver logs and numbered native shader source with SHA256; one deliberate
native compiler failure is expected, not an ignored unrelated error.

No engine or generated SDK file was modified. No claim is made about a
general multipass graph, mip/deferred/instanced/shadow/compute mix,
asynchronous GPU-native compilation, real physical presentation,
performance, browser matrix or independent signoff. Formal G02 remains
NOT_RUN.
