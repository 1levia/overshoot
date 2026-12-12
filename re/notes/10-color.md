# Q9 — Warna, Premultiplied Alpha, Frame Quantization, `SimplexNoiseKt`, & `QuaternionKt`

Analisis statis atas `SolidColor.java`, `ColorKt.java`, `Gb/DU.java`, `TimeKt.java`, `RenderEnvironmentTimeQuant.java`, `SimplexNoiseKt.java`, `QuaternionKt.java`, dan `p071k/OT2.java`.

**REA Evidence IDs**:
- `TimeKt.timeFromFrameNumber`: `ev_1bfcbd44dfa077fedaa5a16a6665ed915fedc8f808a49ab134cc929eeebeae17` (`re/evidence/q9_timeFromFrameNumber.json`)
- `ColorKt.atop`: `ev_e0510b1038c3a3bef3e139aaaa481a369212595c017adf9590b48022d77ce6db` (`re/evidence/q9_colorAtop.json`)

---

## 1. Representasi Warna & Parsing `#AARRGGBB` (`SolidColor`, `ColorKt`, `Gb/DU`)

### Observasi
1. **Format Internal (`SolidColor`)**:
   - Menyimpan 4 float **straight (non-premultiplied) sRGB** dalam rentang `[0..1]`: `(r, g, b, a)`.
   - Tidak ada konversi gamma / linear-light color management (seluruh interpolasi warna, gradient, dan blending berjalan langsung pada ruang sRGB 8-bit/float).
2. **Konversi ARGB 32-bit (`Gb/DU.java` & `ColorKt.java`)**:
   - Parsing int `#AARRGGBB` → `SolidColor`: `r = ((argb >> 16) & 0xFF) / 255f`, `g = ((argb >> 8) & 0xFF) / 255f`, `b = (argb & 0xFF) / 255f`, `a = ((argb >>> 24) & 0xFF) / 255f`.
   - Serialisasi `SolidColor` → int ARGB (`ColorKt.toInt`): menggunakan **truncation** `(int)(c * 255.0f)` (bukan `Math.round`).
   - Format string: `"#" + Integer.toHexString(argb).padStart(8, '0')` (huruf kecil untuk `toString()`).
3. **Luma & Komposisi Warna (`ColorKt.java`, `ev_e0510b10…`)**:
   - Luma Rec.709 (`getY`): $Y = 0.2126 R + 0.7152 G + 0.0722 B$.
   - `premultiply(c)`: `(c.r * c.a, c.g * c.a, c.b * c.a, c.a)`.
   - `atop(src, dst)`: `premultiply(src) + dst * (1.0f - src.a)` (dipakai misalnya untuk camera fog terhadap warna latar scene).

---

## 2. Konvensi Alpha pada Pipeline GPU (`p071k/OT2.java`)

### Observasi
- **Semua FBO layer dan kompositing GPU menggunakan Premultiplied Alpha**.
- Bukti langsung dari `p071k/OT2.java` (baris 1405–1446):
  - Default `NORMAL` memulihkan `glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA)` (`1, 771`).
  - `SCREEN` memakai `glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_COLOR)` (`1, 769`).
  - `CLIPPING_MASK` memakai `glBlendFunc(GL_DST_ALPHA, GL_ONE_MINUS_SRC_ALPHA)` (`772, 771`).
  - `MASK` memakai `glBlendFunc(GL_ZERO, GL_SRC_ALPHA)` (`0, 770`); `EXCLUDE` memakai `glBlendFunc(GL_ZERO, GL_ONE_MINUS_SRC_ALPHA)` (`0, 771`).
- Shader efek `assets/effects/*.xml` menerima input tekstur premultiplied (`texture2D(u_Texture, uv)`) dan mayoritas efek warna melakukan un-premultiply (`rgb / max(a, eps)`) sebelum mengubah warna, lalu re-premultiply sebelum output.

---

## 3. Frame Quantization (`TimeKt`) & `com.alightcreative.effects.timequant`

### Observasi (`ev_1bfcbd44…`)
Framerate scene disimpan sebagai integer `fphs` (**frames per hundred seconds**, mis. 60 fps = `6000`, 29.97 fps = `2997`, 30 fps = `3000`):

| Fungsi (`TimeKt`) | Formula Eksak (Integer 64-bit → `int`) | Catatan |
| :--- | :--- | :--- |
| `frameNumberFromTime(ms, fphs)` | `(int)((ms * fphs) / 100000L)` | Truncation menuju nol |
| `frameNumberFromStartTime(ms, fphs)` | `ms >= 0 ? (ms*fphs + 50000)/100000 : (ms*fphs - 50000)/100000` | Round-half-away-from-zero |
| `timeFromFrameNumber(frame, fphs)` | `(int)((frame * 100000L + 50000L) / max(1, fphs))` | Half-up rounding ke ms terdekat |
| `frameStartTimeFromFrameNumber(frame, fphs)` | `(int)((frame * 100000L) / max(1, fphs))` | Awal interval frame (juga dipakai di `SceneRenderingKt`) |
| `frameEndTimeFromFrameNumber(frame, fphs)` | `(int)(((frame + 1) * 100000L) / max(1, fphs) - 1)` | Akhir inklusif interval frame |
| `roundToFrame(ms, fphs)` | `timeFromFrameNumber(frameNumberFromTime(ms, fphs), fphs)` | Snap ms ke pusat frame |

**Efek `com.alightcreative.effects.timequant` (`RenderEnvironmentTimeQuant.java`)**:
- Mengkuantisasi waktu untuk efek Posterize Time dengan `stepDuration = 1.0f / stepsPerSecond`:
  ```text
  t_sec   = env.time * env.durationInSeconds
  t_quant = (t_sec + 0.5 * stepDuration - (t_sec % stepDuration)) / env.durationInSeconds
  ```
  (Berlaku sama untuk `getTime()`, `getPreviousFrameTime()`, dan `getCurrentFrame()`).

---

## 4. `SimplexNoiseKt` — Quirk Kritis Tabel Permutasi `% 255`

### Observasi (`SimplexNoiseKt.java`)
Digunakan oleh `RandomEasing`, `AM.simplexNoise(...)` di V8, dan `com.alightcreative.effects.repeat.scatter`:

1. Mengimplementasikan 2D, 3D, dan 4D Simplex Noise (Gustavson / Perlin):
   - Skala output: 2D `× 70.0`, 3D `× 32.0`, 4D `× 27.0`.
   - Konstanta skew standar: $F_2 = (\sqrt{3}-1)/2$, $G_2 = (3-\sqrt{3})/6$, $F_3 = 1/3$, $G_3 = 1/6$, $F_4 = (\sqrt{5}-1)/4$, $G_4 = (5-\sqrt{5})/20$.
   - Menggunakan tabel permutasi 256-elemen klasik Ken Perlin (`[151, 160, 137, 91, 90, 15, ..., 61, 156, 180]`) dan array gradien `grad3` (12 vektor) & `grad4` (32 vektor).
2. **Quirk Observasi Kritis (baris 93–95)**:
   ```text
   for (i = 0; i < 512; i++) {
     perm[i]      = p[i % 255];   // BUKAN i & 255 (mod 256)!
     permMod12[i] = perm[i] % 12;
   }
   ```
   - Karena memakai `i % 255`, elemen terakhir `p[255]` (`180`) tidak pernah masuk `perm`, dan paruh kedua tabel (`255..511`) bergeser 1 indeks dibanding implementasi Gustavson standar.
   - **Wajib direplikasi persis di `@web-motion/am-core`** agar posisi acak `repeat.scatter` dan `RandomEasing` identik dengan Alight Motion!

---

## 5. `QuaternionKt` — Urutan Parsing, Slerp, & Matriks

### Observasi (`QuaternionKt.java`)
1. **Urutan string XML (`toQuaternionOrNull`)**: tepat 4 double dipisahkan koma **`x,y,z,w`** (ditolak jika jumlah koma ≠ 3).
2. **Slerp (`slerp(a, b, t)`)**:
   - Membalik tanda `b` jika `dot(a, b) < 0` (shortest-arc interpolation).
   - Fallback ke linear interpolation (`Gb.F.wgr`) jika `dot > 1.0f - 1.1920929E-7f`.
3. **Konversi Matriks (`toMat3`, `toMat4`)**:
   - Mengembalikan array float **column-major** OpenGL standar (`[1-2(yy+zz), 2(xy+wz), 2(xz-wy), 0, ...]`), dipakai langsung oleh uniform `mat3`/`mat4` pada efek 3D.

---

## 6. Implikasi untuk Web Motion

### Inferensi
- Konteks WebGL2 pada `packages/am-render` harus dikonfigurasi dengan `premultipliedAlpha: true`, dan seluruh upload tekstur (image, video, OffscreenCanvas 2D) harus menggunakan `UNPACK_PREMULTIPLY_ALPHA_WEBGL = true` (kecuali tekstur yang sudah premultiplied dari FBO) agar seluruh shader efek & blend mode cocok 1:1.
- Semua perhitungan waktu frame memakai `BigInt` atau integer 64-bit aman (atau `Math.trunc` pada produk `<= 2^53`) mengikuti `TimeKt` persis.

---

## 7. Unknown / Batasan
- Perbedaan kecil pada `gl.texImage2D` premultiplication untuk sumber gambar/video yang dikodekan dalam profil warna Display-P3 atau HDR di browser (non-sRGB) belum diuji; Web Motion akan menargetkan ruang sRGB standar terlebih dahulu sesuai perilaku AM Android.
