# Catatan eksperimen QR animasi

Eksperimen ini melihat pengaruh laju tayang terhadap jumlah bingkai QR yang dapat dibaca kamera. Halaman [penayang](kr.html) menampilkan bingkai secara siklik, dan halaman [pemindai](tr.html) menunjukkan progres berdasarkan nomor yang berhasil dibaca.

## Variabel yang diamati

| Variabel | Cara mengamati |
| --- | --- |
| Laju tayang | Bandingkan 5, 12, dan 15 QR per detik dengan kamera dan posisi yang sama. |
| Kepadatan | Bandingkan mode Cepat dan Lebih mudah dipindai pada laju yang sama. |
| Titik mulai | Mulai memindai setelah beberapa bingkai pertama sudah lewat. |
| Jarak dan sudut | Ubah satu faktor tiap percobaan dan catat bagian yang terlewat. |
| Pengulangan | Amati apakah bagian yang sempat terlewat terbaca pada putaran berikutnya. |

## Skenario pemindaian

- Mulai di tengah urutan dan catat progres setelah satu putaran.
- Jeda pemindaian, lanjutkan dengan bingkai yang sama, lalu periksa bahwa bingkai duplikat hanya dihitung sekali.
- Sengaja lewatkan beberapa bingkai, kemudian tayangkan ulang nomor yang ditunjukkan pemindai.
- Ulangi skenario pada laju berbeda dan bandingkan durasi sampai progres mencapai 100%.

## Format transfer QRN2 dan QRN3

- Gzip berisi panjang manifest 32-bit big-endian, manifest JSON UTF-8 dengan nama root, path, dan ukuran file, lalu byte file berurutan. QRN2 dipakai jika paket muat dalam 16 MiB sebelum kompresi dan 4 MiB setelah gzip. QRN3 mendukung total isi file 100 MiB, manifest 16 MiB, dan tambahan 1 MiB untuk overhead kompresi.
- Mode **Tempel teks** memakai manifest `{"kind":"text"}` diikuti teks UTF-8. Setelah verifikasi, penerima menampilkan teks yang bisa disalin.
- Satu QR Byte Mode membawa header 47 byte pada QRN2 dan 49 byte pada QRN3. Header berisi penanda format (4 byte), panjang gzip (4 byte), indeks bingkai (2 byte pada QRN2 atau 4 byte pada QRN3), profil (1 byte), SHA-256 gzip (32 byte), dan CRC-32 atas header sebelum CRC serta potongan data (4 byte). Semua bilangan multibyte memakai big-endian. Profil 0 membawa 1.024 byte dengan koreksi QR tingkat M. Profil 1 membawa 2.752 byte dengan tingkat L.
- Data dibagi dalam kelompok sampai 16 potongan. Setiap kelompok mendapat satu QR paritas per dua potongan data, dibulatkan ke atas, kecuali transfer satu potongan yang langsung ditayangkan berulang. Paritas Reed–Solomon memakai matriks Cauchy di GF(256), sehingga penerima dapat memulihkan kelompok ketika sudah membaca sejumlah bingkai unik yang setara dengan jumlah potongan datanya. Penayang menyelingi kelompok untuk menyebarkan kehilangan beruntun.
- Penerima memverifikasi SHA-256 sebelum mengekspor file dan dapat membaca juga format QRN1. Daftar tayang ulang selalu merujuk pada nomor potongan data mulai dari 1.

Kedua halaman berisi dependensinya sendiri. Akses kamera pada halaman pemindai mengikuti izin dan dukungan konteks aman di browser.
