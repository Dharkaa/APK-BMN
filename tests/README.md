# Pengujian SATRIA BMN dengan Firebase Emulator

Folder ini hanya untuk pengujian; aplikasi tidak membutuhkannya. Perlu Node.js 20+ dan Java 21+ (dipakai Firebase Emulator).

## Uji aturan keamanan Firestore (otomatis)

```bash
cd tests
npm install
npm test
```

Perintah di atas menyalakan emulator Firestore sementara lalu menjalankan 11 skenario di `firestore-rules.test.mjs`, antara lain: setup admin hanya sekali dengan kode benar, pegawai non-admin tidak dapat mendaftarkan pegawai, catatan audit wajib dan tidak bisa dipalsukan/diubah, pergantian pemegang wajib disertai catatan serah terima, pemeriksa hanya dapat mengubah kondisi, pimpinan hanya membaca, dan akun nonaktif kehilangan akses. Kode setup diganti otomatis di memori saat pengujian — berkas `firestore.rules` tidak diubah.

## Mencoba aplikasi dengan emulator (manual)

1. **Sementara** ganti `GANTI-DENGAN-KODE-RAHASIA` di `firestore.rules` dengan kode uji (minimal 12 karakter). **Jangan di-commit**; kembalikan setelah selesai dengan `git checkout firestore.rules`.
2. Terminal 1: `cd tests && npm run emulator`
3. Terminal 2 (folder utama): `node server.js`
4. Buka `http://127.0.0.1:8787/?emulator=1`. Muncul layar *Setup admin pertama*; masukkan kode uji dari langkah 1.

Parameter `?emulator=1` hanya berlaku di `localhost`/`127.0.0.1`. Data emulator hilang saat emulator dimatikan.
