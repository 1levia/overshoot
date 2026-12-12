# Q8 — Media (Image/Video), `TextureCropMode`, Retiming Nested Scene, `speedMap`, & Audio

Analisis statis atas `MediaFillKt.java`, `TextureCropModeKt.java`, `F/xM.java`, `F/TQ.java`, `NestedSceneElementKt.java`, `TimeMappingKt.java`, `SpeedComputationKt.java`, `TimeMapping.java`, `AudioElementKt.java`, dan `SceneElementType.java`.

**REA Evidence ID**:
- `NestedSceneElementKt.retimeNestedScene`: `ev_4b791d19db2f3b33eca656109bccfb38455962229c1f4ff24c1f6314aa0bbb2f` (`re/evidence/q8_retimeNestedScene.json`)

---

## 1. Model Media Image & Video (`MediaFillKt` & `SceneElementType`)

### Observasi
1. Di internal Alight Motion hanya ada 7 `SceneElementType` (`Shape`, `Drawing`, `Scene`, `Text`, `Audio`, `Camera`, `NullObject`). Layer gambar (`<image>`) maupun video (`<video>`) di XML direpresentasikan sebagai `Shape` (`.rect`) atau `Text` dengan `fillType = MEDIA` serta `fillImage` / `fillVideo` URI (didukung oleh `SceneElementTypeKt.getSupportsMediaFill`).
2. `MediaFillKt.renderMediaFill(el, canvas, env, path, layerBounds)`:
   - Membuka stencil clip pada `path` (`canvas.BIh(path)`), mem-blit tekstur image atau tekstur video aktif untuk `el.engineState.trackId` (dengan fallback ke video thumbnail frame 0 bila track video tidak tersedia), menerapkan `transform.getMatrix()`, `transform.opacity`, dan `el.mediaFillMode`, lalu menutup stencil clip (`canvas.R2g()`).

---

## 2. Geometri & UV `TextureCropMode` (`F/xM.java` & `F/TQ.java`)

### Observasi
Misalkan target quad adalah `[x0, y0, x1, y1]` (lebar $W = x_1 - x_0$, tinggi $H = y_1 - y_0$, rasio aspek target $A_b = W / H$) dan rasio aspek tekstur sumber adalah $A_t = \text{texWidth} / \text{texHeight}$:

| Mode | Fungsi `F/TQ` | Geometri Vertex | Koordinat UV `(u0, v0) .. (u1, v1)` |
| :--- | :--- | :--- | :--- |
| **`STRETCH`** | `TQ.H8` | Penuh `[x0, y0, x1, y1]` | Penuh `[0, 0] .. [1, 1]` |
| **`FILL`** (center crop / cover) | `TQ.S` | Penuh `[x0, y0, x1, y1]` | Jika $A_t \ge A_b$: $h_u = 0.5 \cdot A_b / A_t,\; h_v = 0.5$<br>Jika $A_t < A_b$: $h_u = 0.5,\; h_v = 0.5 \cdot A_t / A_b$<br>UV = `[0.5 - hu, 0.5 - hv] .. [0.5 + hu, 0.5 + hv]` |
| **`FIT`** (letterbox / contain) | `TQ.j` | Quad diperkecil & dipusatkan pada `(cx, cy)`:<br>Jika $A_t > A_b$: `(W, H * Ab / At)`<br>Jika $A_t \le A_b$: `(W * At / Ab, H)` | Penuh `[0, 0] .. [1, 1]` |

---

## 3. Retiming Nested Scene / Precompose (`NestedSceneElementKt.retimeNestedScene`)

### Observasi (`ev_4b791d19…`)
Menentukan nomor frame di dalam `nestedScene` berdasarkan waktu komposisi host `cts` (`i2`) dan `hostFphs` (`i3`):

1. **Super-sampling internal `fphs`**:
   - AM menduplikasi metadata `nestedScene` dengan framerate internal yang diperhalus hingga maks `192000` (1920 fps):
     `fphs = min(hostFphs * durationFactor * speedFactor * 16, 192000)`.
2. **Mode `ReTimingMethod.OFF`**:
   - Langsung memakai waktu linier + `inTime`:
     `t = min(round((cts - startTime) * nestedSceneSpeedFactor + inTime), nestedDuration - 1)`.
3. **Lima Mode Retiming Lainnya (`STRETCH`, `FREEZE`, `BLANK`, `LOOP`, `LOOP_STRETCH`)**:
   - Menggunakan marka opsional `reTimingInMark` ($m_{\text{in}}$) dan `reTimingOutMark` ($m_{\text{out}}$) dalam fraksi `[0..nestedMaxFrac]`, sehingga bagian intro `[0, localStart]` dan outro `[localEnd, elementDuration]` diputar pada kecepatan `nestedSceneSpeedFactor`, sementara segmen tengah `[localStart, localEnd]` (berdurasi `localMidDuration = max(localEnd - localStart, 0.5)`) di-retime sesuai mode:
     - **`STRETCH`**: memetakan linier `localMidDuration` ke rentang `[m_in, m_out]`.
     - **`FREEZE`**: maju linier sesuai `nestedSceneSpeedFactor`, lalu di-clamp (freeze) pada `m_out`.
     - **`BLANK`**: jika `localTime / nestedTotalTime > 1.0`, mengembalikan `visible = false` (`d3 = -1.0`).
     - **`LOOP`**: memutar segmen tengah berulang secara modulo (`((localTime - localStart) * speed) % nestedMidDuration`).
     - **`LOOP_STRETCH`**: membulatkan jumlah putaran `n = max(round((localMidDuration / (nestedMidDuration + 1)) * speed), 1)`, lalu membagi rata durasi per loop `loopDur = localMidDuration / n`.
   - Jika jumlah frame `elementDuration` sama persis dengan `nestedScene.totalTime` (`matchesOriginalDuration == true`), retiming di-bypass langsung ke `localTime / nestedTotalTime`.
   - **Quirk observasi (baris 140–143)**: ketika `elementDuration - startMargin - endMargin < 0`, AM menetapkan **kedua** margin menjadi `elementDuration * (startMargin / (startMargin + endMargin))` (terlihat seperti copy-paste bug untuk `endMargin`).

---

## 4. Speed Ramp (`speedMap` — `TimeMappingKt` & `SpeedComputationKt`)

### Observasi
1. Keyframe speed disimpan dalam domain **source time**, hanya mengizinkan `LinearEasing` atau `CubicBezierEasing` (selain itu melempar `IllegalStateException`), dengan batas minimum speed **`0.001f`**.
2. **Integrasi Durasi Item (`itemDurationBetween`)**:
   - Untuk dua keyframe berurutan dengan jarak source time $\Delta s$ dan kecepatan $v_0, v_1$:
     $$\Delta t_{\text{item}} = \frac{2 \cdot \Delta s}{v_0 + v_1}$$
   - Untuk `LinearEasing`, kecepatan di sembarang source time $s$ dihitung secara analitik dengan rumus akselerasi konstan (kuadratik):
     $$a = \frac{(v_1 - v_0) \cdot (v_0 + v_1)}{2 \cdot \Delta s}, \quad v(s) = v_0 + a \cdot \frac{\sqrt{v_0^2 - 2 a (s_0 - s)} - v_0}{a}$$
3. **Sub-sampling `CubicBezierEasing` (`TimeMappingKt`)**:
   - Konstanta sampling: `EASYING_SAMPLING_INTERVAL_MILLIS = 50` ms, `EASYING_SAMPLING_MAX_INTERVALS = 250`, menghasilkan fungsi kecepatan piecewise-linear (`jI.Db(..., LINEAR)`) dan keyframe item yang dipetakan ulang ke `[0..1]`.

---

## 5. Audio (`AudioElementKt` & `SceneElementType.Audio`)

### Observasi
1. `<audio>` mempunyai `startTime`, `endTime`, `inTime`, `outTime`, `loop`, `src` (URI media), dan `gain` (`Keyable<Float>`, di-animasikan mengikuti evaluasi keyframe standar).
2. `AudioElementTypeImpl.isRenderable == false`: elemen audio tidak masuk pipeline GPU canvas; ia diproses oleh jalur mixing audio terpisah (pada Web Motion akan dipetakan ke **Web Audio API** `AudioBufferSourceNode` + `GainNode` ter-sinkronisasi dengan jam playback).

---

## 6. Unknown / Batasan
- Badan coroutine `TimeMappingKt$interpolatedKeyframes$1.invokeSuspend` gagal didekompilasi oleh JADX (`JadxOverflowException`), namun konstanta sampling (`50 ms`, max `250`), pemanggil `toTimeMapping-Uq-o2Ic`, dan rumus `SpeedComputationKt.speedValueAtTime` terbaca utuh. Bila diperlukan untuk proyek dengan `speedMap` kurva bezier kompleks, implementasi sub-sampling adaptif `min(50ms, span/250)` sudah ditentukan secara jelas dari kontrak tipe & konstanta kelas.
- Detail pemetaan nilai numerik `gain` (apakah linear `0..1+` atau desibel `dB` pada audio mixer native/ExoPlayer) perlu diverifikasi saat integrasi Web Audio di Fase 4.
