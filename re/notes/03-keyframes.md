# Q2 — Keyframes, Easing, Timing & Akumulasi Frekuensi (`HZ`/`RPM`)

## Sumber Bukti & Batasan

- **REA Evidence IDs**:
  - `ev_04214f36e8b040279f46de496503691b7402efb2768190390e0f6da917105725` — `EasingUtilsKt.easingFromSerializedString`
  - `ev_bdfb4708dc34f716c0a899eb6b9be376cde8b0a008c571511bf06d5bd972210f` — `KeyableKt.valueAtTime` (overload 0)
- **Kelas dekompilasi yang diperiksa** (`re/decompiled/base/sources/com/alightcreative/app/motion/`):
  - `scene/KeyableKt`, `scene/KeyableSerializerKt`, `scene/SceneElementKt`, `scene/timemapping/TimeMappingKt`
  - `scene/userparam/UserParameterKt`, `scene/visualeffect/VisualEffectKt`
  - `easing/EasingUtilsKt`, `LinearEasing`, `CubicBezierEasing`, `ElasticEasing`, `ElasticStepEasing`, `BounceEasing`, `CyclicEasing`, `RandomEasing`, `StepEasing`, `ReversedEasing`
  - `scene/SimplexNoiseKt`, `Gb/F` (`smoothstep`)
- **Limitasi**: Analisis statis pada bytecode DEX; verifikasi numerik terhadap render perangkat nyata (Android) belum dijalankan.

---

## 1. Waktu Keyframe (`t`) & Pengaturan Waktu Layer (Observasi)

1. **Normalisasi waktu layer** (`SceneElementKt.fractionalTime`):
   $$t_{\text{frac}} = \frac{t_{\text{scene\_ms}} - \text{startTime}}{\text{endTime} - \text{startTime}}$$
   - Rentang aktif layer adalah `[0.0, 1.0]` relatif terhadap `[startTime, endTime]`.
   - `inTime` dan `speed`/`speedMap` **tidak** mengubah `fractionalTime` untuk keyframe transform/efek layer biasa; `speed`/`speedMap` memengaruhi pemetaan waktu konten media dan nested scene (`TimeMappingKt`, `withAbsoluteTimingAndSpeedInScene`).
2. **Keyframe di luar `[0, 1]` (`t < 0` atau `t > 1`)**:
   - **Dipertahankan utuh saat parsing** (`KeyableSerializerKt.unserializeKeyable` tidak melakukan clamp pada `t`; hanya menormalisasi `-0.0f` / NaN via `bA.K.Hf9`).
   - Sampel `prstdap-1182.xml` memuat 314/629 keyframe di luar `[0, 1]`, yang dipakai untuk memotong kurva gerak/easing tepat di tepi trim layer.
3. **Keyframe tidak terurut (`unsorted <kf>`)**:
   - `KeyableKt.valueAtTime` **tidak** mengasumsikan daftar `<kf>` terurut menaik.
   - Evaluasi memindai seluruh list untuk menemukan:
     - `before = closestBeforeTime(t)`: keyframe dengan `kf.time <= t` dan `t - kf.time` minimum.
     - `after  = closestAfterTime(t)`: keyframe dengan `kf.time >= t` dan `|t - kf.time|` minimum.
   - *(Inferensi untuk Web Motion)*: Menyortir stabil saat parsing atau memakai pencarian yang sama menghasilkan nilai identik selama tie-breaking saat `kf.time` duplikat konsisten (disarankan menyamai scan `closestBeforeTime`/`closestAfterTime` persis).
4. **Clamping batas & Kepemilikan Easing Segmen (KRITIS)**:
   - Jika `before == null` → kembalikan `after.value` (clamp kiri).
   - Jika `after == null` → kembalikan `before.value` (clamp kanan).
   - Jika `before === after` atau `after.time == before.time` → kembalikan `before.value`.
   - Jika di antara dua keyframe:
     $$u = \frac{t - \text{before.time}}{\text{after.time} - \text{before.time}}, \qquad \alpha = \text{after.easing.interpolate}(u)$$
     $$\text{result} = \text{interp}(\text{before.value}, \text{after.value}, \alpha)$$
   - **Atribut `e` pada keyframe AKHIR (`after`) menentukan kurva segmen `[before, after]`**, bukan pada `before`!
5. **Satu frame sebelumnya (`KeyableKt.valueAtTimeOneFrameEarlier`)**:
   - Dipakai untuk menghitung `acVelocity`, `acAngularVelocity`, `acScaleVelocity`, serta `paramsAtPrevFrameTime` pada script efek.
   - Bila `previousFrameTime < 0`: mengekstrapolasi mundur via `interp(valueAtTime(t), valueAtTime(nextFrameTime), -1.0)`.

---

## 2. Format `<kf>`, `<animator>`, dan `Smoothing.Auto` (Observasi)

### Atribut `<kf>` (`KeyableSerializerKt`)
- `t`: float (default `0.0`), waktu ternormalisasi.
- `v`: nilai bertipe sesuai properti (`float`, `double`, `vec2`, `vec3`, `vec4`, `quat`, `color`).
- `e`: string easing (default `LinearEasing`).
- `s`: smoothing spasial (`none` \| `auto`, default `Smoothing.None`).

### Post-processing `<animator>` (`KeyableKt.valueAtTime(keyable, env)`)
- Setiap properti keyable dapat memiliki list `animators` dari child `<animator>`.
- Setelah nilai dasar dari interpolasi keyframe didapat, seluruh animator dijalankan berurutan:
  ```text
  val = evaluateKeyframes(keyable, env.time)
  for animator of keyable.animators:
    val = animator.animate(val, env)
  return val
  ```

### Motion Path Smoothing (`Smoothing.Auto`, `KeyableKt.smoothedVector2DAtTime`)
- Berlaku khusus untuk `Keyable<Vector2D>` (mis. `<location>` XY saat motion path aktif):
  1. Keyframe diurutkan berdasarkan `time` naik.
  2. Dibangun kurva `Path` kontinu: titik dengan `smoothing == Auto` diubah menjadi kurva kuadratik (`quadTo` lewat titik tengah antar-keyframe bertetangga), sedangkan `smoothing == None` menjadi segmen garis lurus (`lineTo`).
  3. Panjang busur kumulatif (`PathMeasure.getLength()`) dipetakan ke `KeyableFloat` (`timeToLengthMap`) dengan titik waktu tengah `(t_i + t_{i+1}) / 2` pada segmen `Auto`.
  4. Pada saat evaluasi `env.time`, jarak sepanjang busur `dist = valueAtTime(timeToLengthMap, env.time)` disampel via `PathMeasure.getPosTan(dist)` → menghasilkan posisi `(x, y)` halus, lalu dilewatkan ke `animators`.

---

## 3. Grammar String Easing & Semua 9+ Implementasi (Observasi)

Diparsing oleh `EasingUtilsKt.easingFromSerializedString(str, isPackage)`.

### Prefiks Modifier
- `local <inner>`: prefiks `local ` dibuang secara rekursif lalu `<inner>` diparsing.
- `reverse <inner>` (`ReversedEasing`):
  $$\text{interpolate}(t) = 1.0 - \text{inner.interpolate}(1.0 - t)$$
  *(Sampel `prstdap-1182.xml` memiliki 1 instance `reverse elastic ...`.)*

### Tabel Formula Easing Eksak

1. **`linear`** (`LinearEasing`):
   - `interpolate(t) = t`

2. **`cubicBezier p1x p1y p2x p2y`** (`CubicBezierEasing`):
   - Mendukung overshoot (`p1y < 0`, `p1y > 1`, `p2y < 0`, `p2y > 1` — 50 instance di sampel).
   - Shortcut linear: jika `p1x == p1y && p2x == p2y`, return `t`.
   - Polinomial Bezier 1D (dengan $P_0=0, P_3=1$):
     $$A(a_1, a_2) = 1 - 3a_2 + 3a_1, \quad B(a_1, a_2) = 3a_2 - 6a_1, \quad C(a_1) = 3a_1$$
     $$\text{calcBezier}(s, a_1, a_2) = ((A s + B) s + C) s, \quad \text{slope}(s) = 3 A s^2 + 2 B s + C$$
   - Inversi $s = \text{getTForX}(t)$ via Newton-Raphson:
     - **Clamp internal X**: `x1 = min(p1x, 0.95)`, `x2 = max(p2x, 0.05)`.
     - `mult = (t < 0.05 || t > 0.95) ? 3 : 1`; `maxIter = mult * 8` (8 atau 24 iterasi, inklusif `i = 0..maxIter`).
     - Mulai `s = t`, `prevSlope = 1000`. Berhenti jika `slope == 0` atau (`i > 2 && |slope - prevSlope| < 0.01 / mult`).
     - Update: `s -= (calcBezier(s, x1, x2) - t) / slope`.
   - Output:
     - Jika $t \ge 0$: `calcBezier(getTForX(t), p1y, p2y)`.
     - Jika $t < 0$: ekstrapolasi linier secant di $[0, 0.01]$: `t * (calcBezier(getTForX(0.01), p1y, p2y) - calcBezier(getTForX(0), p1y, p2y)) / 0.01`.

3. **`elastic stepLength attack decay magnitude`** (`ElasticEasing`, default `0.25 1.0 0.5 1.0`):
   - **Catatan penting**: `interpolate(t)` langsung memanggil `interpolateWithoutAttack(t)`; parameter `attack` hanya dipakai untuk posisi handle UI editor, **tidak** memengaruhi kurva output.
   - Konstanta $\pi$ di bytecode menggunakan `3.14159f`.
   - `L = max(stepLength, 0.01)`
   - `basicElasticEase(t) = cos(3.14159 * t / L) * |pow(1 - max(t, 0.005), decay^2 * 15 + 1)|`
   - Jika `t >= stepLength`: `1 - basicElasticEase(t) * magnitude`
   - Jika `t < stepLength`:
     ```text
     a = ((1 - cos(3.14159 * t / L)) / 2) * (1 - basicElasticEase(stepLength) * magnitude)
     b = 1 - basicElasticEase(t) * magnitude
     return mix(a, b, pow(t / L, 3))
     ```

4. **`elasticStep stepLength magnitude`** (`ElasticStepEasing`, default `0.2 0.5`):
   - Jika `t < stepLength`: return `0`.
   - Bentuk sub-easing `e = ElasticEasing(0.5 - 0.45*m, 1.0, 1.0 - 0.5*m, (1 - m)*0.5 + 0.5)`.
   - Return `(t - (t % L)) + L * (e.interpolate((t % L) / L) - 1)`.

5. **`bounce firstStepLength bounciness`** (`BounceEasing`, default `0.3 0.8`):
   - Jika `firstStepLength == 0`: return `1`.
   - Iterasi parabola per pantulan:
     ```text
     w = firstStepLength; x = t + w/2; pos = 0; amp = 1
     loop:
       next = pos + w
       if x <= next:
         if (pos + w/3 > 1 + firstStepLength/2) || (w < 0.1 && next > 1 + firstStepLength/2):
           return 1
         u = |((x - pos) / w - 0.5) * 2|
         return (u^2) * amp + (1 - amp)
       w *= bounciness; amp *= bounciness
       if amp < 0.005: return 1
       pos = next
     ```

6. **`cyclic stepLength sharpness skew decay reserved`** (`CyclicEasing`, default `0.2857143 0 0.5 0 0`):
   - `L = max(stepLength, 0.001)`, `pct(t) = (t % L) / L`.
   - `skewInterp(t)`: remapping piecewise-linear `pct(t)` terhadap titik puncak `skew` ke `0.5`:
     - `pct < skew` → `f3 = 0.5 * pct / skew`; `pct > skew` → `f3 = 0.5 + ((pct - skew) / (1 - skew)) / 2`; else `0.5`.
     - `t' = (t - pct * stepLength) + stepLength * f3`.
   - `cosVal = 1 - (cos((t' / L) * 3.14159 * 2) + 1) / 2`
   - `sawVal = 1 - |pct(t') - 0.5| * 2`
   - `val = mix(cosVal, sawVal, sharpness)`
   - Clamp ujung siklus: `base = t - (t % L)`. Jika `base + stepLength/4 > 1` → `val = 0`; else jika `base + stepLength/2 < 1 && base + 3*stepLength/4 > 1 && pct(t) > skew` → `val = 1`.
   - Akhir: `val * (1 - t * decay) + (t * decay)`.

7. **`random frequency magnitude seed [attenuation=0.5 warp=0.5 tilt=0.0]`** (`RandomEasing`):
   - Menggunakan 2 oktaf 2D Simplex Noise (`SimplexNoiseKt.simplexNoise`):
     - `amp = 1 - |1 - magnitude|`, `env = 1 - |2*t - 1|^3`
     - `noise = env * simplex2D(freq * 30 * t, seed * 10) * amp + env * simplex2D(freq * 60 * t, seed * 10 + 23453.234534) * amp * 0.5`
   - Atenuasi: `a = |attenuation - 0.5| * 2`; `att = (attenuation > 0.5) ? mix(1, 1-t, a) : (attenuation < 0.5) ? mix(1, t, a) : 1`.
   - Warp waktu: `w = |warp - 0.5| * 2`; jika `warp < 0.5` → `tw = pow(t, w*5 + 1)`; jika `warp > 0.5` → `tw = 1 - pow(1-t, w*5 + 1)`; else `tw = t`.
   - Output: `mix(tw, 1 - tw, tilt) + noise * att * att`.

8. **`step stepLength smoothing`** (`StepEasing`, default `0.25 0.0`):
   - Menggunakan `Gb.F.cC(edge0, edge1, x)` yaitu standard GLSL `smoothstep`: `u = clamp((x - edge0)/(edge1 - edge0), 0, 1); return u*u*(3 - 2*u)`.
   - Output: `(t - (t % L)) + smoothstep(L - smoothing * L, L, t % L) * L`.

---

## 4. KRITIS: Akumulasi Waktu Parameter `HZ` dan `RPM` (Observasi)

Saat efek dievaluasi (`VisualEffectKt.paramsAtTime(ref, fractionalTime, durationSeconds)` → `UserParameterKt.atTimeAccum` / `valueAtTimeAccum`):

- Parameter numerik dengan `SliderType.HZ` (mis. `oscillate3.freq`, `swing2.freq`, `shake2.freq`) atau `SliderType.RPM` **tidak** dikirim sebagai nilai frekuensi sesaat, melainkan **diintegrasikan terhadap waktu elapsed layer** (fase kumulatif agar perubahan frekuensi keyframed tetap kontinu tanpa lompatan fase!):
  - Misalkan `elapsed = durationSeconds * fractionalTime`.
  - **Jika `SliderType.HZ`**:
    - Non-keyed: `val = v0 * elapsed` (dalam siklus/putaran).
    - Keyed: integrasi diskrit pada **120 Hz** (`sampleRate = 120`):
      ```text
      totalSteps = round(durationSeconds * 120)
      curSteps   = round(elapsed * 120)
      acc = 0
      for i in 0..curSteps:
        acc += valueAtTime(param, i / totalSteps) / 120.0
      return acc
      ```
  - **Jika `SliderType.RPM`**:
    - Non-keyed: `val = v0 * elapsed * 6.0` (derajat, karena $1\text{ RPM} = 360^\circ / 60\text{s} = 6^\circ/\text{s}$).
    - Keyed: integrasi diskrit 120 Hz dengan pembagi `20.0` ($= 120 / 6$):
      ```text
      acc += valueAtTime(param, i / totalSteps) / 20.0
      ```
- **Implikasi besar bagi Web Motion**: Tanpa integrasi `HZ`/`RPM` 120 Hz ini, semua efek periodik (`oscillate3`, `swing2`, `shake2`, dll.) akan membeku atau melompat fase ketika `freq` di-keyframe!

---

## Unknown / Gap

- `TimeMappingKt$1.invokeSuspend` gagal didekompilasi sebagian (`JadxOverflowException` — lihat `re/notes/12-unknowns.md`); perilaku detail integrasi kurva `speedMap` non-konstan pada media/nested scene akan diverifikasi pada Q8/Q4.
- Tabel permutasi persis di `SimplexNoiseKt` perlu dicek saat mengimplementasikan `AM.simplexNoise` dan `RandomEasing` agar seed menghasilkan noise identik bit-for-bit.
