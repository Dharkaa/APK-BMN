# Panduan Mengaktifkan Login Pegawai & Database (Firebase)

Selama `js/firebase-config.js` berisi `null`, SATRIA BMN berjalan dalam **mode prototipe lokal** (tanpa login, data hanya di browser). Panduan ini mengaktifkan **mode database terpusat**:

- Pegawai masuk dengan **NIP + password**. Akun dibuat oleh admin; pegawai mengaktifkannya dengan **kode aktivasi sekali pakai** lalu membuat password sendiri.
- Setiap aset mencatat **pemegang barang** (beserta riwayat serah terima) dan **siapa yang menginput/mengubah terakhir**.
- Data tersimpan di **Cloud Firestore region Jakarta (`asia-southeast2`)**, dijaga oleh aturan keamanan `firestore.rules`.

> ⚠️ Repositori ini **publik**. Jangan pernah meng-commit data pegawai, data inventaris riil, atau **kode setup** ke repositori. Konfigurasi web Firebase (`apiKey`, `projectId`, dst.) memang bersifat publik dan aman di-commit.

## Peran pengguna

| Peran | Hak akses |
| --- | --- |
| **Admin** | Semua fitur: kelola pegawai, tambah/ubah/impor/hapus aset, serah terima, pemeriksaan, jejak aktivitas. |
| **Operator BMN** | Tambah/ubah/impor aset, serah terima, pemeriksaan, melihat jejak aktivitas. |
| **Pemeriksa** | Melihat aset dan mencatat pemeriksaan kondisi. |
| **Pimpinan** | Hanya melihat: dashboard, inventaris, laporan, jejak aktivitas. |

Hak akses ditegakkan di **server** (aturan Firestore), bukan hanya disembunyikan di tampilan.

## 1. Buat proyek Firebase

1. Buka <https://console.firebase.google.com> dengan akun Google dinas/pengelola.
2. **Create a project** → beri nama, misalnya `satria-bmn-kejari-inhu`. Google Analytics boleh dimatikan.
3. Paket **Spark (gratis)** sudah cukup untuk memulai (lihat bagian *Biaya*).

## 2. Aktifkan login Email/Password

1. Menu **Build → Authentication → Get started**.
2. Tab **Sign-in method** → **Email/Password** → aktifkan (*Enable*) bagian pertama saja → **Save**.
3. Tab **Settings → Authorized domains** → **Add domain** → `dharkaa.github.io` (atau domain tempat aplikasi di-hosting).

Catatan: aplikasi membuat alamat email teknis acak untuk setiap pegawai (pegawai tidak perlu email). NIP dan nama **tidak** disimpan di Firebase Authentication; keduanya hanya disimpan di Firestore (Jakarta).

## 3. Buat database Firestore di Jakarta

1. Menu **Build → Firestore Database → Create database**.
2. **Location: `asia-southeast2 (Jakarta)`**. Lokasi tidak dapat diubah setelah dibuat — pastikan benar.
3. Pilih **Start in production mode** → **Create**.

## 4. Pasang aturan keamanan + kode setup

1. Buka tab **Rules** pada Firestore.
2. Hapus isi bawaan, lalu salin **seluruh** isi berkas [`firestore.rules`](firestore.rules) dari repositori ini.
3. Cari baris:
   ```
   function kodeSetup() { return "GANTI-DENGAN-KODE-RAHASIA"; }
   ```
   Ganti `GANTI-DENGAN-KODE-RAHASIA` dengan **kode rahasia Anda sendiri** (minimal 12 karakter, misalnya kombinasi huruf, angka, dan tanda hubung). **Ubah hanya di Firebase Console**, jangan di repositori.
4. Klik **Publish**.

Kode setup hanya dipakai **sekali** untuk membuat akun admin pertama. Setelah setup selesai, aturan otomatis menolak setup ulang.

## 5. Daftarkan aplikasi web & isi konfigurasi

1. **Project settings** (ikon roda gigi) → **General → Your apps** → ikon **Web (`</>`)**.
2. Beri nama `SATRIA BMN Web`, tidak perlu mencentang Firebase Hosting → **Register app**.
3. Salin nilai konfigurasi ke `js/firebase-config.js`, contoh:
   ```js
   window.SATRIA_FIREBASE = {
     apiKey: "AIza...",
     authDomain: "satria-bmn-kejari-inhu.firebaseapp.com",
     projectId: "satria-bmn-kejari-inhu",
     appId: "1:1234567890:web:abcdef"
   };
   ```
4. Commit dan push perubahan berkas tersebut. GitHub Pages akan memperbarui situs dalam 1–2 menit.

## 6. Setup admin pertama

1. Buka situs (mis. <https://dharkaa.github.io/APK-BMN/>). Karena database masih kosong, muncul layar **Setup admin pertama**.
2. Isi kode setup (langkah 4), nama satuan kerja, NIP, nama, jabatan, dan password admin → **Buat akun admin**.

## 7. Daftarkan pegawai

1. Masuk sebagai admin → menu **Pegawai & akses** → **+ Daftarkan pegawai**.
2. Isi NIP, nama, jabatan, bidang, dan **peran** → simpan.
3. Sistem menampilkan **kode aktivasi** (hanya sekali). Serahkan **langsung** kepada pegawai yang bersangkutan.
4. Pegawai membuka situs, masuk dengan **NIP** dan **kode aktivasi** sebagai password, lalu diwajibkan membuat password baru.

Pegawai lupa password → admin menekan **Kode baru** pada baris pegawai; password lama langsung tidak berlaku.
Pegawai pindah/pensiun → **Ubah** → Status **Nonaktif**. Riwayat yang pernah ia catat tetap tersimpan.

## 8. Pengamanan tambahan (disarankan)

- **Batasi API key ke domain aplikasi**: Google Cloud Console → *APIs & Services → Credentials* → kunci *Browser key (auto created by Firebase)* → *Application restrictions: Websites* → tambahkan `https://dharkaa.github.io/*`.
- Jangan menonaktifkan *User account creation* di pengaturan Authentication: fitur itu dipakai admin untuk membuat akun pegawai. Akun Auth yang dibuat orang lain tanpa melalui admin **tidak** mendapat akses data apa pun karena aturan Firestore mewajibkan dokumen akun yang dibuat admin. Akun seperti itu dapat dihapus dari menu *Authentication → Users*.
- Sesi otomatis berakhir saat tab browser ditutup, dan setelah 30 menit tidak aktif.
- Lakukan **Ekspor CSV** inventaris secara berkala sebagai cadangan (paket Spark tidak menyediakan backup terkelola).

## Biaya (paket Spark gratis)

Kuota harian Firestore gratis: sekitar 50.000 baca, 20.000 tulis. Setiap kali pegawai login, aplikasi membaca seluruh daftar aset sekali (1 baca per aset), lalu hanya perubahan yang dikirim. Contoh: 1.500 aset × 20 login/hari ≈ 30.000 baca — masih di dalam kuota. Bila kelak pindah ke paket Blaze, pasang **budget alert** di Google Cloud Billing.

## Residensi data & privasi

- Data aset, pegawai (NIP, nama, jabatan), riwayat, dan jejak aktivitas tersimpan di Firestore **region Jakarta**.
- Firebase Authentication (layanan global) hanya menyimpan email teknis acak dan hash password — tanpa NIP/nama.
- NIP adalah data pribadi (UU 27/2022 tentang Pelindungan Data Pribadi): batasi admin seperlunya, dan jangan membagikan ekspor data pegawai.

## Mengatasi masalah

| Pesan | Penyebab & solusi |
| --- | --- |
| *Kode setup salah, belum diganti di aturan Firestore, atau setup sudah pernah dilakukan* | Periksa langkah 4 (kode di Console, minimal 12 karakter, sudah *Publish*). |
| *Login email/password belum diaktifkan di Firebase Console* | Ulangi langkah 2. |
| *Tidak dapat terhubung ke server* | Koneksi internet, atau `projectId` di `js/firebase-config.js` salah. |
| *Anda tidak memiliki izin untuk tindakan ini* | Peran akun tidak mengizinkan tindakan tersebut, atau aturan Firestore belum diperbarui ke versi terbaru repositori. |
| *Akun Anda tidak aktif* | Akun dinonaktifkan atau sudah diganti kode baru; minta admin menerbitkan kode aktivasi baru. |

## Pengujian tanpa proyek Firebase (emulator)

Lihat [tests/README.md](tests/README.md) untuk menjalankan Firebase Emulator dan uji aturan keamanan di komputer sendiri.
