# Q11 — Proteksi Pairip, Error Dekompilasi JADX, & Open Unknowns

Dokumen ini mencatat secara eksplisit komponen yang **tidak dapat / tidak boleh** diinspeksi karena batas proteksi proprietary, error statis decompiler, serta celah (gap) yang belum diinvestigasi.

---

## 1. Proteksi Pairip & Aset Opaque (Unknown — Di Luar Cakupan)

### Observasi
1. **Pustaka native**: `split_config.arm64_v8a.apk` memuat `lib/arm64-v8a/libpairipcore.so` (608.112 bytes).
2. **Aset biner opaque**: Di direktori root `re/extracted/base/assets/` terdapat 39 file level-atas; **34 file** di antaranya memiliki nama acak alfanumerik (mis. `0goMg8qPU8cCHhcj`, `0gomMNAlDZMugr9Q`) dan diawali magic bytes 4-byte `00 49 41 50` (`\x00IAP`). Lima file sisanya adalah aset biasa (`almo_jump.gif`, `fyb_iframe_endcard_tmpl.html`, `fyb_static_endcard_tmpl.html`, `ia_js_load_monitor.txt`, `ia_mraid_bridge.txt`).
3. **Dampak terhadap engine Web Motion**:
   - Seluruh 315 definisi `<effect>`, 13 file preset, 20 definisi live-shape, 26 engine shader, dan kelas inti `com.alightcreative.app.motion.*` berada **di luar** file `\x00IAP` dan terbaca penuh.
   - Verifikasi terhadap sampel `samples/prstdap-1182.xml` menunjukkan **23/23 efek** cocok di `assets/effects/` tanpa bergantung pada aset `\x00IAP`.

### Kebijakan & Batasan
- **Tidak ada upaya** membongkar, mendekripsi, melewati, atau merekayasa balik `libpairipcore.so` maupun 34 file `\x00IAP`. Semua komponen tersebut dicatat secara permanen sebagai **Unknown / Out-of-Scope**.

---

## 2. Error Dekompilasi JADX CLI (Observasi)

- JADX CLI v1.5.7 memproses 29.743 kelas pada `base.apk` dan selesai dengan exit code `3` (`314` error non-fatal secara keseluruhan, mayoritas di pustaka pihak ketiga/iklan/SDK).
- Di dalam namespace `com.alightcreative.*` (642 file Java), terdapat **12 file** yang memuat marker error JADX (`JadxOverflowException`, `JadxRuntimeException`, atau `Method dump skipped`):
  1. `com/alightcreative/account/Tuh.java` (`JadxOverflowException` pada 3 metode — modul akun, tidak relevan dengan renderer)
  2. `com/alightcreative/app/motion/activities/EditActivity.java` (`JadxOverflowException` pada 1 metode UI editor)
  3. `com/alightcreative/app/motion/scene/ElementTag.java` (`JadxRuntimeException` pada inisialisasi enum warna tag editor)
  4. `com/alightcreative/app/motion/scene/ExportFormat.java` (`JadxRuntimeException` pada inisialisasi enum format ekspor)
  5. `com/alightcreative/app/motion/scene/SceneKt.java` (`JadxOverflowException` pada 1 metode)
  6. `com/alightcreative/app/motion/scene/rendering/SceneElementRenderingKt.java` (perlu dicek saat Q4; dapat dibaca lewat fallback bytecode/smali jika metode penting terdampak)
  7. `com/alightcreative/app/motion/scene/timemapping/TimeMappingKt.java` (`JadxOverflowException` pada `TimeMappingKt$1.invokeSuspend` — berdampak pada investigasi detail `speedMap` di Q4/Q8)
  8. `com/alightcreative/app/motion/scene/visualeffect/VisualEffectKt$loadVisualEffectPresets$2$3.java`
  9. `com/alightcreative/backup/domain/usecases/internal/QR.java` (modul backup)
  10. `com/alightcreative/maineditor/presetpreview/ui/QR.java` (modul UI preview)
  11. `com/alightcreative/monetization/ui/h.java` (modul monetisasi)
  12. `com/alightcreative/widget/Br.java` (modul widget UI)

---

## 3. Open Unknowns & Gap Investigasi (Tahap C Berikutnya)

### Belum Diinvestigasi (Dijadwalkan di Gelombang Berikutnya)
- **Q3 — Transform & Kamera/Perspektif** (`04-transform.md`): urutan perkalian matriks (`location`, `pivot`, `scale`, `skew`, `rotation`, `orientation`, `parent` chain, kamera perspektif/ortografis & `fov`).
- **Q4 — Pipeline Render & Compositing** (`05-render-pipeline.md`): `SceneElementRenderingKt`, `locallyApplied` efek, alur 24 `blend-*.xml` vs `BlendingMode`, `precompose` (`dynamicResolution`/`fixedResolution`/`off`), `acTime` (`gctx.sP()`), clipping mask/group, serta efek native `repeat.scatter` yang dipakai di sampel.
- **Q6 — Shapes & Path** (`07-shapes.md`): eksekusi live-shape JS (`getPath`), `CubicBSpline` tessellation, `<drawing>` strokes, `path-stroke` caps/joins/ends.
- **Q7 — Text & Fonts** (`08-text.md`): layout/wrapping/baseline `TextElementTypeImpl`, resolusi nama font, `texttransform`.
- **Q8 — Media & Audio** (`09-media.md`): `TextureCropMode` (`stretch`/`fit`/`fill`) UV math, `inTime`/`outTime`/`loop`/`speedMap` (termasuk memeriksa bytecode `TimeMappingKt`), audio `<gain>`.
- **Q9 — Warna, Alpha & Frame Quantization** (`10-color.md`): konvensi premultiplied vs straight alpha di seluruh pipeline, konversi `#AARRGGBB`, pembulatan frame time pada `fphs`.
- **Q10 — Pustaka Native** (`11-native.md`): apakah `libnative-filters.so` atau `libalight-nanovg.so` dipanggil untuk jalur render yang relevan bagi Web Motion.

### Gap Kecil dari Q1, Q2, Q5
- Detail skema `<animator>` (`AnimatorSerializerKt`) — 0 instance di sampel `prstdap-1182.xml`.
- Urutan komponen `QuaternionKt.toQuaternionOrNull` untuk properti `quat`/`orient`.
- Tabel permutasi persis di `SimplexNoiseKt` untuk paritas bit-level pada `RandomEasing` dan `AM.simplexNoise`.
- Penanganan `EdgeDecorationType.GLOW` dan shadow arah `INSIDE` (tidak dipetakan dalam `AbstractC3854p.R2g`).
- Verifikasi runtime pada perangkat Android nyata belum dilakukan; seluruh catatan saat ini murni berasal dari bukti statis.
