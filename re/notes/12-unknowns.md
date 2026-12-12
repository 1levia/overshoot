# Q11 — Proteksi Pairip, Error Dekompilasi JADX, & Open Unknowns

Dokumen ini mencatat secara eksplisit komponen yang **tidak dapat / tidak boleh** diinspeksi karena batas proteksi proprietary, error statis decompiler, serta celah (gap) dan batas verifikasi setelah seluruh investigasi statis Fase 0 (Q1–Q10) selesai.

---

## 1. Proteksi Pairip & Aset Opaque (Permanen: Unknown — Di Luar Cakupan)

### Observasi
1. **Pustaka native**: `split_config.arm64_v8a.apk` memuat `lib/arm64-v8a/libpairipcore.so` (608.112 bytes).
2. **Aset biner opaque**: Di direktori root `re/extracted/base/assets/` terdapat 39 file level-atas; **34 file** di antaranya memiliki nama acak alfanumerik (mis. `0goMg8qPU8cCHhcj`, `0gomMNAlDZMugr9Q`) dan diawali magic bytes 4-byte `00 49 41 50` (`\x00IAP`). Lima file sisanya adalah aset biasa (`almo_jump.gif`, `fyb_iframe_endcard_tmpl.html`, `fyb_static_endcard_tmpl.html`, `ia_js_load_monitor.txt`, `ia_mraid_bridge.txt`).
3. **Dampak terhadap engine Web Motion**:
   - Seluruh 315 definisi `<effect>`, 13 file preset, 20 definisi live-shape, 26 engine shader, katalog 884 Google Fonts (`res/raw/fontdb.json`), dan kelas inti `com.alightcreative.app.motion.*` berada **di luar** file `\x00IAP` dan terbaca penuh.
   - Verifikasi terhadap sampel `samples/prstdap-1182.xml` menunjukkan **23/23 efek** cocok di `assets/effects/` tanpa bergantung pada aset `\x00IAP`.

### Kebijakan & Batasan
- **Tidak ada upaya** membongkar, mendekripsi, melewati, atau merekayasa balik `libpairipcore.so` maupun 34 file `\x00IAP`. Semua komponen tersebut dicatat secara permanen sebagai **Unknown / Out-of-Scope**.

---

## 2. Error Dekompilasi JADX CLI (Observasi & Evaluasi Dampak)

- JADX CLI v1.5.7 memproses 29.743 kelas pada `base.apk` dan selesai dengan exit code `3` (`314` error non-fatal secara keseluruhan, mayoritas di pustaka pihak ketiga/iklan/SDK).
- Evaluasi terhadap 12 file di namespace `com.alightcreative.*` yang memuat marker error JADX:
  1. `SceneElementRenderingKt.java` — **Terdampak hanya pada `renderGeneralElementSelectionAndEditMode`** (UI seleksi editor). Seluruh pipeline render (`renderWithEffectsInternal`, `renderWithRepeat`, 7 repeat effects) terdekompilasi bersih (`ev_1ad1bf23…`).
  2. `TimeMappingKt.java` — **Terdampak pada `TimeMappingKt$interpolatedKeyframes$1.invokeSuspend`** (`JadxOverflowException`). Kontrak luar (`toTimeMapping-Uq-o2Ic`, `itemDurationBetween`, `SpeedComputationKt.speedValueAtTime`, serta konstanta `50 ms` / max `250` intervals) terbaca utuh (lihat `09-media.md`).
  3. 10 file lainnya (`account/Tuh`, `EditActivity`, `ElementTag`, `ExportFormat`, `SceneKt` 1 metode, `VisualEffectKt$loadVisualEffectPresets$2$3`, `backup/.../QR`, `presetpreview/.../QR`, `monetization/.../h`, `widget/Br`) tidak menghalangi pemahaman jalur parse/evaluasi/render scene.

---

## 3. Item yang Telah Terjawab pada Gelombang Q3–Q10

Seluruh gap kecil yang sebelumnya terbuka dari Q1, Q2, dan Q5 kini telah terjawab lewat observasi langsung:
- Skema `<animator>` (`AnimatorSerializerKt.java`): `<animator type="<id>" .../>` dengan parameter refleksi (`Int`, `IntRange` `"a..b"`, `Float`, `ClosedFloatingPointRange` `"a..b"`, `Boolean`).
- Urutan komponen `QuaternionKt.toQuaternionOrNull`: tepat `x,y,z,w` (`10-color.md`).
- Tabel permutasi `SimplexNoiseKt` + quirk `p[i % 255]` (`10-color.md`).
- `EdgeDecorationType.GLOW` dan `SHADOW` dengan arah `INSIDE`/`CENTERED`: no-op di `p071k.AbstractC3854p.R2g` (`05-render-pipeline.md`).
- Nilai `acTime` (`F/kU0.java`): detik scene `timeMs / 1000.0f` (`05-render-pipeline.md`).
- `locallyApplied`: tidak punya pemanggil di pipeline render (`05-render-pipeline.md`).
- Peran `libnative-filters.so`, `libalight-nanovg.so`, dan `libalight-giflib.so` (`11-native.md`).

---

## 4. Sisa Open Unknowns & Caveat untuk Fase Implementasi (Fase 1–4)

1. **Verifikasi Dinamis / Runtime Android**:
   - Seluruh temuan Fase 0 murni dari **analisis statis** (APK, XML, shader, dekompilasi, ELF exports). Tidak ada pengujian runtime pada perangkat/emulator Android dalam sesi ini. Paritas piksel akan diverifikasi di Fase 3 terhadap frame referensi (mis. ekspor Alight Motion dari `prstdap-1182.xml` bila tersedia dari user).
2. **Jalur Khusus Berfrekuensi Rendah**:
   - `LayerParentingKt` docking pada parent yang memiliki efek `com.alightcreative.effects.bendwarp` (`getBendSolutionHorizontal/Vertical`) belum dievaluasi terhadap contoh XML nyata.
   - 6 skrip eksternal di `assets/scripts/` belum diinspeksi satu per satu (akan dibaca saat implementasi runtime skrip Fase 3 jika dibutuhkan efek terkait).
   - Skala satuan numerik `audio.gain` (linear vs dB pada audio mixer ExoPlayer/native) akan diverifikasi saat implementasi audio Fase 4.
3. **Batas Platform Web vs Android**:
   - Perbedaan minor metrik layout teks antara Android `StaticLayout` (Skia/Minikin) dan `Canvas2D`/`opentype.js` di browser (`08-text.md`).
   - Internal detail `libalight-nanovg.so` (anti-aliasing fringe / miter limit default) diasumsikan mengikuti NanoVG GLES2 standar (`11-native.md`).
   - Presisi FBO GPU (8-bit UNORM vs half-float) pada rantai banyak efek bertumpuk di perangkat seluler vs desktop WebGL2.
