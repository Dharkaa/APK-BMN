# SATRIA BMN — Prototipe Lokal

**SATRIA BMN** adalah singkatan dari **Sistem Aset Terintegrasi untuk Registrasi, Inventarisasi, dan Analitik Barang Milik Negara**. Prototipe ini dibuat untuk mendukung Bidang Pembinaan Kejaksaan Negeri Indragiri Hulu dalam menata inventaris, pemeriksaan kondisi, QR Code, dan laporan aset.

> Status: purwarupa lokal. Data awal di aplikasi adalah **data sintetis**, bukan data inventaris Kejari Inhu.

## Versi online

Aplikasi dapat dibuka langsung di **https://dharkaa.github.io/APK-BMN/** (GitHub Pages, HTTPS sehingga kamera HP dapat dipakai untuk memindai QR). Data tetap tersimpan di browser masing-masing perangkat.

## Menjalankan aplikasi secara lokal

1. Buka PowerShell di folder ini.
2. Jalankan `node server.js`.
3. Buka `http://127.0.0.1:8787` pada browser di komputer yang sama.

Server hanya mendengarkan koneksi lokal perangkat. Data yang dimasukkan tersimpan di IndexedDB browser tersebut. Untuk memulai ulang data contoh, buka menu **Jejak aktivitas** lalu pilih **Pulihkan data contoh**.

## Alur uji cepat

1. Buka **Inventaris BMN**, cari aset contoh, kemudian tekan **QR**.
2. Dari menu **Pindai QR**, masukkan `SATRIA:BMN:001` untuk menguji pencarian QR tanpa kamera.
3. Buka **Monitoring kondisi**, pilih **Catat pemeriksaan**, ubah kondisi, lalu simpan. Dashboard dan riwayat akan berubah.
4. Buka **Impor data**, unduh template, isi CSV (pemisah koma maupun titik koma dari Excel berbahasa Indonesia didukung) dengan data yang telah diverifikasi, lalu unggah. Sistem akan memeriksa kolom wajib dan duplikasi `kode_barang + nup` sebelum data valid ditambahkan.
5. Buka **Laporan**, pilih filter, lalu ekspor CSV atau pilih **Cetak / PDF**.

## Yang sudah berfungsi

- Dashboard metrik, distribusi kondisi, lokasi, dan aktivitas.
- Tambah/ubah/cari/filter inventaris.
- Penyimpanan inventaris lokal melalui IndexedDB.
- Penerbitan QR Code offline untuk token internal non-sensitif.
- Pemindaian QR lewat kamera: memakai `BarcodeDetector` bila tersedia, dan pustaka jsQR (dimuat saat dibutuhkan) untuk iPhone/iPad, Firefox, dan Chrome Windows; pencarian token manual tetap tersedia.
- Pencatatan pemeriksaan kondisi dan riwayatnya.
- Impor CSV dengan pratinjau, validasi, serta pencegahan duplikasi. Kolom opsional `pemeriksaan_terakhir` (TTTT-BB-HH) dan `token_qr` menjaga label QR lama tetap berlaku saat data dipindahkan antarperangkat.
- Hapus aset yang salah input (beserta riwayat pemeriksaannya, tercatat di jejak aktivitas).
- Ekspor CSV inventaris, monitoring, dan laporan (aman dari formula injection Excel); hasil ekspor inventaris dapat diimpor ulang sebagai cadangan. Cetak laporan ke PDF melalui browser.
- Jejak aktivitas lokal untuk memperagakan audit trail.

## Batasan prototipe yang penting

- Ini belum merupakan sistem produksi dan **bukan pengganti aplikasi BMN resmi**.
- Akses internal yang terlihat di antarmuka adalah simulasi; belum ada login, RBAC server, enkripsi server, atau sinkronisasi antarperangkat.
- Data hanya berada pada browser/perangkat yang digunakan. Jangan memasukkan data sensitif atau inventaris aktual sebelum lingkungan internal dan prosedur cadangan tersedia.
- Kamera memerlukan HTTPS (atau localhost) serta izin perangkat.
- Belum ada pencadangan otomatis: ekspor CSV inventaris secara berkala sebagai cadangan.

Rencana penerapan produksi, skema data, keamanan, dan langkah replikasi tersedia pada [RANCANGAN-TEKNIS.md](RANCANGAN-TEKNIS.md). Konsep inovasi dan indikator keberhasilan tersedia pada [KONSEP-INOVASI.md](KONSEP-INOVASI.md).

## Pustaka pihak ketiga

- `js/vendor/jsQR.min.js` — jsQR v1.4.0 (Apache-2.0), lisensi di `js/vendor/LICENSE-jsQR.txt`.

## Logo & aset visual

Logo resmi aplikasi ada di folder `assets/`:

- `logo-satria-bmn.png` — logo utama (640×640, latar transparan).
- `logo-256.png` — logo sidebar, kop laporan cetak, dan label QR.
- `favicon-32.png`, `favicon-64.png`, `apple-touch-icon.png` — ikon tab browser dan layar utama HP.

Tema warna antarmuka (navy & emas) mengikuti logo dan diatur lewat variabel CSS di awal `css/app.css`.

## Berkas data

- `data/template-inventaris.csv` — template impor CSV.
- `data/demo-inventaris.json` — contoh data sintetis; jangan diganti dengan data riil di repositori/paket publik.

## Langkah berikutnya sebelum produksi

1. Tetapkan pemilik data, klasifikasi informasi, dan SOP verifikasi inventaris.
2. Validasi serta bersihkan data sumber resmi sebelum impor awal.
3. Implementasikan backend internal, PostgreSQL/SQLite server, login SSO/akun internal, RBAC, HTTPS/VPN, audit log tidak dapat diubah, dan backup teruji.
4. Uji bersama Pengurus Barang, Kasubbag Pembinaan, operator ruangan, dan pimpinan pada satu lokasi pilot.
5. Setelah indikator pilot terpenuhi, kemas konfigurasi satuan kerja agar dapat direplikasi oleh Kejari lain.
