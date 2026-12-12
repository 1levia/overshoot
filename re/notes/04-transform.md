# Q3 — Transform 2D/2.5D, Parenting Chain, & Proyeksi Kamera

Analisis statis atas `Transform.java`, `TransformKt.java`, `LayerParentingKt.java`, `CameraElementKt.java`, `CameraProperties.java`, dan `GeometryKt.java`.

**REA Evidence IDs**:
- `CameraElementKt.bakeCameraInternal`: `ev_2a753082290faf8333fdf6756d2e680104b6c0625b0ff3ac65eee5db06b3a826` (`re/evidence/q3_bakeCamera.json`)
- `LayerParentingKt.applyLayerParenting`: `ev_1f170ad6234393f9dc6bf4d983da9eebb8281a40f4167cfafa0f075445ec301f` (`re/evidence/q3_applyLayerParenting.json`)

---

## 1. Sistem Koordinat & Matriks Affine 2D

### Observasi
1. **Koordinat Scene**: Origin `(0, 0)` di pojok kiri-atas scene; sumbu `+X` ke kanan, `+Y` ke bawah (Y-down screen space); rotasi positif dalam **derajat searah jarum jam (CW)** di layar; sumbu `+Z` menjauh ke dalam layar (nilai Z lebih besar = lebih jauh dari kamera).
2. **Urutan Perkalian Matriks (`Transform.getMatrix()` & `TransformKt.transform`)**:
   - Android `Matrix.pre*` mengalikan di sisi kanan (`M := M * Op`), sehingga saat memetakan titik lokal `p` menjadi `M * p`, operasi yang diterapkan **dari paling lokal ke global** adalah:
     1. `S(size, size)` (skala seragam `size`, default `1.0`)
     2. `R(orientation)` (rotasi `orientation` dalam derajat, default `0.0`)
     3. `T(-pivot.x, -pivot.y)` (geser pivot ke origin)
     4. `Skew(skewX, skewY)`
     5. `S(scale.x, scale.y)`
     6. `R(rotation)` (rotasi dalam derajat)
     7. `T(+pivot.x, +pivot.y)`
     8. `T(location.x, location.y)`
   - Bentuk aljabarnya:
     $$M = T(\text{loc}_{xy}) \cdot T(\text{pivot}) \cdot R(\text{rot}) \cdot S(s_x, s_y) \cdot \text{Skew} \cdot T(-\text{pivot}) \cdot R(\text{orient}) \cdot S(\text{size}, \text{size})$$
3. **Quirk Observasi pada `skew` & `parentTransform`**:
   - Pada `Transform.getMatrix()`: `preSkew(skew.x, skew.y)` dipanggil, lalu memanggil `GeometryKt.times(matrix, parentTransform)` namun **nilai kembaliannya dibuang** (karena `GeometryKt.times(Matrix, Matrix)` mengalokasikan `Matrix` baru dan memanggil `postConcat`).
   - Pada `Transform.getMatrixReverseRotation()` dan `Transform.getOptiMatrix(scaleX, scaleY, offX, offY)` (digunakan oleh `NestedSceneElementTypeImpl` untuk precompose): urutan skew ditukar menjadi `preSkew(skew.y, skew.x)`, dan `getOptiMatrix` mengembalikan hasil perkalian dengan `parentTransform`.

---

## 2. Layer Parenting Chain (`LayerParentingKt`)

### Observasi
1. **Kondisi bypass**: Parenting dilewati sepenuhnya jika `el.parent == 0` atau jika layer anak memiliki efek aktif (tidak hidden) `com.alightcreative.effect.movealongpath3`.
2. **Rekursi & Deteksi Siklus**: `applyParentingInternal` memelihara himpunan `seenIds` untuk mencegah infinite loop jika ada parent cyclic.
3. **Evaluasi Waktu Parent**:
   - Sebelum membaca transform parent, AM terlebih dahulu mengeksekusi script efek pada parent dan mengevaluasi parent pada waktu fraksional parent yang bersesuaian dengan waktu scene anak:
     `parentT = fractionalTime(parent, sceneTimeFromLocalTime(child, t))`.
4. **Formula Parenting Standar**:
   - Misal transform parent hasil evaluasi (sudah termasuk parent-nya secara rekursif) adalah $(P_{\text{loc}}, P_{\text{pivot}}, P_{\text{scale}}, P_{\text{rot}})$ dan transform anak adalah $(C_{\text{loc}}, C_{\text{pivot}}, C_{\text{scale}}, C_{\text{rot}})$:
     ```text
     localOffset = ((C.loc.xy + C.pivot) - P.pivot) * P.scale
     newLoc.xy   = P.loc.xy + rot2D(localOffset, P.rot) - C.pivot + P.pivot
     newLoc.z    = P.loc.z + C.loc.z
     newScale    = (C.type == Camera)
                     ? C.scale
                     : mix(vec2(1, 1), P.scale, scaleWeight) * C.scale
     newRot      = P.rot * rotateWeight + C.rot
     ```
   - `rot2D(v, deg)` adalah rotasi 2D searah jarum jam pada ruang Y-down:
     `x' = x*cos(rad) - y*sin(rad)`, `y' = x*sin(rad) + y*cos(rad)`.
5. **Efek `com.alightcreative.effects.parenthelper`**:
   - Memodifikasi bobot parenting:
     - `scaleMode`: `0` → `scaleWeight = 1.0`, `1` → `0.0` (nonaktif), `2` → parameter `scaleWeight`.
     - `rotateMode`: `0` → `rotateWeight = 1.0`, `1` → `0.0` (nonaktif), `2` → parameter `rotateWeight`.
     - `autoRotate` + `radiusAdjust`: penyesuaian sudut otomatis dan jari-jari orbit terhadap parent.
6. **Docking pada Parent dengan `com.alightcreative.effects.bendwarp`**:
   - Jika parent memiliki efek aktif `com.alightcreative.effects.bendwarp`, `LayerParentingKt` memanggil jalur khusus (`getDockedUVAngle`, `getBendPosRot`, `getBendSolutionHorizontal/Vertical`) untuk melengkungkan posisi & rotasi anak mengikuti deformasi bend parent.

---

## 3. Proyeksi Kamera 2.5D (`CameraElementKt` & `CameraProperties`)

### Observasi
Alight Motion **tidak** menggunakan vertex shader proyeksi 3D sejati untuk `<camera>`. Alih-alih, kamera di-**bake ke dalam transform 2D per layer** plus penambahan efek sintetis untuk fog, depth-of-field, dan motion blur (`bakeCameraInternal`, `ev_2a753082…`):

1. **Default `CameraProperties`**:
   - `type = Perspective` (alternatif: `Orthographic`)
   - `fov = 60°`
   - `focusBlurEnabled = false`, `focusDistance = 500`, `focusDepthOfField = 100`, `focusBlurStrength = 0.5`
   - `fogEnabled = false`, `fogColor = WHITE`, `fogNearZ = 0`, `fogFarZ = 500`
2. **Camera Zoom & Default Camera**:
   - `calcCameraZoom(scene, fov) = (max(scene.width, scene.height) / tan((fov / 2) * pi / 180)) / 2` (dengan `pi = 3.1415927f`).
   - Kamera default (`makeDefaultCamera`): `loc = (width / 2, height / 2, -calcCameraZoom(scene, 60))`, `rot = 0`, `scale = (1, 1)`.
3. **Pemilihan Kamera Aktif (`getActiveCameraAtTime`)**:
   - Memilih elemen `Camera` non-hidden **terakhir** (paling atas di timeline) yang rentang `[startTime, endTime]`-nya mencakup `timeMs`. Jika tidak ada yang aktif pada `timeMs`, fallback ke kamera non-hidden pertama di scene; jika scene tidak punya kamera, gunakan default camera.
4. **Baking Transform Layer terhadap Kamera**:
   - Hitung kedalaman relatif: `dz = layer.loc.z - cam.loc.z`.
   - **Near-plane culling**: jika `dz <= 0`, layer disembunyikan (`hidden = true`).
   - Faktor skala perspektif:
     - `Perspective`: `cameraScale = calcCameraZoom(scene, cam.fov) / dz`
     - `Orthographic`: `cameraScale = 1.0`
   - Dengan `sceneCenter = (scene.width / 2, scene.height / 2)` dan `camOffset = cam.loc.xy - sceneCenter`:
     ```text
     newLoc.xy = rot2D((layer.loc.xy + layer.pivot - sceneCenter) - camOffset, -cam.rot)
                 * cameraScale + sceneCenter - layer.pivot
     newScale  = layer.scale * cameraScale
     newRot    = layer.rot - cam.rot
     ```
5. **Camera Fog**:
   - Jika `fogEnabled == true`:
     `fogAlpha = fogColor.a * clamp((dz - fogNearZ) / (fogFarZ - fogNearZ), 0, 1)`.
   - Bila `fogAlpha > 0`, AM menambahkan efek sintetis `com.alightcreative.solidcolor` di akhir daftar efek layer dengan `color = SolidColor(fogColor.rgb, 1.0)`, `alpha = fogAlpha`, `blendMode = 0`.
   - Warna latar scene sendiri di-blend memakai `ColorKt.atop(fogColor, scene.background)`.
6. **Camera Focus Blur (Depth of Field)**:
   - Jika `focusBlurEnabled == true`:
     `blur = (max(|focusDistance - dz| - dof, 0) * strength) / (dz + dof / 2)`.
   - Bila `blur > 0`, AM menambahkan efek sintetis `com.alightcreative.effects.gaussianblur` dengan `strength = blur`.
7. **Camera Motion Blur**:
   - Jika kamera aktif mempunyai efek non-hidden `com.alightcreative.effects.motionblur4` dan layer target belum memiliki `motionblur4`, efek `motionblur4` milik kamera disalin ke layer tersebut.

---

## 4. Implikasi untuk Web Motion

### Inferensi
- Karena proyeksi kamera AM adalah 2.5D per-layer baking, `packages/am-core` dapat mengevaluasi parenting + camera baking secara deterministik di CPU (TypeScript murni) sebelum menyerahkan matriks 2D + daftar efek final (termasuk synthetic fog/blur/motionblur) ke `packages/am-render`.
- Urutan evaluasi wajib mematuhi pipeline AM: **Script `BeforeRepeat` → Parenting (termasuk script parent) → Camera baking → Repeat expansion → Render**.

---

## 5. Unknown / Batasan
- Detail geometris penuh jalur khusus `parent + com.alightcreative.effects.bendwarp` (`getBendSolutionHorizontal/Vertical`) belum diuji terhadap proyek sampel nyata (sampel `prstdap-1182.xml` tidak menggunakan `bendwarp` pada parent).
- Transform 3D berbasis quaternion (`quat` / `orient` pada `Transform` atau efek `360`/`3d`) diproses di shader efek 3D menggunakan matriks dari `QuaternionKt.toMat4` (didokumentasikan di `10-color.md`), bukan oleh matriks 2D `Transform.getMatrix()`.
