# QRin Lab

QRin Lab adalah eksperimen browser untuk mengamati bagaimana kamera membaca QR yang berganti dari satu bingkai ke bingkai berikutnya. Ubah laju tayang, mulai pemindaian di tengah putaran, dan lihat bagian mana yang perlu ditampilkan ulang.

## Coba di browser

1. Buka [kr.html](kr.html) di browser desktop. Pilih folder kecil berisi beberapa file teks sebagai bahan uji.
2. Buka [tr.html](tr.html) versi terbaru pada perangkat berkamera. Klik **Mulai pindai** dan izinkan akses kamera. Gunakan HTTPS atau localhost jika browser membatasi kamera dari file lokal.
3. Klik **Layar penuh** pada perangkat pertama dan arahkan kamera hingga QR memenuhi bingkai. Pilih **Mulai tayang** untuk tetap melihat kontrol pengirim.
4. Jika ada bagian yang terlewat, pilih **Tampilkan QR** di penerima. Di pengirim, pilih **Pindai QR daftar bagian** dan arahkan kamera ke QR itu. Kolom **Tayang ulang bagian tertentu** terisi otomatis. Pilih **Putar ulang** untuk menayangkan bagian yang diminta. Jika perlu, salin daftar nomor dari penerima dan masukkan secara manual.

## Mode pengiriman

- **Tempel teks** menerima catatan atau log error langsung. Tempel teks di pengirim dan pilih **Mulai tayang**. Setelah dipindai, penerima menampilkan teks untuk dipilih sebagian atau disalin lewat **Salin semua**.
- **Folder · File teks saja** mengirim file teks UTF-8 melalui QR. Untuk sumber .java, KR juga mengenali UTF-16 dan encoding lama seperti Windows-1252 serta mempertahankan byte asli.
- **Folder · Lengkap + unduh ZIP** menyertakan gambar dan file biner lain. Unduh proyek langsung dari [kr.html](kr.html), atau kirim via QR ke [tr.html](tr.html) lalu unduh di perangkat penerima. ZIP di pengirim tetap tersedia jika total isi file melebihi batas transfer QR sebesar 100 MiB.

Mode folder menerapkan aturan `.gitignore` dan mempertahankan struktur folder proyek.

Jika file hilang, buka DevTools → Console, pilih ulang folder, lalu filter dengan `[KR]`. Periksa juga nama folder induk yang dilewati karena .gitignore. Untuk laporan issue, salin pesan terkait termasuk penyebab dan stack jika ada. Samarkan nama proyek dan jalur sensitif sebelum membagikannya.

## Transfer QR cepat

Kepadatan **Cepat** membawa hingga 2.752 byte per QR pada 12 QR/detik. Paket 1 MiB yang sulit dikompresi memerlukan sekitar 573 QR, termasuk QR cadangan, atau sekitar 48 detik per putaran. Penerima bisa selesai lebih awal setelah semua data dipulihkan. Jika kode padat sulit terbaca di kamera, coba layar penuh, turunkan laju, atau pilih **Lebih mudah dipindai** dan reset sesi penerima.

Untuk transfer hingga 100 MiB, gunakan kedua HTML versi terbaru. Untuk 100 MiB data yang sulit dikompresi, satu putaran mode **Cepat** memerlukan sekitar 1 jam 20 menit. Kedua HTML menyertakan semua dependensi untuk memindahkan data dan meminta tayang ulang melalui layar dan kamera secara offline. Penerima terbaru juga bisa membaca QR dari pengirim versi lama.

## Pengembangan

Jalankan dengan Node.js 20 atau lebih baru dan Git.

```sh
npm ci
npm test
npm run build
```

Build menghasilkan dua halaman HTML mandiri. Lihat [catatan eksperimen](SPEC.md) untuk skenario pengamatan.
