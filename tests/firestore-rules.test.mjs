// Uji aturan keamanan Firestore SATRIA BMN terhadap Firebase Emulator.
// Jalankan: lihat tests/README.md
import { readFileSync } from "node:fs";
import { test, before, after } from "node:test";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp, collection, getDocs } from "firebase/firestore";

const CODE = "KODE-UJI-RAHASIA-123";
const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8")
  .replace('return "GANTI-DENGAN-KODE-RAHASIA"; }', `return "${CODE}"; }`);
let env;
const ADMIN = { uid: "u-admin", nip: "198001012005011001", name: "Admin Satu" };
const OP = { uid: "u-op", nip: "199002022015021002", name: "Operator Dua" };
const PERIKSA = { uid: "u-periksa", nip: "199103032016031003", name: "Pemeriksa Tiga" };
const PIMPINAN = { uid: "u-pimpinan", nip: "197504042000041004", name: "Pimpinan Empat" };
const db = (u) => env.authenticatedContext(u.uid).firestore();
const ref = (u) => ({ nip: u.nip, name: u.name });

function employee(u, role, by, extra = {}) {
  return { nip: u.nip, name: u.name, position: "Staf", unit: "Pembinaan", role, active: true, uid: u.uid,
    createdAt: serverTimestamp(), createdBy: ref(by), updatedAt: serverTimestamp(), updatedBy: ref(by), ...extra };
}
function account(u, role, extra = {}) {
  return { nip: u.nip, name: u.name, role, active: true, mustChangePassword: false, ...extra };
}
function asset(by, extra = {}) {
  return { code: "3.10.01.01.001", register: "0001", name: "Laptop", category: "TI", brand: "-", serialNumber: "-",
    acquisitionYear: 2024, acquiredValue: 1000, location: "Ruang TU", responsible: "-", condition: "Baik",
    status: "Aktif", lastInspection: "", notes: "", qrToken: "SATRIA:ABC", holder: null, holderSince: null,
    handoverId: null, verifiedAt: null, createdBy: ref(by), createdAt: serverTimestamp(),
    updatedBy: ref(by), updatedAt: serverTimestamp(), auditId: "a1", ...extra };
}
const audit = (by, assetId, action = "uji") => ({ action, detail: "uji", assetId, actor: ref(by), createdAt: serverTimestamp() });

async function setupAdmin(code = CODE) {
  const d = db(ADMIN); const b = writeBatch(d);
  b.set(doc(d, "config/setup"), { code, uid: ADMIN.uid, createdAt: serverTimestamp() });
  b.set(doc(d, "config/public"), { setupDone: true, organization: "Kejari Uji" });
  b.set(doc(d, `employees/${ADMIN.nip}`), employee(ADMIN, "admin", ADMIN));
  b.set(doc(d, `accounts/${ADMIN.uid}`), account(ADMIN, "admin"));
  b.set(doc(d, `logins/${ADMIN.nip}`), { email: "a@x.test" });
  return b.commit();
}
async function adminAdds(u, role) {
  const d = db(ADMIN); const b = writeBatch(d);
  b.set(doc(d, `employees/${u.nip}`), employee(u, role, ADMIN));
  b.set(doc(d, `accounts/${u.uid}`), account(u, role, { mustChangePassword: true }));
  b.set(doc(d, `logins/${u.nip}`), { email: `${u.uid}@x.test` });
  return b.commit();
}
async function createAsset(u, id, extra = {}, auditId = `c-${id}`) {
  const d = db(u); const b = writeBatch(d);
  b.set(doc(d, `assets/${id}`), asset(u, { auditId, ...extra }));
  b.set(doc(d, `audit/${auditId}`), audit(u, id));
  return b.commit();
}

before(async () => {
  env = await initializeTestEnvironment({ projectId: "demo-satria", firestore: { rules, host: "127.0.0.1", port: 8080 } });
  await env.clearFirestore();
});
after(async () => { await env.cleanup(); });

test("setup admin: kode salah ditolak, kode benar berhasil, setup kedua ditolak", async () => {
  await assertFails(setupAdmin("kode-salah-tebakan"));
  await assertSucceeds(setupAdmin());
  const evil = { uid: "u-evil", nip: "200001012020011999", name: "Penyusup" };
  const d = db(evil); const b = writeBatch(d);
  b.set(doc(d, "config/setup"), { code: CODE, uid: evil.uid, createdAt: serverTimestamp() });
  b.set(doc(d, `employees/${evil.nip}`), employee(evil, "admin", evil));
  b.set(doc(d, `accounts/${evil.uid}`), account(evil, "admin"));
  await assertFails(b.commit());
});

test("pengunjung tanpa login: hanya bisa baca config/public dan logins/{nip}", async () => {
  const anon = env.unauthenticatedContext().firestore();
  await assertSucceeds(getDoc(doc(anon, "config/public")));
  await assertSucceeds(getDoc(doc(anon, `logins/${ADMIN.nip}`)));
  await assertFails(getDocs(collection(anon, "logins")));
  await assertFails(getDoc(doc(anon, "config/setup")));
  await assertFails(getDoc(doc(anon, `employees/${ADMIN.nip}`)));
  await assertFails(getDocs(collection(anon, "assets")));
});

test("admin mendaftarkan pegawai; non-admin tidak bisa", async () => {
  await assertSucceeds(adminAdds(OP, "operator"));
  await assertSucceeds(adminAdds(PERIKSA, "pemeriksa"));
  await assertSucceeds(adminAdds(PIMPINAN, "pimpinan"));
  const x = { uid: "u-x", nip: "200202022022021111", name: "Palsu" };
  const d = db(OP); const b = writeBatch(d);
  b.set(doc(d, `employees/${x.nip}`), employee(x, "admin", OP));
  b.set(doc(d, `accounts/${x.uid}`), account(x, "admin"));
  await assertFails(b.commit());
  await assertFails(updateDoc(doc(db(OP), `accounts/${OP.uid}`), { role: "admin" }));
  await assertFails(getDoc(doc(db(OP), `accounts/${ADMIN.uid}`)));
});

test("pegawai boleh mematikan tanda wajib-ganti-password miliknya saja", async () => {
  await assertSucceeds(updateDoc(doc(db(OP), `accounts/${OP.uid}`), { mustChangePassword: false }));
  await assertFails(updateDoc(doc(db(OP), `accounts/${PERIKSA.uid}`), { mustChangePassword: false }));
});

test("admin tidak bisa menonaktifkan / menurunkan peran dirinya sendiri", async () => {
  await assertFails(updateDoc(doc(db(ADMIN), `employees/${ADMIN.nip}`), { active: false, updatedAt: serverTimestamp(), updatedBy: ref(ADMIN) }));
  await assertFails(updateDoc(doc(db(ADMIN), `accounts/${ADMIN.uid}`), { role: "operator" }));
});

test("operator menambah aset: wajib audit, pelaku & waktu tidak bisa dipalsukan", async () => {
  await assertSucceeds(createAsset(OP, "as1"));
  // tanpa catatan audit
  await assertFails(setDoc(doc(db(OP), "assets/as2"), asset(OP, { auditId: "tidak-ada" })));
  // mengaku sebagai admin
  const d = db(OP); let b = writeBatch(d);
  b.set(doc(d, "assets/as3"), asset(OP, { createdBy: ref(ADMIN), auditId: "c-as3" }));
  b.set(doc(d, "audit/c-as3"), audit(OP, "as3"));
  await assertFails(b.commit());
  // tanggal dibuat dipalsukan
  b = writeBatch(d);
  b.set(doc(d, "assets/as4"), asset(OP, { createdAt: new Date("2020-01-01"), auditId: "c-as4" }));
  b.set(doc(d, "audit/c-as4"), audit(OP, "as4"));
  await assertFails(b.commit());
  // memakai ulang id audit lama
  await assertFails(createAsset(OP, "as5", {}, "c-as1"));
});

test("pemegang barang: wajib serah terima & harus pegawai aktif", async () => {
  const d = db(OP);
  // ganti pemegang tanpa catatan serah terima
  let b = writeBatch(d);
  b.update(doc(d, "assets/as1"), { holder: ref(PERIKSA), holderSince: serverTimestamp(), updatedBy: ref(OP), updatedAt: serverTimestamp(), auditId: "h1" });
  b.set(doc(d, "audit/h1"), audit(OP, "as1"));
  await assertFails(b.commit());
  // dengan serah terima
  b = writeBatch(d);
  b.set(doc(d, "assets/as1/handovers/st1"), { from: null, to: ref(PERIKSA), date: "2026-12-14", note: "", by: ref(OP), createdAt: serverTimestamp() });
  b.update(doc(d, "assets/as1"), { holder: ref(PERIKSA), holderSince: serverTimestamp(), handoverId: "st1", updatedBy: ref(OP), updatedAt: serverTimestamp(), auditId: "h2" });
  b.set(doc(d, "audit/h2"), audit(OP, "as1"));
  await assertSucceeds(b.commit());
  // nama pemegang tidak sesuai data pegawai
  b = writeBatch(d);
  const fake = { nip: PIMPINAN.nip, name: "Nama Karangan" };
  b.set(doc(d, "assets/as1/handovers/st2"), { from: ref(PERIKSA), to: fake, date: "2026-12-14", note: "", by: ref(OP), createdAt: serverTimestamp() });
  b.update(doc(d, "assets/as1"), { holder: fake, holderSince: serverTimestamp(), handoverId: "st2", updatedBy: ref(OP), updatedAt: serverTimestamp(), auditId: "h3" });
  b.set(doc(d, "audit/h3"), audit(OP, "as1"));
  await assertFails(b.commit());
  // riwayat serah terima tidak bisa diubah
  await assertFails(updateDoc(doc(d, "assets/as1/handovers/st1"), { note: "diubah" }));
});

test("pemeriksa hanya boleh mengubah kondisi; pimpinan hanya membaca", async () => {
  const d = db(PERIKSA); let b = writeBatch(d);
  b.set(doc(d, "assets/as1/inspections/i1"), { condition: "Rusak Ringan", date: "2026-12-14", inspector: ref(PERIKSA), note: "", recommendation: "", createdAt: serverTimestamp() });
  b.update(doc(d, "assets/as1"), { condition: "Rusak Ringan", lastInspection: "2026-12-14", updatedBy: ref(PERIKSA), updatedAt: serverTimestamp(), auditId: "p1" });
  b.set(doc(d, "audit/p1"), audit(PERIKSA, "as1"));
  await assertSucceeds(b.commit());
  b = writeBatch(d);
  b.update(doc(d, "assets/as1"), { name: "Diganti pemeriksa", updatedBy: ref(PERIKSA), updatedAt: serverTimestamp(), auditId: "p2" });
  b.set(doc(d, "audit/p2"), audit(PERIKSA, "as1"));
  await assertFails(b.commit());
  await assertFails(createAsset(PERIKSA, "as9"));
  await assertSucceeds(getDoc(doc(db(PIMPINAN), "assets/as1")));
  await assertFails(createAsset(PIMPINAN, "as10"));
  await assertSucceeds(getDocs(collection(db(PIMPINAN), "audit")));
  await assertFails(getDocs(collection(db(PERIKSA), "audit")));
});

test("jejak audit tidak bisa diubah atau dihapus, bahkan oleh admin", async () => {
  await assertFails(updateDoc(doc(db(ADMIN), "audit/h2"), { detail: "dihapus jejaknya" }));
  await assertFails(deleteDoc(doc(db(ADMIN), "audit/h2")));
});

test("hapus aset: hanya admin, wajib audit", async () => {
  await assertFails(deleteDoc(doc(db(OP), "assets/as1")));
  await assertFails(deleteDoc(doc(db(ADMIN), "assets/as1")));
  const d = db(ADMIN); const b = writeBatch(d);
  b.delete(doc(d, "assets/as1"));
  b.set(doc(d, "audit/hapus_as1"), audit(ADMIN, "as1", "Aset dihapus"));
  await assertSucceeds(b.commit());
});

test("pegawai dinonaktifkan langsung kehilangan semua akses", async () => {
  const d = db(ADMIN); const b = writeBatch(d);
  b.update(doc(d, `employees/${OP.nip}`), { active: false, updatedAt: serverTimestamp(), updatedBy: ref(ADMIN) });
  b.update(doc(d, `accounts/${OP.uid}`), { active: false });
  await assertSucceeds(b.commit());
  await assertFails(getDocs(collection(db(OP), "assets")));
  await assertFails(createAsset(OP, "as11"));
});
