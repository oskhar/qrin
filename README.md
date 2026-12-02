# QRin Lab

QRin Lab adalah eksperimen browser untuk mengamati bagaimana kamera membaca QR yang berganti dari satu bingkai ke bingkai berikutnya. Ubah laju tayang, mulai pemindaian di tengah putaran, dan lihat bagian mana yang perlu ditampilkan ulang.

## Coba di browser

1. Buka [kr.html](kr.html) di browser desktop. Pilih folder kecil berisi beberapa file teks sebagai bahan uji.
2. Buka [tr.html](tr.html) versi terbaru pada perangkat berkamera. Klik **Mulai pindai** dan izinkan akses kamera. Gunakan HTTPS atau localhost jika browser membatasi kamera dari file lokal.
3. Klik **Layar penuh** pada perangkat pertama dan arahkan kamera hingga QR memenuhi bingkai. Pilih **Mulai tayang** untuk tetap melihat kontrol pengirim.
4. Perhatikan daftar nomor yang belum terbaca. Coba masukkan beberapa nomor tersebut ke kolom tayang ulang dan lihat progres pemindaian.

## Mode pengiriman

- **Teks saja** mengirim file teks UTF-8 melalui QR.
- **Lengkap + unduh ZIP** menyertakan gambar dan file biner lain. Unduh proyek langsung dari [kr.html](kr.html), atau kirim via QR ke [tr.html](tr.html) lalu unduh di perangkat penerima. ZIP di pengirim tetap tersedia jika data melebihi batas QR (16 MiB sebelum kompresi dan 4 MiB setelah gzip).

Kedua mode menerapkan aturan `.gitignore` dan mempertahankan struktur folder proyek.

## Transfer QR cepat

Kepadatan **Cepat** membawa hingga 2.752 byte per QR pada 12 QR/detik. Paket 1 MiB yang sulit dikompresi memerlukan sekitar 573 QR, termasuk QR cadangan, atau sekitar 48 detik per putaran. Penerima bisa selesai lebih awal setelah semua data dipulihkan. Jika kode padat sulit terbaca di kamera, coba layar penuh, turunkan laju, atau pilih **Lebih mudah dipindai** dan reset sesi penerima.

Kedua HTML menyertakan semua dependensi untuk memindahkan data satu arah melalui layar dan kamera secara offline. Penerima terbaru juga bisa membaca QR dari pengirim versi lama.

## Pengembangan

Jalankan dengan Node.js 20 atau lebih baru dan Git.

```sh
npm ci
npm test
npm run build
```

Build menghasilkan dua halaman HTML mandiri. Lihat [catatan eksperimen](SPEC.md) untuk skenario pengamatan.
