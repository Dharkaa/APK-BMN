/*
 * Konfigurasi Firebase SATRIA BMN.
 *
 * Selama nilainya null, aplikasi berjalan dalam MODE LOKAL (data contoh di
 * browser, tanpa login). Setelah proyek Firebase dibuat (lihat
 * PANDUAN-FIREBASE.md), ganti null dengan konfigurasi dari:
 *   Firebase Console → Project settings → General → Your apps → Web app → Config
 *
 * Konfigurasi web ini memang bersifat publik (aman ditaruh di repositori).
 * Keamanan data dijaga oleh firestore.rules, bukan oleh kerahasiaan nilai ini.
 *
 * Contoh:
 * window.SATRIA_FIREBASE = {
 *   apiKey: "AIza...",
 *   authDomain: "satria-bmn-xxxxx.firebaseapp.com",
 *   projectId: "satria-bmn-xxxxx",
 *   appId: "1:1234567890:web:abcdef"
 * };
 */
window.SATRIA_FIREBASE = null;
