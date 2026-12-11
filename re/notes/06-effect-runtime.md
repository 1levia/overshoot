# Q5 — Effect Runtime (GLSL Shaders, Multipass `OT2`, & JS/Javet Scripts)

## Sumber Bukti & Batasan

- **REA Evidence IDs**:
  - `ev_2c262b9f5f0ac5f170b7dafa2257d5f61f0cbe09f3843ed0aeedb5b0aa19b25d` — `F.gy.H8` (fragment shader preamble & fallback)
  - `ev_b9ea0c522d2c6463d2cf742cbbb32ad3f23fd2a4cf046b21d880f661281e305b` — `F.gy.sP` (vertex shader preamble)
  - `ev_cdb5412dc4914fb15e8662c9350b228de9bb16946a827a07aca38a7efe99edd6` — `ScriptExecutorKt.registerAlightMotionScriptMethods`
- **Kelas dekompilasi yang diperiksa**:
  - `F.gy` (shader codegen & preamble), `F.kU0` (uniform binding & pass render)
  - `p071k.OT2` (layer FBO lifecycle `beginLayer`/`endLayer`, multipass `Ub`, blending, edge decoration dispatch), `p071k.AbstractC3854p` (`R2g` edge-decoration → internal effect mapping)
  - `com.alightcreative.app.motion.scene.scripting.ScriptExecutorKt`, `SimplexNoiseKt`
  - `com.alightcreative.app.motion.scene.visualeffect.VisualEffectParserKt`, `VisualEffectKt`
  - `com.alightcreative.app.motion.scene.userparam.DataType`
- **Aset katalog (`re/generated/effects-catalog.json`, `effect-builtins.json`)**: 315 `<effect>` XML (286 fragment shader, 21 vertex shader), 26 engine shaders (`assets/shaders/`).
- **Limitasi**: Analisis statis pada DEX + aset XML. Perilaku driver OpenGL ES / kompilasi shader di GPU perangkat nyata belum diuji secara runtime.

---

## 1. Arsitektur Efek di Alight Motion (Observasi)

Setiap `<effect>` dalam `assets/effects/*.xml` dapat menggabungkan satu atau lebih mekanisme eksekusi:
1. **GLSL Shader Effect** (`<shader type="fragment|vertex">`): dieksekusi di GPU oleh `p071k.OT2` → `F.kU0` → `F.gy`, mendukung `<shader-group>` (dipilih per frame oleh script via `el.shaderGroups`), `<pass>` multipass, dan `<effect iterCount|iterParam>` iterasi berulang.
2. **JS Script Effect** (`<script>`): dieksekusi di V8 (via `libjavet-v8-android.v.4.1.4.so` / `ScriptExecutorKt`) untuk memodifikasi transform/alpha/fillColor/text/shaderGroups layer sebelum atau bersama shader (`autoTransform` seperti `oscillate3`, `swing2`, `shake2`, `randomdisplace`, atau hybrid shader+script seperti `gaussianblur`, `motionblur3`, `motionblur4`).
3. **External / Native Effects**:
   - External script IDs (`ACScriptType.External`): `growparts`, `shakeparts`, `movealongpath`, `movealongpath2`, `movealongpath3`, `morphpath`.
   - Native non-shader/non-script effects: keluarga `com.alightcreative.effects.repeat.*` (mis. `repeat.scatter`), `drawing.progress`, `drawing.strokecolor`, `drawing.stroketaper`, `texttransform`.

---

## 2. GLSL ES 1.00 Shader Preamble & Built-in Uniforms (Observasi)

Target bahasa shader adalah **GLSL ES 1.00** (`#version 100` — penting untuk WebGL2: perlu translator tipis ke `#version 300 es` atau menjalankan konteks WebGL2 dengan shader `#version 100` kompatibel).

### Vertex Shader Preamble (`F.gy.sP`)
- Atribut internal: `attribute vec4 ac_internal_position;`, `attribute vec2 ac_internal_texcoord;`.
- Varying: `varying vec2 acScreenNorm;`, `varying vec2 acLayerNorm;`.
- Uniform dasar: `uniform mat4 acTransform;`, `uniform mat4 acScreenToLayer;`, plus seluruh parameter efek non-texture sebagai `uniform`.
- Helper standar `vertShaderInit()`:
  ```glsl
  void vertShaderInit() {
    gl_Position = ac_internal_position;
    acScreenNorm = (vec4(ac_internal_texcoord, 0.0, 1.0) * acTransform).xy;
    acLayerNorm  = (vec4(acScreenNorm, 0.0, 1.0) * acScreenToLayer).xy;
  }
  ```

### Fragment Shader Preamble (`F.gy.H8`)
- Precision header: `precision <lowp|mediump|highp> float;` (default di parser XML: `high`; fallback di `F.gy.H8`: `mediump`).
- Varying: `varying vec2 acScreenNorm;`, `varying vec2 acLayerNorm;`.
- Struct & helper sampling:
  ```glsl
  struct AC_ImageInfo { sampler2D texture; vec2 size; };
  vec4 texture2DCv(sampler2D tex, vec2 pos) {
    return texture2D(tex, (vec4(pos.xy, 0.0, 1.0) * acVtoRSpace).xy);
  }
  vec2 getTexSize(vec2 size) {
    return (vec4(size.xy, 0.0, 1.0) * acVtoRSpace).xy;
  }
  ```
- **Compatibility Fallback (`F.gy.H8`)**: bila kompilasi shader gagal pada percobaan pertama, engine menyisipkan helper overload `max/min/abs/clamp(int, ...)` serta `saturate(float|vec2|vec3|vec4)` lalu mengompilasi ulang.

### Daftar Lengkap 22 Built-in Uniform `ac*` (`F.gy.H8` & `F.kU0.render`)

| Uniform | Tipe | Semantik & Konvensi Koordinat (`F.kU0.render`) |
| :--- | :--- | :--- |
| `acProjectSize` | `vec2` | Ukuran logis proyek `(width, height)`. |
| `acScreenSize` | `vec2` | Ukuran layar/scene aktif. |
| `acPreviewSize` | `vec2` | Ukuran viewport preview/output (FBO). |
| `acLayerSize` | `vec2` | Ukuran bounding box layer `(bounds.width, bounds.height)`. |
| `acLayerSizeNorm` | `vec2` | Ukuran layer ternormalisasi terhadap layar. |
| `acLayerScale` | `vec2` | Skala transform layer `(sx, sy)`. |
| `acLayerCenter` | `vec2` | Posisi pusat layer dalam koordinat proyek. |
| `acLayerCenterNorm` | `vec2` | `(loc.x / screen.x, (screen.y - loc.y) / screen.y)` — **Y dibalik ke ruang GL bottom-up!** |
| `acLayerPivot` | `vec2` | Offset pivot layer. |
| `acVelocity` | `vec2` | `invertY(loc - prevLoc)` — vektor kecepatan antar-frame dengan Y dibalik. |
| `acAngularVelocity` | `float` | Selisih rotasi antar-frame. |
| `acScaleVelocity` | `float` | Perubahan skala antar-frame. |
| `acTime` | `float` | Waktu fraksional atau waktu efek (perlu verifikasi sumber `gctx.sP()` pada Q4). |
| `acStartTime`, `acEndTime` | `float` | Batas waktu start/end layer. |
| `acPass` | `int` | Indeks pass dalam efek (`0 .. passes.size - 1`). |
| `acIter` | `int` | Indeks iterasi luar (`0 .. iterCount - 1`), disuntikkan oleh `OT2.oa`. |
| `acLayerTransform` | `mat3` | Matriks transformasi 2D layer. |
| `acScreenToLayer` | `mat4` | Matriks pemetaan UV layar → UV lokal layer (**di-transpose via `gy.EPL` karena shader memakai perkalian row-vector `vec4(...) * mat4`!**). |
| `acLayerToScreen` | `mat4` | Inversnya (UV lokal layer → UV layar, juga **transposed**). |
| `acVtoRSpace` | `mat4` | Pemetaan ruang virtual/backing-store ke ruang tekstur aktual (dipakai oleh `texture2DCv` & `getTexSize`). |
| `acShowGuides` | `bool` | Flag tampilkan panduan editor (biasanya `false` saat ekspor/playback). |

### Pemetaan Parameter Efek → Uniform (`DataType` & `F.kU0.render`)

| `DataType` | Uniform GLSL | Binding |
| :--- | :--- | :--- |
| `FLOAT` | `float` | `glUniform1f` (setelah akumulasi `HZ`/`RPM` jika berlaku) |
| `INT` | `int` | `glUniform1i` |
| `BOOLEAN` | `bool` | `glUniform1i(0\|1)` |
| `SOLID_COLOR` | `vec4` | `glUniform4f(r, g, b, a)` |
| `VEC2` / `VEC3` / `VEC4` | `vec2` / `vec3` / `vec4` | `glUniform{2,3,4}f` |
| `QUAT` | `mat4` | Dikonversi lewat `QuaternionKt.toMat4` |
| `TEXTURE` | `AC_ImageInfo` | `<name>.texture` (sampler unit `0..7`) + `<name>.size` (`vec2(w, h)`). `srcType` ∈ `{content, buffer, comp, image}`. |

---

## 3. Pipeline Multipass, Buffer, Blending & Edge Decorations (`p071k.OT2`) (Observasi)

`p071k.OT2` mengimplementasikan antarmuka canvas OpenGL `p071k.wj` dengan tumpukan state layer (`OT2.Db`):

### A. `beginLayer` (`OT2.sP`)
1. Simpan state `OT2.Db` saat ini ke stack, lalu isi `pendingLayerEffects`, `layerBounds`, `layerTransform`, `layerPrevTransform`, `blendingMode`, `layerAlpha`, `edgeDecorations`, `overdrawScale`.
2. Alokasikan FBO offscreen `G4u` berukuran `A()`:
   - Jika backing store `this.bd` aktif (margin overdraw `f2`): ukuran `f60418Ye` (`min(viewW + 2*marginX, maxTexSize)` × `min(viewH + 2*marginY, maxTexSize)`).
   - Jika tidak: ukuran viewport `nUi` (`viewW × viewH`).
3. Bind FBO, clear warna `(0, 0, 0, 0)` dan stencil `0`, aktifkan blending.

### B. `endLayer` (`OT2.oa`) — Ekspansi Efek, Iterasi, & Edge Decorations
1. **Ekspansi daftar efek (`listPlus`)**:
   ```text
   expanded = []
   for ref of pendingLayerEffects:
     effect = visualEffectById(ref.id)
     if effect == null: continue
     iterCount = (effect.iterParam != null)
                   ? toIntOrRound(ref.parameters[effect.iterParam]) ?? effect.iterCount
                   : effect.iterCount
     groups = sortBy(effect.shaderGroups.values, g => g.id)
                .filter(g => g.id not in ref.disabledRenderGroups)
     for iter in 0 .. iterCount - 1:
       for g of groups:
         expanded.push(ref.copy(renderGroup = g.id, params = ref.params + { acIter: iter }))
   expanded.pushAll(convertEdgeDecorationsToEffects(edgeDecorations))   // AbstractC3854p.R2g
   ```
   - **Edge Decorations → Internal Effects (`AbstractC3854p.R2g`)**:
     - Border tunggal: `com.alightcreative.internal.border-inside`, `border-outside`, atau `border-center` (params `b0size`, `b0color`).
     - Multi-border (2, 3, >3): `com.alightcreative.internal.border-two`, `border-three`, atau `border` (+ `maxsize`).
     - Shadow arah `OUTSIDE`: `com.alightcreative.internal.shadow` (params `sigma`, `alpha`, `color`, `sdx`, `sdy`).
     - *(Catatan)*: Glow dan inner shadow tidak dipetakan di `R2g` (dilewati di loop); penanganan keduanya perlu diverifikasi di Q4.
2. **Pop FBO** ke target induk dan nonaktifkan stencil.
3. **Jika `expanded` kosong** (tanpa shader effect / edge decoration):
   - Langsung composite `layerTexture` ke target induk dengan `blendingMode`:
     - `SCREEN`: `glBlendEquation(GL_FUNC_ADD)`, `glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_COLOR)` (`1, 769`) — premultiplied screen.
     - `CLIPPING_MASK`: `glBlendFunc(GL_DST_ALPHA, GL_ONE_MINUS_SRC_ALPHA)` (`772, 771`).
     - `MASK`: jika `targetHasAlpha` → `glBlendFunc(GL_ZERO, GL_SRC_ALPHA)` (`0, 770`); selain itu shader `F.kc9` dengan warna latar scene.
     - `EXCLUDE`: jika `targetHasAlpha` → `glBlendFunc(GL_ZERO, GL_ONE_MINUS_SRC_ALPHA)` (`0, 771`); selain itu shader `F.l` dengan warna latar scene.
     - Default (`NORMAL` dll.): blit `Ai.cC` dengan premultiplied alpha `glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA)` (`1, 771`).
     - *(Inferensi)*: 24 mode blending Photoshop lainnya (`multiply`, `overlay`, `color-dodge`, dll.) hadir sebagai definisi efek `assets/effects/blend-*.xml` yang memakai tekstur `srcType="comp"` dan dimasukkan ke `pendingLayerEffects` sebelum `beginLayer` (akan diverifikasi di Q4).
4. **Jika `expanded` tidak kosong**:
   - Invarian: `layerAlpha` harus `1.0f` (`if (fT < 1.0f) throw IllegalStateException("Cannot combine UCanvas layer alpha with effect")`).
   - Loop `idx = 0 .. expanded.size - 1`, panggil `currentTex = Ub(idx, ref.id, ref, currentTex, ..., expanded.size, transMatrix)`.

### C. Eksekutor Multipass per Efek (`OT2.Ub`)
```text
function applyEffect(idx, effectId, ref, inputTex, ..., totalEffects, matrix):
  effect = visualEffectById(effectId)
  if effect == null: blit inputTex; return inputTex

  // 1. Alokasi buffer lokal (srcType == BUFFER) dengan downsample
  buffers = {}
  for texParam of effect.textureParams where srcType == BUFFER:
    buf = allocFBO(downsample(A(), texParam.downsample), "layerEffectBuffer")
    clear(buf, (0, 0, 0, 0))
    buffers[texParam.name] = buf

  // 2. Snapshot komposisi latar jika efek butuh srcType == COMPOSITION
  compBuf = null
  if effect.needsCompositionTexture() and backingStore != null:
    compBuf = allocFBO(A(), "conpBuf")
    clear(compBuf, (0, 0, 0, 0)); blit(backingStore -> compBuf)

  isFinalEffect = (idx >= totalEffects - 1)
  if not isFinalEffect:
    outTex = allocFBO(A(), "layerEffectTarget")
    bind(outTex); clear(outTex, (0, 0, 0, 0))

  // 3. Jalankan setiap EffectRenderPass berurutan (acPass = passIdx)
  for passIdx, pass of effect.passes:
    targetBuf = (pass.target != "-") ? buffers[pass.target] : null
    srcBuf    = (pass.src    != "-") ? buffers[pass.src]    : inputTex
    readableBuffers = buffers minus pass.target    // cegah feedback loop read+write FBO sama

    if isFinalEffect:
      if targetBuf == null: glEnable(GL_BLEND); glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA)
      else:                 glDisable(GL_BLEND)
    else:
      glDisable(GL_BLEND)

    if targetBuf != null: bind(targetBuf)
    if pass.innerEffect == "none":
      renderShader(effect, ref.renderGroup, srcBuf, passIdx, ref.parameters, readableBuffers, compBuf, ...)
    else:
      applyEffect(0, pass.innerEffect, ref, srcBuf, ..., totalEffects=0, matrix)   // rekursif
    if targetBuf != null: popFBO()

  // 4. Cleanup
  if not isFinalEffect:
    popFBO()
    release(inputTex)
  release(compBuf); releaseAll(buffers)
  return isFinalEffect ? inputTex : outTex
```

---

## 4. JS / Javet Script Runtime (`ScriptExecutorKt`) (Observasi)

Runtime JavaScript native pada Android menggunakan **Javet (V8)** (`libjavet-v8-android.v.4.1.4.so`), dengan satu V8 runtime di-cache per ID efek di `scriptEnvCache`.

### Objek Global `AM` (`registerAlightMotionScriptMethods`)
Lima fungsi teregistrasi melalui `@V8Function`:
1. `AM.simplexNoise(x [, y [, z [, w]]])` — mendukung 1 hingga 4 argumen, memanggil `SimplexNoiseKt.simplexNoise` (implementasi Ken Perlin / Stefan Gustavson).
2. `AM.triangle(x)` — gelombang segitiga periode 1 pada rentang `[-1, 1]`:
   $$\text{triangle}(x) = \left|\left((x + 0.75) \bmod 1\right) - 0.5\right| \cdot 4 - 1$$
3. `AM.hsvToRgb(hsv)` — konversi warna HSV → RGB.
4. `AM.rgbToHsv(rgb)` — konversi warna RGB → HSV.
5. `AM.log(str)` — logging diagnostik.

### Kontrak Pemanggilan `animate(env, el, params, prevParams)`
Setiap evaluasi frame memanggil fungsi JS `animate(env, el, paramsAtTime, paramsAtPrevFrameTime)` dan membaca balik perubahan pada objek `el`:

- **`env` (read-only)**:
  - `time` (fractional `t`), `prevFrameTime`
  - `duration` (detik), `startTime` (detik), `endTime` (detik), `inTime` (detik), `absTime` (detik)
  - `frame`, `fps`
  - `velocity: { x, y }`, `angularVelocity`, `scaleVelocity`
  - `editMode` (`"eyedropper"` \| `"eyedropper-drag"` \| `"none"` \| `"other"`), `selected` (bool)
  - `renderMode` (`"play"` \| `"pause"` \| `"export"` \| `"thumb"` \| `"sceneThumb"` \| `""`)
- **`el` (dibaca & ditulis balik ke state layer)**:
  - `transform`: `{ location: { x, y, z }, scale: { x, y }, angle }`
  - `alpha` (`float`)
  - `fillColor` (warna)
  - `text` (string — dipakai efek teks seperti `counter.xml` dan `timecode.xml`)
  - `shaderGroups` (array ID integer grup shader aktif — mengubah `disabledRenderGroups` pada `VisualEffectRef`, misalnya `gaussianblur` menonaktifkan shader pass ketika `strength == 0` atau memilih pass optimal!)
- **`params` & `prevParams`**: map nilai parameter efek yang sudah dievaluasi pada `time` dan `prevFrameTime` (termasuk akumulasi `HZ`/`RPM` 120 Hz!).

*(Inferensi untuk Web Motion)*: Karena kita sudah berjalan di browser (JS engine V8/SpiderMonkey/JavaScriptCore), script `<script>` dari efek AM dapat dijalankan langsung dalam sandbox JS tipis dengan menyuntikkan objek `AM` dan membangun `env`/`el`/`params`/`prevParams` — tanpa perlu WASM/V8 terpisah!

---

## Unknown / Gap

- Semantik detail 6 external script built-in (`growparts`, `shakeparts`, `movealongpath{,2,3}`, `morphpath`) serta efek native `repeat.scatter` (terpakai di sampel `prstdap-1182.xml`!) perlu diinspeksi pada Tahap C lanjutan (Q4/Q6).
- Nilai pasti `acTime` (`gctx.sP()` di `F.kU0.render`) dan cara `locallyApplied="true"` memengaruhi urutan transform vs efek perlu dikonfirmasi di Q3/Q4.
- Penanganan `blend-*.xml` vs `BlendingMode` saat `beginLayer` akan diverifikasi pada Q4 (`SceneElementRenderingKt`).
