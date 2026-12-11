# Reverse Engineering Finding Ledger — Alight Motion 5.0.273 (1028427)

Target utama: `com.alightcreative.motion` v5.0.273.1028427 (`re/extracted/apkm/base.apk`, diekstrak dari APKM).
Semua klaim dibedakan antara **Observasi** (langsung dari artefak/dekompilasi/Evidence), **Inferensi** (kesimpulan berdasar observasi), dan **Unknown** (belum diverifikasi atau terhalang proteksi pairip/obfuscation).

## Baseline Artefak
- [ ] **A1**: Ekstraksi APKM + SHA-256 artefak → `re/notes/01-artifacts.md`
- [ ] **A2**: REA `open_binary` + `inspect_artifact` (summary) pada `base.apk` → `re/notes/01-artifacts.md`
- [ ] **A3**: REA CLI `inspect-android-package` pada `base.apk` → `re/notes/01-artifacts.md`
- [ ] **A4**: Dekompilasi penuh `jadx` CLI (`re/decompiled/base`) → `re/notes/01-artifacts.md`
- [ ] **A5**: Katalog efek & built-in (`re/generated/effects-catalog.json`, `effect-builtins.json`) + verifikasi 23 efek sampel → `re/notes/01-artifacts.md`

## Checklist Investigasi Mendalam (Tahap C)

| ID | Topik | Catatan | Status | Evidence ID | Ringkasan / Gap |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Q1** | Skema XML Project | `02-project-xml.md` | Pending | — | Target turn ini |
| **Q2** | Keyframe & Easing | `03-keyframes.md` | Pending | — | Target turn ini |
| **Q3** | Transform & Kamera/Perspektif | `04-transform.md` | Pending | — | Setelah review |
| **Q4** | Pipeline Render & Compositing | `05-render-pipeline.md` | Pending | — | Setelah review |
| **Q5** | Effect Runtime (GLSL & JS/Javet) | `06-effect-runtime.md` | Pending | — | Target turn ini |
| **Q6** | Shapes & Path | `07-shapes.md` | Pending | — | Setelah review |
| **Q7** | Text & Fonts | `08-text.md` | Pending | — | Setelah review |
| **Q8** | Media & Audio | `09-media.md` | Pending | — | Setelah review |
| **Q9** | Warna, Alpha & Frame Quantization | `10-color.md` | Pending | — | Setelah review |
| **Q10** | Native (`libnative-filters.so`, `libalight-nanovg.so`) | `11-native.md` | Pending | — | Setelah review (opsional Ghidra) |
| **Q11** | Proteksi pairip & Unknowns | `12-unknowns.md` | Pending | — | Dicatat progresif |
