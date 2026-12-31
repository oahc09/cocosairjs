# Transmission material lifecycle (WebGL2)

1. From the repository root, run `npm run build`.
2. Serve the repository locally (for example, `python3 -m http.server 8000 --bind 127.0.0.1`).
3. Open `http://127.0.0.1:8000/tools/debug/probes/transmission-material-lifecycle/`; inspect `window.transmissionLifecycle` after `done` is true. Require `ok === true`, all 11 checks true, and no exception. The two cameras render to textures; the document canvas is not the readback.

A fixed foreground glass quad refracts a bright opaque marker. The probe compares native 8×8-pixel center blocks on both the captured scene and the final image against an opaque-from-start control. It checks the glass exclusion state, swaps the marker to opaque without disabling capture, then checks disable/re-enable as a separate control. The second sequence replaces transmission material A with a distinct transmission material B in the same native slot: the live scene texture must bind to B, then disabling capture must restore **B's** original texture and vector, not A's or the capture's.

The checks concern a single material slot and a stationary, full-viewport camera. They are not a performance benchmark or device certification. Collectors can install `window.onTransmissionReadback(name, offRgba, mainRgba, width, height)` before module startup to retain the actual readbacks.
