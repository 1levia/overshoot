# Web Motion — Arsitektur Sistem

## Struktur Monorepo (npm workspaces)

```text
Web Motion/
├── packages/
│   ├── am-core/        # Parser/serializer XML, model scene, evaluator keyframe & easing
│   └── am-render/      # Engine WebGL2, compositor layer, runtime shader GLSL & script JS
├── apps/
│   └── web/            # Aplikasi React + Vite (MVP player/preview -> editor)
├── docs/               # PLAN.md, ARCHITECTURE.md
└── re/
    ├── notes/          # Catatan hasil reverse engineering & finding ledger (di-commit)
    ├── scripts/        # Skrip ekstraksi APKM & pembuat katalog efek (di-commit)
    └── extracted/decompiled/evidence/generated/  # Aset lokal proprietary (di-.gitignore)
```

## Alur Data

```text
[File XML AM]
     │
     ▼
packages/am-core
  ├── parseProject(xml)   -> AmProject (scene, media[], bookmarks[], layers[] dalam urutan z-order)
  ├── evaluateTrack(t)    -> Evaluasi keyframe (sorted, out-of-range, easing curves)
  └── serializeProject()  -> Ekspor kembali ke XML AM
     │
     ▼
packages/am-render
  ├── EffectRegistry      -> Memuat katalog bawaan editor atau katalog pilihan pengguna
  ├── JsEffectSandbox     -> Menjalankan efek auto-transform & generator path shape
  ├── ShaderPipeline      -> Menyusun preamble GLSL AM -> WebGL2 + ping-pong FBO
  └── WebGL2Renderer      -> Render frame pada timestamp t (compositing, blend, lift, embedScene)
     │
     ▼
apps/web
  ├── ProjectLoader       -> Buka file XML + relink media lokal (content:// & am:)
  ├── PreviewCanvas       -> Canvas WebGL2 9:16 / dinamis + kontrol playback
  └── LayerInspector      -> Daftar layer, metadata scene, dan (nanti) timeline editor
```

## Batasan Hak Cipta & Pemisahan Aset
- Seluruh file APK, hasil ekstraksi (`assets/effects/*.xml`, shader, shape), dekompilasi, evidence mentah, dan katalog hasil generate diabaikan oleh `.gitignore`.
- Editor memuat katalog runtime dari `apps/web/src/effects-catalog.json` saat dimulai. File ini berisi definisi efek, bentuk, dan shader yang dipakai renderer.
