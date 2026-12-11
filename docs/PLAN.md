# Web Motion — Roadmap & Execution Plan

Web Motion adalah aplikasi web berbasis WebGL2 + TypeScript yang dapat membuka, memutar, merender, dan (pada tahap selanjutnya) mengedit proyek XML Alight Motion (`.xml`) seakurat mungkin dengan perilaku runtime Alight Motion Android.

## Fase 0 — Setup Workspace & Reverse Engineering (RE)
- **Tahap A**: Inisialisasi monorepo (`packages/am-core`, `packages/am-render`, `apps/web`), skrip ekstraksi APKM, dan toolchain REA + JADX.
- **Tahap B**: Inventarisasi artefak APK dengan REA (`open_binary`, `inspect_artifact`, `inspect-android-package`), dekompilasi `base.apk`, dan pembuatan katalog efek & built-in (`re/generated/effects-catalog.json`, `effect-builtins.json`).
- **Tahap C**: Analisis mendalam dengan bukti (Evidence ID) di `re/notes/`:
  - **Q1** Skema XML proyek (`02-project-xml.md`)
  - **Q2** Keyframe & easing (`03-keyframes.md`)
  - **Q3** Transform & kamera/perspektif (`04-transform.md`)
  - **Q4** Pipeline render & compositing (`05-render-pipeline.md`)
  - **Q5** Effect runtime: preamble GLSL & API JS (`06-effect-runtime.md`)
  - **Q6** Shapes & vector path (`07-shapes.md`)
  - **Q7** Text & font (`08-text.md`)
  - **Q8** Media & audio (`09-media.md`)
  - **Q9** Warna, premultiplied alpha & frame quantization (`10-color.md`)
  - **Q10** Library native (`libnative-filters.so`, `libalight-nanovg.so`) (`11-native.md`)
  - **Q11** Area terproteksi pairip / residual unknowns (`12-unknowns.md`)

## Fase 1 — Core Model & Evaluator (`packages/am-core`)
1. Parser & serializer lengkap untuk skema XML Alight Motion (menjaga urutan layer / z-order).
2. Model data bertipe ketat untuk scene, media, bookmark, layer (`shape`, `text`, `audio`, `embedScene`, `camera`, `nullobj`, dll.), efek, dan properti.
3. Evaluator keyframe & easing akurat (sorting, penanganan `t < 0` dan `t > 1`, `speed`, `cubicBezier` overshoot, `elastic`, `reverse`, dll.) dengan suite unit test terhadap proyek sampel.

## Fase 2 — WebGL2 Compositor (`packages/am-render`)
1. Komposisi layer media, solid color, dan shape dasar.
2. Transformasi 2D/3D, opacity, masking, dan seluruh blend modes (`blend-*.xml` + framebuffer `comp`).

## Fase 3 — Effect Runtime (GLSL + JS)
1. Loader katalog efek dari ekstraksi lokal (`re/generated/effects-catalog.json`).
2. Transpiler/preamble GLSL WebGL2 yang menyediakan seluruh uniform `ac*` dan helper (`texture2DCv`, dll.).
3. Sandbox eksekusi JS untuk efek `auto-transform` dan generator path shape (`AM.*`, mutasi `el.transform`).
4. Prioritas pertama: 23 efek unik yang digunakan pada proyek sampel (`samples/prstdap-1182.xml`).

## Fase 4 — Text, EmbedScene, Audio, & Kamera 3D
1. Rendering teks (Google Fonts, align, wrapWidth, shadow/border).
2. Precompose / nested `<embedScene>` termasuk `dynamicResolution`.
3. Sinkronisasi audio/video (`inTime`, `outTime`, `speed`, `retime="freeze"`).
4. Dukungan kamera dan proyeksi perspektif 3D.

## Fase 5 — Player UI, Relink Media & Export (`apps/web`)
1. Antarmuka player/preview XML dengan timeline scrubber & daftar layer.
2. Manajemen relink media lokal (memetakan URI `content://` dan `am:` ke file yang diimpor pengguna).
3. Ekspor video frame-akurat di browser menggunakan WebCodecs + muxer.

## Fase 6 — Editor Penuh
1. Manipulasi timeline, pemotongan layer, pengeditan keyframe & kurva easing.
2. Panel inspektor efek dinamis dari metadata `<params>`.
3. Ekspor balik (save) ke format XML Alight Motion yang kompatibel.

## Fase 7 — Validasi Visual
1. Perbandingan frame-demi-frame hasil render Web Motion terhadap video ekspor referensi Alight Motion pada proyek sampel.
