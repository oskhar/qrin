# Spesifikasi transfer proyek lewat QR

QRin memindahkan isi proyek teks dari satu perangkat ke perangkat lain lewat layar dan kamera. Pengirim membuka `kr.html` langsung dari penyimpanan lokal. Penerima membuka `tr.html` lewat Tailscale Serve untuk mendapatkan halaman melalui HTTPS dan meminta izin kamera. Setelah halaman penerima terbuka, pemindaian, pemulihan, dan ekspor dapat berlangsung offline.

## Dua file aplikasi

| File | Perangkat | Fungsi |
| --- | --- | --- |
| `kr.html` | Pengirim | Memilih folder, menerapkan `.gitignore`, menyiapkan data proyek, dan menayangkan QR berulang. |
| `tr.html` | Penerima | Membaca QR secara otomatis, mengumpulkan bagian yang belum diterima, dan mengekspor file dengan struktur folder aslinya. |

Kedua file mandiri. CSS, JavaScript, dan pustaka yang diperlukan dibundel ke dalam HTML masing-masing. Server Tailscale hanya menyediakan halaman penerima. Data proyek tetap berpindah lewat QR dan diproses di perangkat penerima.

## Pemilihan file sumber

- Pengguna memilih folder root proyek melalui pemilih folder browser. Aplikasi mengambil path relatif dari folder tersebut, memakai `/` sebagai pemisah, dan menyimpan nama root untuk ekspor. [Pemilih folder browser](https://developer.mozilla.org/en-US/docs/Web/API/HTMLInputElement/webkitdirectory)
- Terapkan sintaks Git untuk `.gitignore` di root dan subfolder yang dapat dipindai. Pola berlaku relatif terhadap lokasi file aturan. Dalam urutan aturan yang berlaku, kecocokan terakhir menentukan hasil. Negasi `!` dapat memasukkan kembali file jika direktori induknya masih dapat dipindai. Lewati entri metadata `.git` pada semua tingkat. [Aturan pola gitignore](https://git-scm.com/docs/gitignore#_pattern_format)
- Terapkan pengecualian pada semua kandidat, termasuk file yang sudah dilacak Git. Status pelacakan, `.git/info/exclude`, dan konfigurasi ignore global berada di luar cakupan. File `.gitignore` ikut dipindahkan jika lolos aturan.
- Transfer mencakup file biasa dengan UTF-8 valid tanpa byte NUL. File kosong didukung. Pertahankan spasi, tab, karakter Unicode, BOM UTF-8, dan akhir baris LF atau CRLF byte demi byte. Lewati file dengan UTF-8 tidak valid, data yang mengandung NUL, dan symlink yang dapat dikenali oleh browser. Cakupan pemulihan meliputi folder yang berisi file terpilih. [Standar Encoding](https://encoding.spec.whatwg.org/#interface-textdecoder)
- Sebelum memulai, tampilkan jumlah file yang masuk, jumlah yang dilewati menurut alasannya, ukuran data yang sudah dikompresi, jumlah QR, dan estimasi durasi satu putaran. Tampilkan kesalahan jika pemilihan folder gagal, file yang memenuhi kriteria gagal dibaca, atau tidak ada file yang bisa dikirim.

## Pengemasan data

1. Susun dokumen JSON UTF-8 berisi `root` (string) dan `files` (array). Setiap entri `files` berisi `path` (string relatif terhadap root) dan `text` (isi lengkap file sebagai string).
2. Kompres byte JSON sebagai satu aliran gzip. Hitung SHA-256 atas seluruh byte gzip. Digest ini juga menjadi ID transfer.
3. Bagi byte gzip menjadi bagian berukuran 512 byte. Bagian terakhir boleh lebih pendek. Masukkan header dan bagian ke satu segmen QR Byte mode dengan koreksi kesalahan M. Encoder dan decoder harus bekerja dengan byte mentah agar data gzip utuh tanpa Base64. [Kapasitas dan versi QR](https://www.qrcode.com/en/about/version.html)

Contoh dokumen sebelum kompresi

```json
{
  "root": "contoh",
  "files": [
    { "path": "src/index.js", "text": "console.log('Halo');\n" },
    { "path": "README.md", "text": "# Contoh\n" }
  ]
}
```

## Protokol QRN1

Setiap QR membawa header 52 byte diikuti bagian data gzip. Semua bilangan dalam header adalah bilangan bulat 32-bit tanpa tanda dengan urutan byte big-endian.

| Offset byte | Panjang | Nilai |
| --- | --- | --- |
| 0 | 4 | ASCII `QRN1` sebagai penanda versi protokol. |
| 4 | 4 | Indeks bagian, dimulai dari 0. |
| 8 | 4 | Jumlah bagian dalam transfer. |
| 12 | 4 | Panjang total data gzip dalam byte. |
| 16 | 32 | Digest SHA-256 biner dari seluruh data gzip. |
| 48 | 4 | CRC-32/ISO-HDLC dari byte header 0–47 diikuti bagian data. |
| 52 | 1–512 | Bagian data gzip sebagai byte mentah. |

Jumlah bagian harus sama dengan pembulatan ke atas dari panjang gzip dibagi 512. Semua bagian selain yang terakhir harus berukuran tepat 512 byte. Ukuran bagian terakhir adalah panjang gzip dikurangi 512 dikali jumlah bagian sebelumnya. Batas versi awal adalah 4 MiB untuk data gzip (maksimal 8.192 QR) dan 16 MiB untuk JSON hasil dekompresi. Pengirim memeriksa kedua batas sebelum menayangkan QR. Penerima memeriksa batas gzip sebelum menyimpan bagian dan menghentikan dekompresi jika keluaran melampaui batas JSON.

## Penayangan dan pemindaian ulang

- Pengirim menampilkan satu QR setiap saat, dari bagian pertama sampai terakhir, lalu kembali ke bagian pertama. Laju awal 3 QR per detik dapat diturunkan sampai 1 atau dinaikkan sampai 5. Kontrol yang tersedia mencakup mulai, jeda, lanjut, dan putar ulang berdasarkan daftar nomor atau rentang bagian. Nomor di antarmuka dimulai dari 1.
- Penerima meminta izin kamera setelah pengguna memilih **Mulai pindai** dan mengutamakan kamera belakang bila tersedia. Untuk lingkungan yang tidak memberi akses kamera dari `file://`, jalankan HTML dari localhost atau HTTPS sesuai dukungan browser. Kedua file tetap memuat seluruh dependensinya sendiri. [Akses kamera dan konteks aman](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)
- QR valid pertama menetapkan transfer aktif. Penerima memeriksa penanda versi, indeks, jumlah, ukuran dan CRC sebelum menyimpan data. Bagian dapat diterima dalam urutan apa pun. Duplikat identik dan QR dari transfer lain dilewati. Jika dua bagian valid untuk indeks yang sama memiliki isi berbeda, hapus indeks itu dari bagian yang terkumpul agar bisa dipindai ulang.
- Tampilkan jumlah bagian unik yang diterima dan daftar nomor atau rentang yang masih kurang. Kamera terus memindai sampai lengkap atau pengguna menjeda. Bagian yang sudah terbaca tetap tersimpan di tab ketika pemindaian dijeda. Memuat ulang tab atau memilih **Reset** memulai sesi baru. Hentikan kamera saat pengguna menjeda atau mengakhiri pemindaian.
- Saat semua indeks tersedia, gabungkan sesuai urutan, cek panjang gzip dan SHA-256, lalu dekompresi. Jika verifikasi akhir gagal, tampilkan penyebabnya dan sediakan **Pindai ulang** untuk memulai sesi bersih. Setelah verifikasi berhasil, hentikan kamera dan siapkan ekspor.

Sebagai ilustrasi, proyek berukuran 60 KiB setelah kompresi memerlukan 120 QR. Dengan laju 3 QR per detik, satu putaran tayang berlangsung sekitar 40 detik. Waktu sampai lengkap bergantung pada bagian yang terlewat dan putaran pemulihannya.

## Pemulihan struktur folder

- Penerima memvalidasi dokumen JSON dan semua path sebelum mengizinkan ekspor. `root` harus satu nama folder. Tolak path absolut, awalan drive, backslash, segmen kosong, `.`, `..`, karakter NUL, path ganda, entri metadata `.git`, dan konflik file dengan direktori. Tampilkan nama dan isi hasil scan sebagai data.
- Ekspor utama menghasilkan ZIP yang berisi folder root dan file di bawah path aslinya. Tulis setiap isi file sebagai UTF-8 tanpa mengubah akhir baris atau BOM. Pemulihan selesai setelah pengguna menyimpan ZIP dan mengekstraknya.
- Jika browser menyediakan akses tulis folder, sediakan **Simpan ke folder**. Buat folder root baru di dalam folder tujuan. Jika folder root sudah ada, minta pengguna memilih lokasi lain. Jika penulisan gagal, tampilkan path yang gagal serta lokasi hasil parsial, dan pertahankan opsi unduh ZIP. [API pemilih folder](https://developer.mozilla.org/en-US/docs/Web/API/Window/showDirectoryPicker)

## Kriteria penerimaan

- Dua file HTML dapat dijalankan secara mandiri. Uji transfer dengan dua perangkat dan jaringan dinonaktifkan selama sesi pemindaian.
- Aturan `.gitignore` root dan bertingkat, negasi, direktori induk yang dikecualikan, file terlacak yang cocok dengan pola ignore, dan direktori `.git` menghasilkan daftar file yang sesuai spesifikasi.
- Mulai memindai di tengah urutan. Sisakan beberapa bagian pada putaran pertama, pindai duplikat, lalu lengkapi bagian yang kurang pada putaran berikutnya. Uji juga penayangan ulang hanya untuk rentang yang diminta. Penghitungan selesai ketika semua indeks unik tersedia.
- QR yang gagal CRC, QR milik transfer lain, dan QR dengan ukuran yang tidak cocok tidak menambah progres. Data gabungan yang gagal SHA-256 tidak dapat diekspor.
- ZIP yang diekstrak memulihkan nama, path, dan byte file sumber yang dipilih, termasuk file kosong, karakter Unicode, BOM, dan CRLF. Arsip dengan path keluar dari root atau konflik file dan folder ditolak sebelum ekspor.
- Jika izin kamera ditolak, aplikasi menampilkan langkah yang sesuai untuk mencoba ulang. Jika perangkat tidak mendukung penyimpanan langsung ke folder, unduhan ZIP tetap tersedia.
