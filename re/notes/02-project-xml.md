# Q1 — Skema XML Project Alight Motion (`ffver` 106–108)

## Sumber Bukti & Batasan

- **REA Evidence IDs**:
  - `ev_7989a3e9a76ff63107aa4844ea2f2eb1f24f388312c4c0c194908e80c0f79d70` — `SceneSerializerKt.readScene`
  - `ev_302569a92808148b6d021d47deea9ad42843d8fa562c2691404eb422a0d2daca` — `SceneElementKt.unserializeBaseSceneElement`
  - `ev_ccb17d3ee75de34d8a022fa89053df31759f01e87522772d5d5e657ea89726bf` — `inspect-android-package`
- **Kelas dekompilasi yang diperiksa** (`re/decompiled/base/sources/com/alightcreative/app/motion/scene/`):
  - `serializer/SceneSerializerKt`, `serializer/SceneUpgraderKt`
  - `SceneElementKt`, `SceneElementType` (`AudioElementTypeImpl`, `CameraElementTypeImpl`, `NullObjectElementTypeImpl`), `ShapeElementTypeImpl`, `DrawingElementTypeImpl`, `NestedSceneElementTypeImpl`, `TextElementTypeImpl`
  - `TransformKt`, `EdgeDecorationKt`, `GradientFillKt`, `BlendingMode`, `rendering/TextureCropMode`
  - `userparam/UserParameterKt`, `visualeffect/VisualEffectKt`, `KeyableSerializerKt`
- **Limitasi**: Seluruh temuan berasal dari analisis statis bytecode DEX hasil dekompilasi; perilaku runtime saat import file rusak/eksperimental hanya diinferensikan dari cabang kode parser.

---

## 1. Root `<scene>` (Observasi)

Diparsing oleh `SceneSerializerKt.readScene` dan ditulis oleh `SceneSerializerKt.writeScene`.

### Atribut `<scene>`

| Atribut | Tipe | Default | Keterangan |
| :--- | :--- | :--- | :--- |
| `title` | string | `""` | Judul proyek/scene. |
| `width`, `height` | int | `1280`, `720` | Resolusi logis canvas (px). |
| `exportWidth`, `exportHeight` | int | `width`, `height` | Resolusi ekspor. |
| `bgcolor` | `#AARRGGBB` | `SolidColor.LIGHT_GRAY` | Warna latar belakang (format hex ARGB). |
| `fps` | float | `30.0` | Disimpan internal sebagai `framesPerHundredSeconds` (`fphs = round(fps * 100)`). |
| `ffver` | int | `106` | Versi format file. Saat baca: `107`/`108` diturunkan ke `106` kecuali flag `noDowngrade` aktif. Saat tulis: `108` bila ada elemen dengan `speedMap` > 1 keyframe, `107` bila tipe `preset`, selain itu `106`. |
| `type` | enum | `scene` | `scene` \| `element` \| `preset`. |
| `precompose` | enum | `dynamicResolution` | `dynamicResolution` \| `fixedResolution` \| `off`. |
| `retime` | enum | `freeze` | `stretch` \| `freeze` \| `loop` \| `loop-stretch` \| `blank` \| `off`. |
| `retimeIn`, `retimeOut` | int (ms) | `0`, `0` | Batas retime untuk nested scene / element. |
| `retimeAdaptFPS` | bool | default `EMPTY_SCENE` | Adaptasi FPS pada retime. |
| `thumbnailTime` | int (ms) | `-1` | Waktu frame thumbnail. |
| `modifiedTime` | long | `0` | Timestamp modifikasi. |
| `templateLink` | string? | `null` | Tautan template jika ada. |
| `totalTime`, `amver`, `am`, `amplatform` | informational | write-only | Ditulis oleh `writeScene` sebagai metadata; tidak diperlukan saat `readScene` (durasi dihitung dari elemen). |

### Child Tags dari `<scene>`

1. `<media>`: registrasi sumber media proyek.
   - Atribut: `uri`, `filename`, `title`, `type`, `duration`, `size`, `fps` (disimpan sebagai `fphs`), `sig`, `orientation`, `infoUpdated`, `width`, `height`.
2. `<bookmark>`: penanda timeline.
   - Atribut: `t` (int ms), `a` / appearance (opsional).
3. **Layer elements**: didispatch melalui `SceneElementKt.elementReaders` sesuai `SceneElementType.xmlTag`. Urutan di XML adalah urutan render **bottom-to-top** (elemen pertama digambar paling bawah; UI editor menampilkan daftar terbalik top-to-bottom — *Inferensi dari struktur list elemen & UI AM*).

---

## 2. Daftar Lengkap 7 Tipe Layer (`SceneElementType`) (Observasi)

| Enum | `xmlTag` | Implementasi | Fitur Khusus & Child/Attr Ekstra |
| :--- | :--- | :--- | :--- |
| `Shape` | `shape` | `ShapeElementTypeImpl` | Attr `s` (ID live-shape; prefiks `.` diekspansi menjadi `com.alightcreative.shapes.`, mis. `.rect` → `com.alightcreative.shapes.rect`). Jika `s` ada: child `<property>` untuk parameter live-shape (parameter yang tidak ditulis diisi default definisi shape). Jika `s` tidak ada: child `<path>`. |
| `Drawing` | `drawing` | `DrawingElementTypeImpl` | Child `<stroke color width type points="x,y,p;...">` dengan `type` ∈ `{pen, brush, fill, eraser}`. |
| `Scene` | `embedScene` | `NestedSceneElementTypeImpl` | Attr `link` (UUID tautan elemen/komponen, opsional). Child `<property>` (nilai parameter elemen pengguna) dan child `<scene>` (nested scene). |
| `Text` | `text` | `TextElementTypeImpl` | Attr: `size` (float, default `18.0`), `wrapWidth` (int, default `512`), `font` (string, default `""`), `align` (`left`\|`center`\|`right`, default `left`). Child: `<content>` (isi teks). |
| `Audio` | `audio` | `AudioElementTypeImpl` | Non-renderable visual; hanya atribut umum + `<gain>` dan `<speedMap>`. |
| `Camera` | `camera` | `CameraElementTypeImpl` | Attr `type` (`perspective`\|`orthographic`, default `Perspective`). Child: `<fov>` (keyable float), `<focus-blur enabled(true)>` (`<strength>`, `<depth-of-field>`, `<distance>`), `<fog enabled(true)>` (`<color>`, `<near-z>`, `<far-z>`). |
| `NullObject` | `nullobj` | `NullObjectElementTypeImpl` | Transform + visual effects (mis. parenting/transform script); saat `serialize` ikut menulis attr `type` dari `cameraProperties`, saat `unserializeElement` hanya baca atribut & child umum. |

---

## 3. Atribut & Child Tag Umum Semua Layer (Observasi)

Diparsing oleh `SceneElementKt.unserializeBaseSceneElement` dan `SceneElementKt.unserializeCommonChildTag`.

### Atribut Umum Layer

| Atribut | Tipe | Default | Keterangan |
| :--- | :--- | :--- | :--- |
| `startTime`, `endTime` | int (ms) | wajib | Rentang aktif layer pada timeline scene induk. |
| `id` | long | `0` | ID unik layer (dirujuk oleh atribut `parent`). |
| `parent` | long? | `null` | ID layer induk untuk hierarki transform. |
| `label` | string | `""` | Nama layer di timeline. |
| `tag` | enum | `ElementTag.NONE` | Warna label/tag editor. |
| `hidden` | bool | `false` | Menyembunyikan layer. |
| `clippingMask` | bool | `false` | Flag clipping mask (legacy/pendamping `blending`). |
| `inTime`, `outTime` | int (ms) | `0`, `Int.MAX_VALUE` | Trim sumber media / nested scene. |
| `loop` | bool | `false` | Pengulangan media/audio. |
| `speed` | float | `1.0` | Diubah menjadi `speedMap` 1 keyframe jika `<speedMap>` tidak hadir. |
| `fillType` | enum | dinamis (lihat bawah) | `none` \| `color` \| `media` \| `gradient` \| `intrinsic`. |
| `fillImage`, `fillVideo` | URI string | kosong | Sumber gambar/video untuk `fillType="media"`. |
| `mediaFillMode` | enum | `stretch` | `TextureCropMode`: `stretch` \| `fit` \| `fill`. |
| `src` | URI string | `Uri.EMPTY` | Sumber utama (terutama untuk `audio`). |
| `blending` | enum | `normal` | 29 mode di `BlendingMode` (lihat Bagian 6). |
| `templatePPId`, `presetId` | string? | `null` | Metadata template/preset. |

**Resolusi default `fillType` jika atribut `fillType` tidak ditulis** (`SceneElementKt.unserializeBaseSceneElement`):
1. Jika `fillVideo` atau `fillImage` terisi → `MEDIA`.
2. Else jika tipe elemen mendukung intrinsic fill (`Drawing`, `Scene`, `Text` — `supportsIntrinsicFill`) → `INTRINSIC`.
3. Else jika tipe elemen `Shape` atau `Text` → `COLOR`.
4. Selain itu → `NONE`.

### Child Tags Umum Layer (`unserializeCommonChildTag`)

- `<transform lockAspectRatio="true" orientation="0" size="1">`:
  - `<location>` (`vec3`, default `0,0,0`)
  - `<pivot>` (`vec2`, default `0,0`)
  - `<scale>` (`vec2`, default `1,1`)
  - `<skew>` (`vec2`, default `0,0`)
  - `<rotation>` (`float` derajat, default `0`)
  - `<opacity>` (`float` `0..1`, default `1`)
- `<fillColor>` (keyable `color`, default `#ffffffff`)
- `<gradient type="linear|radial|sweep" startColor="#ff000000" endColor="#ffffffff" start="0,0" end="1,1"/>` (`GradientFillKt.gradientFillFromXml`)
- `<effect id="..." hidden="false" locallyApplied="false">`:
  - Berisi daftar `<property name="..." type="..." value="..."/>` atau `<property ...><kf .../></property>`
- `<gain>` (keyable `float`, default `1.0`)
- `<speedMap>` (keyable `float`, default `1.0`)
- **Edge decorations** (`EdgeDecorationKt.unserializeKeyableEdgeDecoration`):
  - `<border>`, `<shadow>`, `<glow>`, `<path-stroke>`
  - Attr umum: `direction` (`inside`\|`outside`\|`centered`, default `inside`), `enabled` (`true`), `id` (int, khusus multi-border `> 0`), serta khusus `path-stroke`: `cap`, `join`, `start`, `end`, `end-size` (float, default `1.5`).
  - Child keyable: `<color>`, `<size>`, `<opacity>` (shadow/glow), `<hardness>` (shadow/glow), `<offset>` (`vec2`, shadow).

---

## 4. Format `<path>` pada Custom Shape (Observasi)

Dari `ShapeElementTypeImpl.unserializeElement` & `serialize`:

1. **Bentuk ringkas SVG**: `<path d="M ... C ... Z"/>` — jika atribut `d` tidak kosong, diparsing langsung oleh `CubicBSplineKt.compoundCubicBSplineFromSVGPath(d)` menjadi outline statis.
2. **Bentuk kontur tunggal keyable**: `<path closed="true|false">` berisi daftar `<knot>`:
   - Setiap `<knot>` berisi `<p>` (wajib, `KeyableVector2D`), dan opsional `<in>` / `<out>` (handle kontrol Bezier, `KeyableVector2D`).
3. **Bentuk multi-kontur**: `<path>` berisi daftar `<contour exclude="true|false" closed="true|false">` (masing-masing bisa memakai attr `d` atau daftar `<knot>`). Parser melempar `MalformedSceneException` jika `<contour>` dan `<knot>` dicampur pada level yang sama di dalam `<path>`.

---

## 5. Tipe Nilai `<property>` & Serialisasi Keyable (Observasi)

Dari `UserParameterKt.unserializeUserParameterValue` dan `KeyableSerializerKt`:

- Nilai `type` pada `<property>`: `float`, `int`, `bool`, `uri`, `string` (isi teks elemen), `color` (`#AARRGGBB`), `vec2` (`x,y`), `vec3` (`x,y,z`), `vec4` (`x,y,z,w`), `quat` (`x,y,z,w` atau representasi `QuaternionKt`).
- Setiap tag keyable menerima:
  - Nilai konstan lewat atribut `value="..."`, ATAU
  - Daftar child `<kf t="..." v="..." e="..." s="..."/>` (lihat `re/notes/03-keyframes.md`), DAN opsional child `<animator .../>`.

---

## 6. Daftar 29 `BlendingMode` (Observasi)

Dari `BlendingMode.java`:
`normal`, `multiply`, `screen`, `mask`, `clipping-mask`, `exclude`, `diff`, `exclusion`, `lighten`, `darken`, `lighter-color`, `darker-color`, `color-burn`, `linear-burn`, `color-dodge`, `linear-dodge`, `overlay`, `soft-light`, `hard-light`, `soft-overlay`, `vivid-light`, `linear-light`, `pin-light`, `hue`, `saturation`, `color`, `luminance`, `subtract`, `divide`.

---

## 7. Upgrade Versi Format (`SceneUpgraderKt.upgradeIfNeeded`) (Observasi)

Saat `ffver < 106`, scene di-upgrade berurutan hingga mencapai `106`:
- `< 101` → `101`: bump versi.
- `< 102` → `102`: untuk elemen yang mendukung `intrinsic` fill namun bernilai `NONE`, ubah `fillType` → `INTRINSIC` (rekursif ke nested scene).
- `< 103` → `103`: normalisasi `retime` (`OFF`/`FREEZE`) dan `outTime = endTime - startTime` pada elemen `embedScene`.
- `< 104` → `104`: bump versi.
- `< 105` → `105`: tentukan `precompose` (`FIXED` bila resolusi ≤ 2048×2048 dan ada efek warp di dalamnya; selain itu `DYNAMIC`).
- `< 106` → `106`: set `mediaFillMode = STRETCH` pada elemen lama (catatan: di bytecode terdekompilasi, hasil `SceneKt.copyUpdatingElement` di loop `< 106` tampak tidak di-assign kembali sebelum bump ke `106`; perlu kehati-hatian jika mengimpor proyek lawas `< 106`).

---

## 8. Pseudocode Parser Target (`@web-motion/am-core`) (Inferensi)

```text
function parseScene(xml):
  scene = readSceneAttrs(root, defaults={width:1280, height:720, fps:30, ffver:106, precompose:'dynamicResolution', retime:'freeze'})
  for child of root.children (in document order):
    if child.tag == 'media': scene.media.push(readMedia(child))
    else if child.tag == 'bookmark': scene.bookmarks.push(readBookmark(child))
    else if child.tag in ELEMENT_READERS:
      el = readBaseElement(child)          // common attrs + dynamic fillType fallback
      readTypeSpecificAttrs(child, el)     // e.g. shape.s, text.size/font/align, camera.type, embedScene.link
      for sub of child.children:
        if isTypeSpecificChild(el.type, sub.tag): readTypeSpecificChild(sub, el)
        else: readCommonChild(sub, el)     // transform, fillColor, gradient, effect, gain, speedMap, border/shadow/glow/path-stroke
      scene.elements.push(el)              // preserve bottom-to-top order
  return upgradeIfNeeded(scene)
```

---

## Unknown / Gap

- Skema terperinci isi tag `<animator>` (`AnimatorSerializerKt`) belum diinspeksi; dicatat untuk investigasi lanjutan jika ditemui pada proyek sampel (sampel `prstdap-1182.xml` memiliki 0 tag `<animator>`).
- Format tepat serialisasi `QuaternionKt.toQuaternionOrNull` (urutan komponen `w,x,y,z` vs `x,y,z,w`) perlu dicek saat implementasi efek 3D (`orient` / `quat`).
