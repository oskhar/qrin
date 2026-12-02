# QRin Lab

QRin Lab adalah eksperimen browser untuk mengamati bagaimana kamera membaca QR yang berganti dari satu bingkai ke bingkai berikutnya. Ubah laju tayang, mulai pemindaian di tengah putaran, dan lihat bagian mana yang perlu ditampilkan ulang.

## Coba di browser

1. Buka [kr.html](kr.html) di browser desktop. Pilih folder kecil berisi beberapa file teks sebagai bahan uji.
2. Buka [tr.html](tr.html) pada perangkat berkamera lewat HTTPS atau localhost. Klik **Mulai pindai** dan izinkan akses kamera.
3. Klik **Mulai tayang** pada perangkat pertama dan arahkan kamera ke layarnya. Bandingkan hasil ketika laju tayang diubah.
4. Perhatikan daftar nomor yang belum terbaca. Coba masukkan beberapa nomor tersebut ke kolom tayang ulang dan lihat progres pemindaian.

## Mode pengiriman

- **Teks saja** mengirim file teks UTF-8 melalui QR.
- **Lengkap + unduh ZIP** menyertakan gambar dan file biner lain. Unduh proyek langsung dari [kr.html](kr.html), atau kirim via QR ke [tr.html](tr.html) lalu unduh di perangkat penerima. ZIP di pengirim tetap tersedia jika data melebihi batas QR (16 MiB sebelum kompresi dan 4 MiB setelah gzip).

Kedua mode menerapkan aturan `.gitignore` dan mempertahankan struktur folder proyek.

## Pengembangan

Jalankan dengan Node.js 20 atau lebih baru dan Git.

```sh
npm ci
npm test
npm run build
```

Build menghasilkan dua halaman HTML mandiri. Lihat [catatan eksperimen](SPEC.md) untuk skenario pengamatan.
