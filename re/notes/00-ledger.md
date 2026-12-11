# Reverse Engineering Finding Ledger — Alight Motion 5.0.273 (1028427)

Target utama: `com.alightcreative.motion` v5.0.273.1028427 (`re/extracted/apkm/base.apk`, diekstrak dari APKM).
Semua klaim dibedakan antara **Observasi** (langsung dari artefak/dekompilasi/Evidence), **Inferensi** (kesimpulan berdasar observasi), dan **Unknown** (belum diverifikasi atau terhalang proteksi pairip/obfuscation).

## Baseline Artefak
- [x] **A1**: Ekstraksi APKM + SHA-256 artefak → `re/notes/01-artifacts.md` (APKM `0af6df3a…`, `base.apk` `e080e1b8…`, `arm64` `fa483a61…`, `en` `45360c58…`)
- [x] **A2**: REA `open_binary` + `inspect_artifact` (`ev_aa276c494dfbeb7004ec65e8241df838eaaca6263f91fdbca775348b4132776f`) + `inspect_apk_signature` (`ev_8a2ac64bd82d0af8da38dfe6e3cfe11eea944c07feb2d724652c3cff39b1091d`) pada `base.apk` → `re/notes/01-artifacts.md`
- [x] **A3**: REA CLI `inspect-android-package` (`ev_ccb17d3ee75de34d8a022fa89053df31759f01e87522772d5d5e657ea89726bf`) pada `base.apk` → `re/notes/01-artifacts.md`
- [x] **A4**: Dekompilasi penuh `jadx` CLI v1.5.7 (`re/decompiled/base`: 29.743 kelas, 314 error non-fatal, 12 file di `com.alightcreative.*`) → `re/notes/01-artifacts.md`, `re/notes/12-unknowns.md`
- [x] **A5**: Katalog efek & built-in (`re/generated/effects-catalog.json`, `effect-builtins.json`: 315 efek, 13 preset, 20 shape, 26 engine shader, 0 error) + verifikasi **23/23** efek sampel `prstdap-1182.xml` → `re/notes/01-artifacts.md`

## Checklist Investigasi Mendalam (Tahap C)

| ID | Topik | Catatan | Status | Evidence ID | Ringkasan / Gap |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Q1** | Skema XML Project | `02-project-xml.md` | **Done** | `ev_7989a3e9…` (`readScene`), `ev_302569a9…` (`unserializeBaseSceneElement`) | Root `<scene>` (`ffver` 106–108), 7 tipe layer (`shape`, `drawing`, `embedScene`, `text`, `audio`, `camera`, `nullobj`), common attrs/tags, 29 `BlendingMode`, `<path>` SVG/contour/knot, upgrader. Gap kecil: isi `<animator>`, urutan `quat`. |
| **Q2** | Keyframe & Easing | `03-keyframes.md` | **Done** | `ev_04214f36…` (`easingFromSerializedString`), `ev_bdfb4708…` (`valueAtTime`) | `fractionalTime`, `t<0`/`t>1` utuh, unsorted scan (`closestBeforeTime`/`closestAfterTime`), **end-kf (`after`) owns easing**, 9+ easing eksak, `Smoothing.Auto`, `<animator>`, **120 Hz `HZ`/`RPM` accumulation**. Gap: `SimplexNoiseKt` table, `TimeMappingKt` `speedMap`. |
| **Q3** | Transform & Kamera/Perspektif | `04-transform.md` | Pending | — | Setelah review |
| **Q4** | Pipeline Render & Compositing | `05-render-pipeline.md` | Pending | — | Setelah review (termasuk `repeat.scatter`, `blend-*.xml`, `locallyApplied`, `acTime`) |
| **Q5** | Effect Runtime (GLSL & JS/Javet) | `06-effect-runtime.md` | **Done** | `ev_2c262b9f…` (`F.gy.H8`), `ev_b9ea0c52…` (`F.gy.sP`), `ev_cdb5412d…` (`registerAlightMotionScriptMethods`) | GLSL ES 1.00 vertex/fragment preambles, 22 `ac*` uniforms + transposed row-vector matrices & Y-flip, param→uniform mapping, `OT2` multipass/buffer/iteration/blending/edge-decorations loop, Javet `AM.*` + `animate(env,el,params,prevParams)` + `shaderGroups`. Gap: 6 external scripts, native `repeat.scatter`, `acTime`. |
| **Q6** | Shapes & Path | `07-shapes.md` | Pending | — | Setelah review |
| **Q7** | Text & Fonts | `08-text.md` | Pending | — | Setelah review |
| **Q8** | Media & Audio | `09-media.md` | Pending | — | Setelah review |
| **Q9** | Warna, Alpha & Frame Quantization | `10-color.md` | Pending | — | Setelah review |
| **Q10** | Native (`libnative-filters.so`, `libalight-nanovg.so`) | `11-native.md` | Pending | — | Setelah review (opsional Ghidra) |
| **Q11** | Proteksi pairip & Unknowns | `12-unknowns.md` | In Progress | `ev_ccb17d3e…` | `libpairipcore.so` + 34 aset `\x00IAP` dicatat opaque/out-of-scope; 314 error JADX (12 file `com.alightcreative.*`) terdokumentasi. Diperbarui progresif. |
