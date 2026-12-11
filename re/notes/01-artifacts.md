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
_Akan diisi pada Tahap B._

## 4. Dekompilasi JADX CLI & Katalog Efek
_Akan diisi pada Tahap B._
