# Q7 — Text Layout, Font Resolution, & `texttransform`

Analisis statis atas `TextElementKt.java`, `TextElementTypeImpl.java`, `StyleParams.java`, `com/alightcreative/app/motion/fonts/cv.java`, `com/alightcreative/app/motion/fonts/S.java`, serta aset `res/raw/fontdb.json`.

**REA Evidence ID**:
- `TextElementKt.getTextPath`: `ev_a5930ab56bc7855db8e0cbadce25b36da2a835eb7e1f241840c93a997b127c05` (`re/evidence/q7_getTextPath.json`)

---

## 1. Skema `<text>` & Skala Ukuran Font

### Observasi
1. **Atribut & Default XML (`TextElementTypeImpl.unserializeElement`)**:
   - `size`: float, default `18.0f`
   - `wrapWidth`: int, default `512`
   - `font`: string, default `""`
   - `align`: `left` (default), `center`, `right`, `justify` (case-insensitive)
   - Isi teks berada pada child tag `<content>...</content>`.
   - Mendukung placeholder template user-element (`SceneElementKt.getUserElementTagId/Label` + `env.userElementParamValues`).
2. **Faktor Skala Ukuran Font (`TextElementKt.java`, baris 109, 138, 181, 241)**:
   - Di seluruh jalur (`getTextBitmap`, `getTextPath`, `getTextDimensions`, `getSpaceWidth`), ukuran piksel Android `TextPaint` adalah:
     $$\text{pixelFontSize} = \text{styledText.fontSize} \times 3.0$$
   - Ini adalah temuan krusial: `size="18.0"` di XML menghasilkan tinggi teks **54 px** di koordinat scene!
3. **Efek `com.alightcreative.effects.textspacing` (`StyleParams`)**:
   - `letterspacing`: float dalam satuan **em** Android `Paint.setLetterSpacing`, default `0.0f`.
   - `linespacing`: float pengali baris `StaticLayout` (`spacingmult`), default `1.0f` (`spacingadd = 0.0f`, `includePad = true`).

---

## 2. Dua Jalur Render Teks: Bitmap Fast-Path vs Vector Path

### Observasi (`ev_a5930ab5…` & `TextElementTypeImpl.render`)
1. **Jalur Bitmap Fast-Path (`getTextBitmap`)**:
   - Dipakai **hanya jika semua kondisi berikut terpenuhi**:
     - Tidak ada `drawing.progress` yang memangkas (`start <= 1e-5 && end >= 0.99999`),
     - `scale.x <= 2.0f && scale.y <= 2.0f`,
     - `!el.stroke.enabled`,
     - Tidak ada efek `com.alightcreative.effects.texttransform`, dan
     - `el.fillType != FillType.MEDIA`.
   - Merender `StaticLayout` ke `Bitmap.Config.ARGB_8888` (di-clamp ke `maxTexSize`), menempatkannya terpusat di origin dengan kotak `[-wrapWidth/2, -height/2, +wrapWidth/2, +height/2]` (dengan `height = bitmap.height * wrapWidth / bitmap.width`), lalu mem-blit dengan tint `COLOR` atau `GRADIENT`.
2. **Jalur Vector Path (`getTextPath`, `ev_a5930ab5…`)**:
   - Dipakai bila salah satu kondisi fast-path tidak terpenuhi (termasuk `scale > 2`, stroke aktif, `MEDIA` fill, `drawing.progress`, atau `texttransform`).
   - Memecah baris memakai `StaticLayout(text, paint, wrapWidth, alignment, lineSpacing, 0, true)`.
   - Untuk setiap baris `i`:
     - Memangkas 1 karakter whitespace terakhir jika ada (`CharsKt.isWhitespace`).
     - Posisi horizontal `x` berdasarkan `align`:
       - `LEFT` → `-wrapWidth / 2.0f` (`Paint.Align.LEFT`)
       - `CENTER` → `0.0f` (`Paint.Align.CENTER`)
       - `RIGHT` → `+wrapWidth / 2.0f` (`Paint.Align.RIGHT`)
       - `JUSTIFY` → melempar `NotImplementedError`!
     - Posisi vertikal baseline:
       $$y_i = \text{staticLayout.getLineBaseline}(i) - \frac{\text{staticLayout.height}}{2.0}$$
     - Mengekstrak outline vektor via `textPaint.getTextPath(...)`, lalu mengonversi ke `p071k.DK` (dengan toleransi `0.1f`, di-cache pada `LruCache` ukuran 30).
   - Mendukung `drawing.progress`, `COLOR`/`MEDIA`/`GRADIENT` fill, dan `StrokeKt.drawStroke`.

---

## 3. Efek Native `com.alightcreative.effects.texttransform`

### Observasi (`TextElementTypeImpl.java`, baris 109–147, 502–961)
1. **Pengelompokan Komponen Geometri (`component`)**:
   - Alight Motion memecah `textPath` menjadi sub-kontur terpisah (`textPath.I()`) lalu mengelompokkannya berdasarkan irisan bounding-box (`Gb.Mo.Hf9` + `Gb.Mo.wgr`):
     - `0` (**Contour / Stroke**): menggabungkan kontur yang bounding box-nya beririsan langsung (mis. lubang huruf `O`/`a` dengan kontur luarnya).
     - `1` (**Letter**): menggabungkan kontur yang sejajar vertikal — `expand(a, 0, 16000)` beririsan dengan `expand(b, -b.width/3, 0)` (menyatukan titik `i`/`j` dan diakritik ke glif utamanya).
     - `2` (**Word**): melakukan pengelompokan Letter terlebih dahulu, lalu menggabungkan huruf berdekatan yang beririsan saat diperluas horizontal sebesar `(2/3) * spaceWidth`.
     - `3` (**Line**): menggabungkan kontur pada baris sama — `expand(a, 0, a.height/4)` beririsan dengan `expand(b, 16000, 0)`.
2. **Evaluasi Progres & Easing Per Komponen**:
   - Parameter: `start`, `end`, `phase`, `overlap` (`ov = overlap + 1.0`), `shape` (`0=RAMP`, `1=SMOOTH` Gaussian, `2=TRIANGLE`), `easeIn`, `easeOut`, `seed`, `randomOrder` (`java.util.Random((long)(15234322 + 35432883143L * seed))`).
   - Progres posisi item ke-`i` dari `N` komponen:
     `pos = ((idx[i] + ov) / (N + 2*ov - 1)) + phase`, `window = ov / (N + 2*ov - 1)`.
   - Easing `easeIn`/`easeOut` memakai formula `CubicBezierEasing` yang identik dengan `RepeatEasingKt`.
3. **Transformasi & Anchor (`anchor`)**:
   - `anchor == 0` (Layer): menambahkan `offset * scale * p`, `angle * p`, `scale * p`, `(0, stretch) * p` ke transform layer.
   - `anchor == 1` (Component): menerapkan translasi `offset * scale * p`, lalu men-scale `(1 + scaleParam * p, 1 + (scaleParam + stretch) * p)` dan memutar di sekitar pusat bounding box komponen (`(cx, cy)`).
     - **Quirk observasi**: pada `anchor == 1` (baris 753), AM memanggil `matrix.postRotate(angle * p + 1.0f)` (ada `+ 1.0f` konstan).
   - **Alpha**: jika `alphaParam < 0`, `opacity = clamp(baseOpacity + alphaParam * p, 0, 1)`; jika `alphaParam >= 0`, `opacity = clamp(baseOpacity - (1 - p) * alphaParam, 0, 1)`.
   - **Warna**: jika `useFillColor == true`, menginterpolasi `mix(baseFillColor, fillColorParam, p)`.

---

## 4. Resolusi Font (`fonts/cv.java`, `fonts/S.java`, & `fontdb.json`)

### Observasi
1. **Format URI Atribut `font`**:
   - `googlefonts?name=<Family>&weight=<100..900>[&italic=1]` (juga menerima prefiks authority `com.google.android.gms.fonts?...`). Default `weight = 400`, `italic = 0`.
   - `imported?name=<filename.ttf|otf>` — mencari file font kustom milik user di folder font lokal aplikasi.
   - `systemfonts?name=<name>` — fallback ke string nama langsung.
   - Jika gagal resolve atau string kosong → default ke **Roboto Regular 400** (`S.BIh()`).
2. **Katalog `res/raw/fontdb.json`**:
   - Memuat **884 keluarga Google Fonts** lengkap dengan kategori (`c`), script (`s`), daftar varian (`v`, di mana `weight = (v % 10) * 100` dan `italic = v > 9`), serta peta URL `.ttf` langsung (`f` → `fonts.gstatic.com`) untuk sebagian keluarga; sisanya diambil lewat Google Play Services Downloadable Fonts (`com.google.android.gms.fonts`).

---

## 5. Implikasi untuk Web Motion

### Inferensi
- Untuk Google Fonts (`googlefonts?name=...`), Web Motion dapat langsung memuat font melalui Google Fonts CSS2 API / `FontFace` API di browser; untuk `imported?name=...`, UI Web Motion menyediakan slot upload `.ttf`/`.otf`/`.woff2` dengan fallback otomatis ke Roboto.
- Untuk jalur vector-path (`texttransform`, `stroke`, `drawing.progress`, `MEDIA` fill), browser tidak menyediakan `Canvas2D.getTextPath()`, sehingga Web Motion perlu pustaka parser glyph ringan seperti **`opentype.js`** agar dapat mengekstrak kurva outline glif menjadi path yang identik untuk clustering `texttransform`, stroke, dan media clipping!

---

## 6. Unknown / Batasan
- Perbedaan metrik font kecil (line height / `includePad` / kerning / emoji color bitmap) antara Android `StaticLayout` (Skia/Minikin) dan browser `Canvas2D` / `opentype.js` baru dapat diukur secara presisi melalui uji visual Fase 3.
- `StyledTextAlign.JUSTIFY` belum diimplementasikan di Alight Motion Android sendiri (melempar `NotImplementedError`).
