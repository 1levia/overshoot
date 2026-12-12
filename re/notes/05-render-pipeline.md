# Q4 — Pipeline Render, Compositing, Blending, Repeat, & Precompose

Analisis statis atas `SceneRenderingKt.java`, `SceneElementRenderingKt.java`, `RepeatEasingKt.java`, `BlendingMode.java`, `NestedSceneElementTypeImpl.java`, `p071k/OT2.java`, `p071k/AbstractC3854p.java`, `F/Oc.java`, dan `F/kU0.java`.

**REA Evidence IDs**:
- `SceneElementRenderingKt.renderWithEffectsInternal`: `ev_1ad1bf231a2bc84561eaff21a23b2208bd8affbbe5a436afd2023a8d96d60b95` (`re/evidence/q4_renderWithEffectsInternal.json`)
- `RepeatEasingKt.repeatWithEasing`: `ev_a29a0c813283c0670cf34ae28caf0833552a6c6aabb0ec0740d0c4f3092fe6ce` (`re/evidence/q4_repeatWithEasing.json`)

---

## 1. Frame Loop, Backing Store, & Z-Sorting (`SceneRenderingKt`)

### Observasi
1. **Waktu Frame & Delta**:
   - Pada `renderWithGpu`: `timeMs = (int)((frame * 100000L) / scene.fphs)` dan `prevTimeMs = timeMs - (100000 / rootFphs)`.
2. **Backing Store (`OT2.V1()`)**:
   - Pipeline mengaktifkan backing store (salinan framebuffer komposisi sejauh ini agar bisa dibaca sebagai input tekstur) jika **salah satu** kondisi aktif di frame tersebut:
     - Ada layer aktif yang efeknya memiliki `hasOverdaw` dengan margin overdraw `> 1e-6`, ATAU
     - Ada layer aktif dengan `blendingMode.usesBackingStore == true` (seluruh 24 shader blend mode), ATAU
     - Ada efek yang memiliki parameter tekstur bertipe `srcType == COMPOSITION` (seperti `com.alightcreative.effects.lift` / Copy Background atau seluruh 24 `blend-*.xml`).
3. **Z-Sorting (`sortByZ`)**:
   - Untuk setiap elemen aktif, AM mengevaluasi `location.z` setelah parenting dan script, lalu melakukan **stable sort menaik berdasarkan `-z`**:
     - Nilai `z` paling besar (paling jauh dari kamera) dirender **lebih dulu (paling bawah)**.
     - Nilai `z` sama mempertahankan urutan XML asli (bawah ke atas).
   - **Pengecualian Mask/Exclude**: Jika elemen terakhir pada `scene.elements` memiliki `blending == MASK || EXCLUDE`, elemen tersebut tetap dipin di posisi paling akhir setelah sorting.
4. **Klarifikasi `acTime` & `TimeState` (`F/Oc.java` & `F/kU0.java`)**:
   - `acTime = timeMs / 1000.0f` (**detik scene**, bukan waktu fraksional `[0..1]`).
   - `acStartTime = el.startTime / 1000.0f`, `acEndTime = el.endTime / 1000.0f`.
   - `acIter = -1` kecuali jika efek mendefinisikan `iterParam != null`.
   - `acVtoRSpace = inverse(transMatrix)`.

---

## 2. Alur Render Per Layer (`SceneElementRenderingKt`)

### Observasi
Untuk setiap elemen non-hidden yang aktif pada `timeMs`, urutan eksekusi di `renderWithEffectsInternal` (`ev_1ad1bf23…`) adalah:

1. **First-frame reverse interpolation (`reverseInterpolateFirstFrame`)**:
   - Jika `|firstKf.t| <= dt`, mensintesis keyframe bantu di `firstKf.t - 2 * dt` agar efek berbasis velocity (`motionblur`, dll.) tetap punya turunan saat frame pertama.
2. **Script Evaluasi Awal**:
   - Menjalankan `ScriptGroup.BeforeRepeat` pada `prevFrameTime` dan `time`, serta `ScriptGroup.ShaderCoop` (mis. `gaussianblur`, `motionblur3/4`).
3. **Time Quantization (`com.alightcreative.effects.timequant`)**:
   - Jika aktif, membungkus `RenderEnvironment` dengan `RenderEnvironmentTimeQuant(env, stepsPerSecond)` (detail di `10-color.md`).
4. **Parenting + Camera Baking**:
   - Memanggil `CameraElementKt.applyCameraAndParenting` (jika hasil culling `hidden`, render dibatalkan).
5. **Outer `beginLayer`**:
   - Dibuka jika elemen memakai `blendingMode != NORMAL`, merupakan parent dari `clippingMask` group, ATAU memiliki shader efek sekaligus `opacity < 1.0` (karena `OT2.endLayer` melempar `IllegalStateException("Cannot combine UCanvas layer alpha with effect")` jika layer alpha `< 1` digabung langsung dengan efek).
   - Jika `blendingMode.blendEffect != null && opacity < 1.0`, dibuka **dua** `beginLayer` bersarang: layer luar `NORMAL` dengan `opacity`, layer dalam memakai `VisualEffectRef(blendingMode.blendEffect)` dengan opacity `1.0`.
6. **Inner `beginLayer` (Shader Effects & Edge Decorations)**:
   - Mengumpulkan shader efek + edge decorations (kecuali border `CENTERED` pada `Shape`, yang dirender sebagai outline vektor sesudah shader). Opacity inner direset ke `1.0`.
   - Pemetaan `EdgeDecoration` di `p071k.AbstractC3854p.R2g`:
     - `BORDER` (1 buah): `com.alightcreative.internal.border-inside` / `border-outside` / `border-center`.
     - `BORDER` (2 / 3 / 4+ buah): `com.alightcreative.internal.border-two` / `border-three` / `border` dengan parameter `maxsize`.
     - `SHADOW` dengan `direction == OUTSIDE`: `com.alightcreative.internal.shadow` (`sigma`, `alpha`, `color`, `sdx`, `sdy`). `SHADOW` dengan `INSIDE`/`CENTERED` dan `EdgeDecorationType.GLOW` / `NONE` dilewati (no-op di renderer).
7. **Ekspansi Repeat (`renderWithRepeat`)**:
   - Mengeksekusi secara rekursif semua 7 efek `com.alightcreative.effects.repeat*` yang aktif pada elemen.
8. **Leaf Render**:
   - Menerapkan ulang `applyLayerParenting` + `bakeCamera`, menjalankan `ScriptGroup.AfterRepeat`, lalu memanggil `el.type.render(el, canvas, env, selection, viewport)`.
9. **Post-Shader Outline (`renderOutline`)**:
   - Setelah inner `endLayer` selesai, memanggil `el.type.renderOutline(...)` (menggambar border `CENTERED` vektor NanoVG pada `Shape`).
10. **Clipping Mask Children**:
    - Elemen-elemen tepat sesudah parent yang memiliki `clippingMask == true` dirender ke dalam layer yang sama menggunakan `BlendingMode.CLIPPING_MASK` sebelum outer `endLayer` ditutup.

**Catatan `locallyApplied`**:
- Atribut XML `locallyApplied` pada `<effect>` tidak memiliki satu pun pemanggil di jalur render (`SceneElementRenderingKt` / `OT2`). Secara observasi statis, atribut ini murni metadata editor.

---

## 3. Blending Modes (5 Native GL + 24 Shader Blend)

### Observasi
Dari `BlendingMode.java` dan `p071k/OT2.java` (baris 1402–1446):

| Kategori | Mode | Implementasi GLES2 / Shader | Catatan |
| :--- | :--- | :--- | :--- |
| **Native GL** (premultiplied) | `normal` | `glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA)` | Default compositing; semua FBO memakai premultiplied alpha |
| **Native GL** | `screen` | `glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_COLOR)` | Premultiplied screen |
| **Native GL** | `clipping-mask` | `glBlendFunc(GL_DST_ALPHA, GL_ONE_MINUS_SRC_ALPHA)` | Source-atop terhadap alpha parent |
| **Native GL** | `mask` | `targetHasAlpha=true`: `glBlendFunc(GL_ZERO, GL_SRC_ALPHA)`<br>`false`: shader `p071k.kc9` (blend dengan background) | Mengalikan dst dengan alpha mask |
| **Native GL** | `exclude` | `targetHasAlpha=true`: `glBlendFunc(GL_ZERO, GL_ONE_MINUS_SRC_ALPHA)`<br>`false`: shader `p071k.l` (blend dengan background) | Menghapus dst pada area mask |
| **24 Shader Blend** (`usesBackingStore=true`) | `multiply`, `diff`, `exclusion`, `lighten`, `darken`, `lighter-color`, `darker-color`, `color-burn`, `linear-burn`, `color-dodge`, `linear-dodge`, `overlay`, `soft-light`, `hard-light`, `soft-overlay`, `vivid-light`, `linear-light`, `pin-light`, `hue`, `saturation`, `color`, `luminance`, `subtract`, `divide` | Dispatch lewat `VisualEffectRef(blendingMode.blendEffect)` → `assets/effects/blend-*.xml` (mis. `multiply` → `com.alightcreative.blend.colormultiply`) | Membaca komposisi latar via tekstur `COMPOSITION` (backing store) |

---

## 4. Ketujuh Efek Repeat Native (`RepeatEasingKt` & `SceneElementRenderingKt`)

### Observasi
1. **Inti Easing (`RepeatEasingKt.repeatWithEasing`, `ev_a29a0c81…`)**:
   - Mengiterasi salinan `i = 0 .. count-1`, mendukung parameter `start`, `end`, `phase`, `shape`, `seed`, `randomOrder`, `invert`, `easeIn`, `easeOut`, `overlap`:
     - `randomOrder == true`: mengacak indeks dengan `java.util.Random((long)(15234322 + 35432882176L * seed))`.
     - `shape`: `0 = RAMP`, `1 = SQUARE`, `2 = SMOOTH` (Gaussian $e^{-(2\pi(u - 0.5))^2 / 2}$), `3 = TRIANGLE`.
     - `easeIn` / `easeOut`: dipetakan ke `CubicBezierEasing(max(in/2, 0), max(-in/2, 0), 1 - max(0, out/2), 1 - max(0, -out/2))`.
   - `computeRepeatBlend(blend, baseColor, blendColor)`:
     - `blend <= 0` → `[base, base]`
     - `0 < blend <= 1` → `[base, mix(base, blendColor, blend)]`
     - `blend > 1` → `[mix(base, blendColor, blend - 1), blendColor]`
2. **Formula `com.alightcreative.effects.repeat.scatter` (Dipakai di Sampel `prstdap-1182.xml`)**:
   - Untuk setiap salinan ke-`i` dengan hasil `interpProgress` dari `repeatWithEasing`:
     ```text
     dx = simplexNoise(evolution, 0.31 + 24791.93781 * scatterSeed, 231571.93341 * i) * radius
     dy = simplexNoise(evolution, 0.25 + 30452.37729 * scatterSeed, 733243.74533 * i) * radius
     translate += vec2(dx, dy) + offset * interpProgress
     scale     *= mix(1.0, scaleParam, interpProgress)
     rotation  += angleParam * interpProgress
     opacity   *= mix(1.0, alphaParam, interpProgress)
     fillColor  = (colorAltCopies && i % 2 == 1) ? originalColor : blendedColor
     ```
   - Fungsi `simplexNoise` di sini adalah `SimplexNoiseKt.simplexNoise(x, y, z)` 3D dengan quirk permutasi `i % 255` (lihat `10-color.md`).
3. **Enam Efek Repeat Lainnya**:
   - `repeat`: duplikasi linear sederhana dengan langkah `time`, `offset`, `scale`, `angle`, `alpha`.
   - `repeat.line`: sebar salinan di sepanjang garis dengan `repeatWithEasing`.
   - `repeat.grid`: kisi `count × count` dengan parameter `stagger` pada baris ganjil.
   - `repeat.radial`: distribusi melingkar (`radius`, `startAngle`, `sweep`, orientasi radial).
   - `repeat.path`: menempatkan salinan sepanjang path layer shape saudara sebelumnya dengan opsi `tangent`.
   - `repeat.echokf`: salinan gema dengan time-lag per copy.

---

## 5. Precompose / Nested Scene (`NestedSceneElementTypeImpl`)

### Observasi
1. Waktu nested scene dihitung terlebih dahulu via `NestedSceneElementKt.retimeNestedScene` (detail lengkap di `09-media.md`).
2. **Mode Resolusi Precompose**:
   - `FIXED` (`fixedResolution`): mengalokasikan FBO sebesar `(nested.width, nested.height)` (di-clamp ke `maxTexSize`).
   - `DYNAMIC` (`dynamicResolution`): memotong `viewport` parent dengan `[-w/2, -h/2, w/2, h/2]` menggunakan `transform.getMatrixReverseRotation()`, lalu hanya merender piksel yang terlihat (`viewRect * scale`, dibatasi oleh ukuran viewport dan `maxTexSize`).
3. **Blit & FillType**:
   - Hasil FBO nested scene di-blit ke parent menggunakan `el.fillType`: `INTRINSIC` (langsung), `COLOR` (tint shader `F.bU`), atau `GRADIENT` (tint gradient `F.ADA` / `qK6` / `z7U`).

---

## 6. Unknown / Batasan
- `SceneElementRenderingKt.renderGeneralElementSelectionAndEditMode` gagal didekompilasi JADX (`Types fix failed`); metode ini murni untuk menggambar gizmo seleksi editor dan tidak terlibat pada render output frame.
- Verifikasi runtime pada GPU perangkat Android (khususnya presisi half-float vs 8-bit UNORM FBO pada rantai multi-efek panjang) belum dilakukan secara dinamis.
