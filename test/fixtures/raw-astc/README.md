# Raw ASTC legal fixtures

All samples are own original 64/128/192/255 solid image bytes, encoded with Khronos KTX-Software 4.4.2. The official KTX validator runs before the compressor-produced ASTC level is wrapped with the standalone ASTC header. No third party images. Run generate.py with KTX pointing to the pinned native tool. Published Linux x86-64 distribution SHA256 ca635ed489d8bf54fac8d7687056c651193de0740830a7738cc034adc63e3027. The 5×4 non-divisible image size 9×7 and its 4×3 mip deliberately exercise correct block rounding and view offsets. See official Khronos source [v4.4.2](https://github.com/KhronosGroup/KTX-Software/releases/tag/v4.4.2).

Reconstruction after host reset: do not treat this fixture checkpoint as a green test receipt. These tests exercise ordinary valid texture input only.
