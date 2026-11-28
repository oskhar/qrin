# QRin

QRin memindahkan proyek teks lewat layar dan kamera. Pengirim dapat tetap offline. Perangkat penerima memakai Tailscale untuk membuka halaman HTTPS, lalu memindai langsung dari layar pengirim.

## Kirim proyek

1. Buka [kr.html](kr.html) langsung di browser desktop, misalnya Chrome atau Edge. File HTML ini sudah berisi seluruh dependensinya.
2. Klik **Pilih folder proyek**, lalu pilih direktori yang ingin dijadikan root. QRin menyiapkan file teks UTF-8 yang lolos aturan `.gitignore` dan menampilkan jumlah file, ukuran data, serta perkiraan durasi satu putaran.
3. Setelah perangkat penerima siap, klik **Mulai tayang**. QR berpindah otomatis dan mengulang dari awal setelah mencapai bagian terakhir.

## Terima proyek

1. Di perangkat yang terhubung ke tailnet dan punya akses ke host, buka [QRin Penerima](https://archlinux.tailb95911.ts.net/qrin).
2. Klik **Mulai pindai**, izinkan kamera, lalu arahkan ke layar pengirim. Jika banyak bagian terlewat, turunkan kecepatan di pengirim atau salin daftar bagian yang kurang ke kolom **Tayang ulang bagian tertentu**.
3. Setelah transfer selesai, klik **Unduh ZIP** dan ekstrak arsipnya. Jika browser mendukung penulisan langsung, pilihan **Simpan ke folder** juga muncul. Cukup jeda untuk menghentikan kamera sementara dan mempertahankan progres di tab.

## Pengembangan dan deployment

Jalankan dari direktori QRin dengan Node.js 20 atau lebih baru dan Git.

```sh
npm ci
npm test
npm run build
```

Build memperbarui `kr.html` dan `tr.html` dari direktori `src/`. Protokol, batas data, dan cakupan file dijelaskan di [SPEC.md](SPEC.md).

Di host `archlinux`, layanan pengguna `qrin-receiver.service` menjalankan `serve.mjs` di `127.0.0.1:18788`. Tailscale Serve meneruskan rute `/qrin` ke layanan tersebut. Server membaca `tr.html` dari disk setiap kali diminta, jadi build baru tersedia setelah halaman dimuat ulang. Status layanan dan rute dapat dicek dengan perintah berikut.

```sh
systemctl --user status qrin-receiver.service
tailscale serve status
```
