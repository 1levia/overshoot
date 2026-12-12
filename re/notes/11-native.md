# Q10 — Pustaka Native (`.so`) pada `split_config.arm64_v8a.apk`

Analisis statis atas seluruh pustaka native di `re/extracted/arm64/lib/arm64-v8a/` serta titik pemanggilan `System.loadLibrary` / `H0S.Db.T` pada hasil dekompilasi `base.apk`.

---

## 1. Inventaris Pustaka Native & REA Evidence

### Observasi
Dari `re/extracted/arm64/lib/arm64-v8a/` (di luar pustaka AndroidX/SDK pihak ketiga), terdapat lima pustaka native utama yang relevan untuk diaudit:

| Pustaka `.so` | Ukuran (bytes) | Jumlah Export | REA Evidence / View ID | Pemanggil di DEX | Peran di Alight Motion |
| :--- | ---: | ---: | :--- | :--- | :--- |
| `libalight-nanovg.so` | 314.024 | 431 | Parent `ev_6fb28c39c683d19ad0caf80e591c65ed1e3478f4c4540f3fe6c7c6349d0c86a8`<br>Summary `ev_6a07b9eefc63e874b8f30abb667d475dc4359bf53ca7ce2241d7039bc83ecff8`<br>Page 1 `ev_6abd2e34672e81f72cee59a36ce2e88bd979912d9785ab7707daa88081375c0e` | `p071k/azL.java`, `xN/Odc.java` | **Vector 2D rasterizer (NanoVG GLES2)** via `Java_com_alightcreative_nanovg_NanoVGWrapper_*` — dipakai untuk menggambar fill/stroke shape, path, border, dan text vector path ke FBO/OpenGL. |
| `libalight-giflib.so` | 3.066.032 | 3.283 | Parent `ev_1876a27ac389cbafedeefadeb7bbf5f7e17502f1c1b1e203e05af772bbe5e9b0`<br>Summary `ev_a341d985fc84deed4bf0769bbe4c8a13f90a5ec6ee6f5ae51db1069963e788f9` | `ix/Db.java`, `xN/Odc.java` | **Codec GIF (ekspor/decoding GIF)** — hanya dipakai untuk media/export GIF, bukan untuk shader atau pipeline kompositing efek. |
| `libnative-filters.so` | 23.712 | 1 (`JNI_OnLoad`) | `ev_b6bab9b84fcb9717593bfa053911024ecb6e5e1ec3916b3eda81336681c4e7f3` | `com.facebook.imagepipeline.nativecode.Tuh` (`H0S.Db.T("native-filters")`) | **Facebook Fresco ImagePipeline** (pihak ketiga, filter gambar standar Fresco). **Tidak dipanggil** oleh render engine scene Alight Motion (`com.alightcreative.app.motion.scene.*`). |
| `libjavet-v8-android.v.4.1.4.so` | ~15 MB | (Javet V8 standar) | — (diidentifikasi dari metadata APK & impor `com.caoccao.javet.*`) | `ScriptEngine.java` (`com.caoccao.javet.*`) | **V8 JavaScript engine** untuk menjalankan `<script>` efek dan live-shape `getPath()`/`getHandles()` (lihat `06-effect-runtime.md` & `07-shapes.md`). |
| `libpairipcore.so` | 608.112 | (Out-of-scope) | — | Pairip loader | **Anti-tamper / proteksi aplikasi** — permanen **Unknown / Out-of-Scope** (lihat `12-unknowns.md`). |

---

## 2. Detail `libalight-nanovg.so` & `NanoVGWrapper`

### Observasi
1. Dari 60 simbol pertama yang dipaginasi (`ev_6abd2e34672e81f72cee59a36ce2e88bd979912d9785ab7707daa88081375c0e`), `libalight-nanovg.so` mengekspor fungsi standar C API NanoVG (`nvgBeginFrame`, `nvgBeginPath`, `nvgBezierTo`, `nvgFill`, `nvgStroke`, `nvgLineCap`, `nvgLineJoin`, `nvgTransform`, dll.) bersama wrapper JNI `Java_com_alightcreative_nanovg_NanoVGWrapper_*`.
2. Kelas `p071k.azL` memuat `System.loadLibrary("alight-nanovg")` dan memetakan perintah vektor `p071k.DK` (path moveTo/lineTo/bezierTo/circle/rect/close + solid/hole winding) serta `p071k.FxE` (fill color, stroke width, cap, join) langsung ke panggilan NanoVG di atas konteks GLES2 milik `p071k.OT2`.
3. Tidak ditemukan export shader efek visual kustom, filter piksel C++, atau mesin keyframe native di dalam `libalight-nanovg.so`, `libalight-giflib.so`, maupun `libnative-filters.so`.

---

## 3. Implikasi Arsitektur untuk Web Motion

### Inferensi
1. **Nol efek visual proprietary di C++/native**: Seluruh 315 efek visual Alight Motion berjalan 100% dari gabungan:
   - GLSL ES 1.00 fragment/vertex shader di `assets/effects/*.xml` & `assets/shaders/*` (dieksekusi di GPU),
   - Skrip JavaScript ES di `<script>` / `assets/scripts/` (dijalankan di V8 pada Android → dapat dijalankan native di JS sandbox / Web Worker / evaluator TS di browser), dan
   - Logika Kotlin/Java di `SceneElementRenderingKt`, `RepeatEasingKt`, `TextElementTypeImpl`, `ShapeElementTypeImpl`, dll. (sudah terdokumentasi di Q2–Q9).
2. **Pengganti `libalight-nanovg.so` di browser**:
   - Browser sudah memiliki mesin rasterisasi path 2D + text outline berakselerasi (`Canvas2D` / `Path2D` / `OffscreenCanvas`, atau tessellator WebGL seperti `earcut` + polyline stroke expansion untuk paritas stroke/stencil penuh).
   - Untuk Fase 2–3, rasterisasi path vektor ke tekstur WebGL2 (atau stencil mask) via `OffscreenCanvas` 2D / tessellator vektor menggantikan peran `libalight-nanovg.so` tanpa memerlukan WebAssembly port NanoVG kecuali dibutuhkan optimasi performa lebih lanjut.
3. **Tidak perlu investigasi Ghidra/disassembly mendalam** untuk `libnative-filters.so` maupun `libalight-giflib.so` karena keduanya bukan bagian dari pipeline render efek scene.

---

## 4. Unknown / Batasan
- **Belum diaudit baris demi baris**: Isi internal biner `libalight-nanovg.so` (apakah ada modifikasi minor terhadap NanoVG upstream seperti miter limit default atau anti-aliasing fringe width) belum dibongkar dengan decompiler native; diasumsikan mengikuti NanoVG GLES2 standar sampai uji paritas visual Fase 3 menunjukkan deviasi.
- **`libpairipcore.so`**: Permanen di luar cakupan (lihat `12-unknowns.md`).
