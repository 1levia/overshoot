# Artefak & Baseline Reverse Engineering

## 1. Identitas & SHA-256 Artefak (Observasi)

Diekstrak oleh `re/scripts/extract-apkm.ps1` pada 2026-12-12 00:34:19 +07:00.

| File | Ukuran (bytes) | SHA-256 | Peran |
| :--- | ---: | :--- | :--- |
| `com.alightcreative.motion_5.0.273.1028427-1028427_4arch_7dpi_24lang_fd8b7af25ecb5218e47b5dcd1f1756ac_apkmirror.com.apkm` | 168755030 | `0af6df3a4c2375e2d329a4ea5766e0fa34a46c02570d7e7c63a407ce2a2b9780` | APKM bundle |
| `base.apk` | 146378342 | `e080e1b8dec20e1990ae9d37fc7c163da60d4d291ab970810f37760bdeef7c5a` | Base APK (DEX, assets, shaders, effects, shapes, res) |
| `split_config.arm64_v8a.apk` | 53376655 | `fa483a619bd161e43f78cb5102da1615c969555a4b7654672be4165f79ec6f4e` | ARM64 native libraries (.so) |
| `split_config.en.apk` | 246169 | `45360c583796f9771e8a4c44a5c48aa1882831df551e91260684767c9164ca1d` | English split resources |

### Metadata `info.json` (APKM)
```json
{
    "apkm_version": 5,
    "apk_title": "Alight Motion 5.0.273.1028427 (120-640dpi) (Android 7.0+)",
    "app_name": "Alight Motion",
    "release_version": "5.0.273.1028427",
    "variant": "(universal) (120-640dpi) (Android 7.0+)",
    "release_title": "Alight Motion 5.0.273.1028427 (120-640dpi) (Android 7.0+)",
    "versioncode": "1028427",
    "pname": "com.alightcreative.motion",
    "post_date": "2026-09-17 18:38:05",
    "capabilities": [],
    "languages": [
        "ar",
        "de",
        "en",
        "es",
        "et",
        "fi",
        "fr",
        "hi",
        "hu",
        "in",
        "it",
        "ja",
        "ko",
        "ms",
        "nl",
        "pl",
        "pt",
        "ru",
        "sv",
        "th",
        "tr",
        "uk",
        "vi",
        "zh"
    ],
    "arches": [
        "arm64-v8a",
        "armeabi-v7a",
        "x86",
        "x86_64"
    ],
    "dpis": [
        "120",
        "160",
        "213",
        "240",
        "320",
        "480",
        "640"
    ],
    "min_api": "24",
    "accent_color": "1c2038",
    "apk_id": 16073250,
    "release_id": 16073252
}
```

## 2. REA Archive Inventory (`open_binary` + `inspect_artifact` + `inspect_apk_signature`)

- **Archive Inspection (`inspect_artifact`, `detail: "summary"`)**:
  - **View Evidence ID**: `ev_aa276c494dfbeb7004ec65e8241df838eaaca6263f91fdbca775348b4132776f`
  - **Parent Evidence ID**: `ev_34fe28f057b580d85b770702d75d5ce4c60c93ca272cf03f044d07b83cdb821b`
  - **Inventory Evidence ID**: `ev_3c4446c42f8318c28802be635855ac4968b96418148d52dc82baf4d0e6ead046`
  - **Target**: `base.apk`, SHA-256 `e080e1b8dec20e1990ae9d37fc7c163da60d4d291ab970810f37760bdeef7c5a`, format `apk`
  - **Observasi**: `node_count: 3705`, `occurrence_count: 3851`, `edge_count: 3850`, `integrity_contradictions: 0`, `source_complete: true` (`complete-within-view`, 11.406 elemen diperiksa).
  - **Limitasi**: Inventarisasi entri ZIP central-directory secara statis; tidak mengeksekusi artefak atau mengklaim perilaku runtime.
- **APK Signature Inspection (`inspect_apk_signature`, `detail: "summary"`)**:
  - **View Evidence ID**: `ev_8a2ac64bd82d0af8da38dfe6e3cfe11eea944c07feb2d724652c3cff39b1091d`
  - **Parent Evidence ID**: `ev_326b0794c4416d27e193fcb0e6c692a08c84e9a63961ffb96a6417a803fc81d0`
  - **Observasi**: Skema v2 (`1` signer) dan v3 (`1` signer) hadir dengan sertifikat konsisten (`certificate_sha256: fd54e37feb9a96de129511de7de13cc4e6562086a7170494d263e51e12ee03dd`); v1 dan v3.1 tidak ada; `source_stamp` hadir (`3257d599a49d2c961a471ca9843f59d341a405884583fc087df4237b733bbd6d`); `self_consistent: true`.
  - **Unknown/Limitasi**: Hanya inspeksi struktural statis (bukan verifikasi kriptografis otentisitas); 4 byte di luar field signing dikenal tidak diinterpretasikan.

## 3. REA Android Package Inspection (`inspect-android-package`)

Dijalankan melalui REA CLI (`rea inspect-android-package` dengan provider `jadx-headless-mcp` v0.7.1) terhadap `re/extracted/apkm/base.apk`; output disimpan lokal (gitignored) di `re/evidence/inspect-android-package.json`.

- **Evidence ID**: `ev_ccb17d3ee75de34d8a022fa89053df31759f01e87522772d5d5e657ea89726bf`
- **Observasi**:
  - `package_name`: `com.alightcreative.motion`
  - `version_name`: `5.0.273.1028427` (`version_code`: `1028427`)
  - `min_sdk`: `24`, `target_sdk`: `36`
  - `permissions`: `23` entri
  - `class_count`: `38656` (inventaris metadata kelas sebelum codegen, termasuk kelas/member sintetik)
  - `resource_count`: `3850`
  - `manifest`: `complete` (diparsing dari `AndroidManifest.xml` root secara namespace-aware)
- **Limitasi**: Observasi statis dari decompiler; APK tidak dieksekusi, tidak memverifikasi tanda tangan APK/split APK/pustaka native secara langsung lewat provider JADX.

### REA Method-Level Evidence (Tahap C — Q1, Q2, Q5)

Tujuh metode inti diinspeksi dengan `rea inspect-android-method` (`body_status: available`, `fell_back: false`, disimpan lokal di `re/evidence/q*.json`):

| File Evidence (lokal, gitignored) | Kelas & Metode | Topik | Evidence ID |
| :--- | :--- | :--- | :--- |
| `q1_readScene.json` | `com.alightcreative.app.motion.scene.serializer.SceneSerializerKt.readScene` | Q1 | `ev_7989a3e9a76ff63107aa4844ea2f2eb1f24f388312c4c0c194908e80c0f79d70` |
| `q1_unserializeBase.json` | `com.alightcreative.app.motion.scene.SceneElementKt.unserializeBaseSceneElement` | Q1 | `ev_302569a92808148b6d021d47deea9ad42843d8fa562c2691404eb422a0d2daca` |
| `q2_easingFromStr.json` | `com.alightcreative.app.motion.easing.EasingUtilsKt.easingFromSerializedString` | Q2 | `ev_04214f36e8b040279f46de496503691b7402efb2768190390e0f6da917105725` |
| `q2_valueAtTime.json` | `com.alightcreative.app.motion.scene.KeyableKt.valueAtTime` (overload 0 dari 2) | Q2 | `ev_bdfb4708dc34f716c0a899eb6b9be376cde8b0a008c571511bf06d5bd972210f` |
| `q5_fragPreamble.json` | `F.gy.H8` | Q5 | `ev_2c262b9f5f0ac5f170b7dafa2257d5f61f0cbe09f3843ed0aeedb5b0aa19b25d` |
| `q5_vertPreamble.json` | `F.gy.sP` | Q5 | `ev_b9ea0c522d2c6463d2cf742cbbb32ad3f23fd2a4cf046b21d880f661281e305b` |
| `q5_registerScript.json` | `com.alightcreative.app.motion.scene.scripting.ScriptExecutorKt.registerAlightMotionScriptMethods` | Q5 | `ev_cdb5412dc4914fb15e8662c9350b228de9bb16946a827a07aca38a7efe99edd6` |

## 4. Dekompilasi JADX CLI & Katalog Efek

### Dekompilasi Penuh JADX CLI v1.5.7 (Observasi)
- **Output lokal (gitignored)**: `re/decompiled/base/` (log: `re/evidence/jadx-decompile.log`).
- **Hasil**: 29.743 kelas diproses dalam ~7m12s, exit code `3` (selesai dengan `314` error dekompilasi non-fatal).
- **Keterbacaan paket inti**: Paket `com.alightcreative.app.motion.*` sebagian besar tidak di-obfuscate (642 file Java di bawah `com/alightcreative/`), sedangkan lapisan OpenGL/canvas internal (`F.*`, `p071k.*`, `Gb.*`) memakai nama kelas/metode ter-obfuscate. Sebanyak 12 file di bawah `com/alightcreative/` memiliki marker error JADX lokal (dirinci di `re/notes/12-unknowns.md`).

### Inventaris Aset & Native `.so` (Observasi)
- **Aset `base.apk` (`assets/`)**:
  - `assets/effects/`: 702 file total (termasuk 328 XML + ikon/thumbnail).
  - `assets/shapes/`: 20 definisi live-shape XML.
  - `assets/shaders/`: 26 file shader engine internal.
  - Level root `assets/`: 39 file, di antaranya **34 file** memakai header 4-byte `00 49 41 50` (`\x00IAP`, opaque — lihat `re/notes/12-unknowns.md`).
- **Pustaka native `arm64-v8a` (`split_config.arm64_v8a.apk`)**: 16 file `.so`, termasuk `libjavet-v8-android.v.4.1.4.so` (45,47 MB), `libalight-giflib.so` (3,07 MB), `libpairipcore.so` (608 KB), `libalight-nanovg.so` (314 KB), dan `libnative-filters.so` (23,7 KB).

### Katalog Efek & Verifikasi Sampel (`re/scripts/build-effect-catalog.mjs`) (Observasi)
- **Output lokal (gitignored)**: `re/generated/effects-catalog.json` & `re/generated/effect-builtins.json`.
- **Statistik parsing**:
  - `3310` string resource dari `res/values/strings.xml` berhasil di-resolve.
  - `328` file XML di `assets/effects/`: **315** definisi `<effect>` + **13** file preset (`<scene>`).
  - **20** definisi live-shape (`assets/shapes/`), **26** shader engine (`assets/shaders/`).
  - `parseErrors: 0`.
- **Verifikasi terhadap sampel `samples/prstdap-1182.xml`**: **23 / 23** ID efek unik cocok (`missing: []`), mencakup kombinasi efek shader (20 efek, 3 di antaranya hybrid shader+script: `gaussianblur`, `motionblur3`, `motionblur4`), efek script-only auto-transform (`oscillate3`, `randomdisplace`, `shake2`, `swing2`), dan efek native (`com.alightcreative.effects.repeat.scatter`).
- **Inferensi**: Seluruh efek yang dipakai oleh proyek sampel tersedia definisinya secara statis di dalam `assets/effects/` tanpa bergantung pada aset terenkripsi `\x00IAP`.
