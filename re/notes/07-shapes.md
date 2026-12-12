# Q6 — Shapes, Live Shapes, CubicBSpline, Stroke, & Drawing

Analisis statis atas `ShapeElementTypeImpl.java`, `LiveShapeScriptKt.java`, `LiveShapeParserKt.java`, `CubicBSplineKt.java`, `StrokeKt.java`, dan `DrawingElementTypeImpl.java`.

**REA Evidence ID**:
- `StrokeKt.drawStroke`: `ev_731c2c2b7fc2d3ac68fe45b15694d91f693a4785c2e2740d74bc2ada09bc99f3` (`re/evidence/q6_drawStroke.json`)

---

## 1. Live Shapes (`assets/shapes/*.xml` & `LiveShapeScriptKt`)

### Observasi
1. Terdapat **20 definisi live shape** di `assets/shapes/*.xml` (mis. `.rect`, `.circle`, `.star`, `.poly`, `.arrow`, dll.).
2. Setiap live shape menjalankan skrip JavaScript di V8 (Javet, dengan global `AM` terdaftar):
   - `getPath(params)`: mengembalikan array titik `[x, y]`, objek knot `{ p: [x, y], in?: [x, y], out?: [x, y] }`, atau marker penutupan `{ closed: bool }` → dikonversi menjadi `CompoundCubicBSpline` dan disimpan di `outlineCache` (LRU kapasitas 128).
   - `getHandles(params)`: mengembalikan handle kontrol untuk UI editor (tidak dibutuhkan saat playback).
3. Parameter shape dievaluasi melalui `UserParameterKt.atTimeAccum`, sehingga tipe akumulasi seperti `HZ`/`RPM` juga bekerja pada properti shape.

---

## 2. Representasi Path `CubicBSpline` & Konvensi Control Handle

### Observasi
Ini adalah temuan kritis dari `CubicBSplineKt.java` (baris 167–170, 272–326, 400–404):

1. **Perbedaan Koordinat Relatif vs Absolut**:
   - Pada **`KeyableCBKnot`** (sebelum evaluasi / di dalam data animasi): `curveIn` dan `curveOut` disimpan **RELATIF** terhadap titik utama `p` (`keyable(knot)` menyimpan `curveIn - p` dan `curveOut - p`).
   - Saat evaluasi **`valueAtTime(KeyableCBKnot, t)`**:
     ```text
     p_t   = valueAtTime(knot.p, t)
     in_t  = optionalValueAtTime(knot.curveIn, t) + p_t   // jika bukan NONE
     out_t = optionalValueAtTime(knot.curveOut, t) + p_t  // jika bukan NONE
     ```
   - Pada **`CBKnot`** (hasil evaluasi) dan **`toPath(CompoundCubicBSpline)`**: `curveIn` dan `curveOut` adalah **koordinat ABSOLUT**.
2. **Pemetaan Segmen ke Cubic Bezier (`toPath`)**:
   - Antara knot `k0` dan `k1`:
     - Keduanya `NONE` → `lineTo(k1.p)`.
     - Keduanya `Vector2D` → `cubicTo(k0.curveOut, k1.curveIn, k1.p)`.
     - `k0.curveOut == NONE`, `k1.curveIn` ada → `cubicTo(k0.p, k1.curveIn, k1.p)`.
     - `k0.curveOut` ada, `k1.curveIn == NONE` → `cubicTo(k0.curveOut, k1.p, k1.p)`.
   - Jika kontur `closed == true`: menandai winding sebagai hole (`dk.l()`) bila `contour.exclude == true`, atau solid (`dk.oa()`) bila `false`.
3. **SVG Path Parser (`compoundCubicBSplineFromSVGPath`)**:
   - Mem-parse string `d` SVG standar (`M/L/C/Z` dll.) ke `CompoundCubicBSpline` dan otomatis menghubungkan knot ujung kontur tertutup (`linkKnotEndsIfNeeded`).

---

## 3. Pipeline Render `<shape>` (`ShapeElementTypeImpl`)

### Observasi
1. **Drawing Progress (`com.alightcreative.effects.drawing.progress`)**:
   - Jika efek aktif, parameter `start` dan `end` (0..100%) memangkas panjang total seluruh kontur path via `PathMeasure` dan `p071k.X4r.cC(path, 0.01f, startLen, endLen)`.
2. **Fill Dispatch (berdasarkan `el.fillType`)**:
   - `COLOR` → NanoVG solid fill (`canvas.xO(path, paint)`).
   - `MEDIA` → `MediaFillKt.renderMediaFill` (stencil clip path + blit image/video sesuai `mediaFillMode`).
   - `GRADIENT` → stencil clip `canvas.BIh(path)` → gambar quad gradient `canvas.dO(fillGradient, bounds, matrix, opacity)` → tutup clip `canvas.R2g()`.
   - `NONE` → tanpa fill.
3. **Path Stroke & Centered Border**:
   - Jika `<path-stroke>` aktif → `StrokeKt.drawStroke(...)`.
   - Jika `<border direction="centered">` aktif → digambar setelah shader efek pada `ShapeElementTypeImpl.renderOutline(...)` sebagai stroke vektor NanoVG dengan cap bulat.

---

## 4. `<path-stroke>`: Cap, Join, & 13 Gaya Ujung (`StrokeKt`)

### Observasi (`ev_731c2c2b…`)
1. **Override Warna**: Memeriksa efek aktif `com.alightcreative.effects.drawing.strokecolor` (parameter `color`); jika tidak ada, memakai `el.stroke.color`.
2. **Parameter Stroke**:
   - `size`: keyable float (lebar garis).
   - `cap`: `Butt`, `Round`, `Square`.
   - `join`: `Miter`, `Round`, `Bevel`.
   - `opacity`: memakai argumen `alpha` opsional (dari `texttransform`) atau `transform.opacity` (diabaikan pada `RenderMode.THUMB`).
3. **Start/End Markers (`StrokeEnd`, 13 varian)**:
   - Hanya digambar pada kontur terbuka (`!path.isClosed()`). Ukuran marker = `strokeSize * stroke.endSize`.
   - Mengambil posisi dan tangen ujung awal (`posTan(0)`, tangen dibalik) dan ujung akhir kontur terakhir (`posTan(length)`).
   - Daftar 13 varian: `None`, `Arrow` (chevron terbuka), `TLine`, `Square`, `FilledSquare`, `Diamond`, `FilledDiamond`, `HollowTeardrop`, `FilledTeardrop` (4 segmen cubic Bezier memakai konstanta lingkaran `C = 0.55191505f`), `HollowCircle`, `FilledCircle`, `HollowArrow`, `FilledArrow`.

---

## 5. Freehand `<drawing>` (`DrawingElementTypeImpl`)

### Observasi
1. **Efek Khusus yang Didukung**:
   - `com.alightcreative.effects.drawing.strokecolor` (override warna stroke).
   - `com.alightcreative.effects.drawing.progress` (memotong total titik secara proporsional lintas semua stroke).
   - `com.alightcreative.effects.drawing.stroketaper` (`start`, `end`, `squeeze` — memodulasi jari-jari titik di ujung awal/akhir stroke).
2. **Tipe Brush**:
   - `PEN`, `BRUSH`, `ERASER`: dirender sebagai rangkaian point-splat melalui shader `F.fL` (`OT2.x`) dengan jarak sampel `max(0.01f, radius * 0.25f)` ke FBO offscreen yang di-cache (`canvas.TRi`).
   - `ERASER`: menggambar ke FBO dengan mode `p071k.Db.Erase` (`glBlendFunc(GL_ZERO, GL_ONE_MINUS_SRC_ALPHA)`).
   - `FILL`: dirender sebagai poligon tertutup via NanoVG fill.

---

## 6. Implikasi untuk Web Motion

### Inferensi
- Seluruh 20 live-shape XML sudah ter-ekstrak ke katalog (`re/generated/effects-catalog.json`); generator `getPath(params)` dapat dijalankan langsung di JS engine browser (atau diport ke fungsi TS deterministik) dan hasilnya di-rasterisasi via `Path2D`/Canvas2D atau tessellator WebGL2.
- Wajib menjaga konvensi **relative handles pada `KeyableCBKnot` → absolute handles setelah `valueAtTime`** agar animasi vector-path dari AM tidak meleset.

---

## 7. Unknown / Batasan
- Implementasi detail internal `p071k.X4r.cC` (path trimming dengan step toleransi `0.01f` untuk `drawing.progress`) diobservasi dari pemanggilnya; paritas sub-piksel pada kurva cubic Bezier sangat tajam akan diverifikasi saat uji visual Fase 3.
