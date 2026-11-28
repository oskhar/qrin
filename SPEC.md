# Catatan eksperimen QR animasi

Eksperimen ini melihat pengaruh laju tayang terhadap jumlah bingkai QR yang dapat dibaca kamera. Halaman [penayang](kr.html) menampilkan bingkai secara siklik, dan halaman [pemindai](tr.html) menunjukkan progres berdasarkan nomor yang berhasil dibaca.

## Variabel yang diamati

| Variabel | Cara mengamati |
| --- | --- |
| Laju tayang | Bandingkan 1, 3, dan 5 QR per detik dengan kamera dan posisi yang sama. |
| Titik mulai | Mulai memindai setelah beberapa bingkai pertama sudah lewat. |
| Jarak dan sudut | Ubah satu faktor tiap percobaan dan catat bagian yang terlewat. |
| Pengulangan | Amati apakah bagian yang sempat terlewat terbaca pada putaran berikutnya. |

## Skenario pemindaian

- Mulai di tengah urutan dan catat progres setelah satu putaran.
- Jeda pemindaian, lanjutkan dengan bingkai yang sama, lalu periksa bahwa bingkai duplikat hanya dihitung sekali.
- Sengaja lewatkan beberapa bingkai, kemudian tayangkan ulang nomor yang ditunjukkan pemindai.
- Ulangi skenario pada laju berbeda dan bandingkan durasi sampai progres mencapai 100%.

Kedua halaman berisi dependensinya sendiri. Akses kamera pada halaman pemindai mengikuti izin dan dukungan konteks aman di browser.
