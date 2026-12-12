# Overshoot

Overshoot adalah editor animasi berbasis web untuk membuka proyek XML Alight Motion, mengatur gerakan layer lewat keyframe, dan mengekspor hasilnya langsung dari browser.

## Menjalankan editor

Gunakan Node.js 22.12 atau lebih baru, npm, dan browser dengan dukungan WebGL 2.

```sh
git clone https://github.com/kexlyu24/overshoot.git
cd overshoot
npm ci
npm run build
npm run dev
```

Build pertama menyiapkan paket internal yang dipakai editor. Buka alamat lokal yang ditampilkan Vite di terminal. Untuk sesi berikutnya, jalankan `npm run dev` dari folder repo.

## Mencoba proyek pertama

1. Klik **+ New** untuk mulai dari proyek kosong, atau **Open XML** untuk membuka proyek Alight Motion.
2. Jika proyek XML memakai gambar, audio, atau video yang belum terbaca, klik indikator media di bilah atas lalu hubungkan file sumber dari perangkat.
3. Pilih layer di timeline. Geser penanda waktu untuk melihat perubahan antar-keyframe di pratinjau.
4. Buka **Library** untuk menyimpan dan membuka kembali proyek di browser yang sama. Library memakai IndexedDB, sehingga menghapus data situs juga menghapus salinan lokal.
5. Klik **Export**. Pilih **Save PNG** untuk mengambil satu frame atau **Save XML** untuk menyimpan proyek yang bisa diedit lagi. Untuk video, pilih MP4 jika browser mendukung encoder H.264 melalui WebCodecs, atau WebM jika MediaRecorder tersedia.

## Pengembangan

Jalankan perintah berikut dari folder utama repo.

| Perintah | Kegunaan |
| --- | --- |
| `npm test` | Menjalankan rangkaian tes Vitest. |
| `npm test -- apps/web/src/timelineKeyframes.test.ts` | Menjalankan tes khusus keyframe timeline. |
| `npm run typecheck` | Memeriksa tipe TypeScript di seluruh workspace. |
| `npm run build` | Membangun paket inti, renderer, dan aplikasi web secara berurutan. |

Antarmuka editor ada di `apps/web`. Parser XML dan evaluasi keyframe ada di `packages/am-core`, sedangkan renderer WebGL ada di `packages/am-render`. Untuk rincian desain dan arah pengembangan, baca [arsitektur sistem](docs/ARCHITECTURE.md) dan [rencana proyek](docs/PLAN.md).
