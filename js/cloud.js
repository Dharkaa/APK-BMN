/*
 * Lapisan data SATRIA BMN berbasis Firebase (Auth + Firestore region Jakarta).
 * API-nya sama dengan js/db.js (mode lokal) ditambah fungsi login, pegawai,
 * pemegang barang, dan serah terima. Keamanan sebenarnya ditegakkan oleh
 * firestore.rules di server; pemeriksaan di sini hanya untuk pesan yang ramah.
 */
import { initializeApp, deleteApp } from "./vendor/firebase/firebase-app.js";
import {
  getAuth, connectAuthEmulator, setPersistence, browserSessionPersistence, inMemoryPersistence,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut as fbSignOut,
  onAuthStateChanged, updatePassword, reauthenticateWithCredential, EmailAuthProvider
} from "./vendor/firebase/firebase-auth.js";
import {
  getFirestore, connectFirestoreEmulator, doc, collection, getDoc, getDocs, onSnapshot,
  runTransaction, writeBatch, serverTimestamp, query, orderBy, limit as limitTo, Timestamp
} from "./vendor/firebase/firebase-firestore.js";

const ROLES = {
  admin: "Admin",
  operator: "Operator BMN",
  pemeriksa: "Pemeriksa",
  pimpinan: "Pimpinan"
};
const PERMISSIONS = {
  manageEmployees: ["admin"],
  manageAssets: ["admin", "operator"],
  deleteAssets: ["admin"],
  inspect: ["admin", "operator", "pemeriksa"],
  viewAudit: ["admin", "operator", "pimpinan"]
};
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

function randomString(length, alphabet) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
}

function activationCode() {
  const raw = randomString(12, CODE_ALPHABET);
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
}

function localToday() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function iso(value) {
  if (!value) return "";
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value.toDate === "function") return value.toDate().toISOString();
  return String(value);
}

function personLabel(person) {
  return person && person.name ? `${person.name} (NIP ${person.nip})` : "Sistem";
}

function friendlyError(error) {
  const code = (error && error.code) || "";
  if (["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found", "auth/invalid-email"].includes(code)) {
    return new Error("NIP atau password salah.");
  }
  if (code === "auth/too-many-requests") return new Error("Terlalu banyak percobaan login. Tunggu beberapa menit lalu coba lagi.");
  if (code === "auth/weak-password") return new Error("Password terlalu lemah. Gunakan minimal 8 karakter.");
  if (code === "auth/requires-recent-login") return new Error("Demi keamanan, keluar lalu masuk kembali sebelum mengganti password.");
  if (code === "auth/network-request-failed" || code === "unavailable") return new Error("Tidak dapat terhubung ke server. Periksa koneksi internet.");
  if (code === "permission-denied") return new Error("Anda tidak memiliki izin untuk tindakan ini.");
  if (code === "auth/operation-not-allowed") return new Error("Login email/password belum diaktifkan di Firebase Console.");
  return error instanceof Error ? error : new Error(String(error));
}

function keyId(code, register) {
  return encodeURIComponent(`${String(code || "").trim()}|${String(register || "").trim()}`.toUpperCase());
}

export function createCloudBackend(config, options = {}) {
  const conditions = window.SATRIA_CONFIG.conditions;
  const statuses = window.SATRIA_CONFIG.statuses;
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  if (options.emulator) {
    connectAuthEmulator(auth, `http://${options.emulator.host}:9099`, { disableWarnings: true });
    connectFirestoreEmulator(db, options.emulator.host, 8080);
  }
  const emailDomain = config.loginEmailDomain || config.authDomain || "satria-bmn.invalid";

  let session = null; // { uid, email, nip, name, role, mustChangePassword }
  let assets = new Map();
  let employees = new Map();
  let assetsReady = null;
  const unsubscribers = [];
  const listeners = new Set();

  const me = () => ({ nip: session.nip, name: session.name });
  const can = (permission) => Boolean(session && (PERMISSIONS[permission] || []).includes(session.role));
  function ensure(permission) {
    if (!can(permission)) throw new Error("Anda tidak memiliki izin untuk tindakan ini.");
  }
  function notify() { listeners.forEach((callback) => { try { callback(); } catch (error) { console.error(error); } }); }

  function mapAsset(snapshot) {
    const data = snapshot.data();
    return {
      ...data,
      id: snapshot.id,
      holder: data.holder || null,
      holderSince: iso(data.holderSince),
      createdAt: iso(data.createdAt),
      updatedAt: iso(data.updatedAt),
      verifiedAt: iso(data.verifiedAt)
    };
  }

  function stopListeners() {
    while (unsubscribers.length) unsubscribers.pop()();
    assets = new Map();
    employees = new Map();
    assetsReady = null;
  }

  function startListeners() {
    stopListeners();
    let resolveReady;
    let rejectReady;
    assetsReady = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
    unsubscribers.push(onSnapshot(collection(db, "assets"), (snapshot) => {
      assets = new Map(snapshot.docs.map((item) => [item.id, mapAsset(item)]));
      resolveReady();
      notify();
    }, (error) => { rejectReady(friendlyError(error)); }));
    unsubscribers.push(onSnapshot(collection(db, "employees"), (snapshot) => {
      employees = new Map(snapshot.docs.map((item) => [item.id, { ...item.data(), createdAt: iso(item.data().createdAt), updatedAt: iso(item.data().updatedAt) }]));
      notify();
    }, () => { /* izin baca pegawai hilang saat akun dinonaktifkan */ }));
  }

  async function loadSession(user) {
    if (!user) { session = null; stopListeners(); return null; }
    const snapshot = await getDoc(doc(db, "accounts", user.uid));
    if (!snapshot.exists() || snapshot.data().active !== true) {
      await fbSignOut(auth);
      session = null;
      stopListeners();
      throw new Error("Akun Anda tidak aktif. Hubungi admin SATRIA BMN.");
    }
    const account = snapshot.data();
    session = { uid: user.uid, email: user.email, nip: account.nip, name: account.name, role: account.role, mustChangePassword: account.mustChangePassword === true };
    startListeners();
    return session;
  }

  async function createAuthUser(password) {
    // Akun Firebase Auth dibuat dari instance terpisah agar sesi admin tidak tergantikan.
    const helper = initializeApp(config, `pembuat-akun-${Date.now()}`);
    const helperAuth = getAuth(helper);
    try {
      if (options.emulator) connectAuthEmulator(helperAuth, `http://${options.emulator.host}:9099`, { disableWarnings: true });
      await setPersistence(helperAuth, inMemoryPersistence);
      const email = `u-${randomString(20, "abcdefghijklmnopqrstuvwxyz0123456789")}@${emailDomain}`;
      const credential = await createUserWithEmailAndPassword(helperAuth, email, password);
      const uid = credential.user.uid;
      await fbSignOut(helperAuth);
      return { uid, email };
    } finally {
      await deleteApp(helper);
    }
  }

  function normalizeAsset(source) {
    const year = Number(source.acquisitionYear);
    return {
      code: String(source.code || "").trim(),
      register: String(source.register || "").trim(),
      name: String(source.name || "").trim(),
      category: String(source.category || "Lainnya").trim() || "Lainnya",
      brand: String(source.brand || "-").trim() || "-",
      serialNumber: String(source.serialNumber || "-").trim() || "-",
      acquisitionYear: Number.isInteger(year) ? year : new Date().getFullYear(),
      acquiredValue: Math.max(0, Number(source.acquiredValue) || 0),
      location: String(source.location || "").trim(),
      responsible: String(source.responsible || "-").trim() || "-",
      condition: conditions.includes(source.condition) ? source.condition : "Baik",
      status: statuses.includes(source.status) ? source.status : "Aktif",
      lastInspection: String(source.lastInspection || ""),
      notes: String(source.notes || "").trim(),
      qrToken: String(source.qrToken || "").trim().toUpperCase() || makeQrToken()
    };
  }

  function makeQrToken() {
    return `SATRIA:${randomString(8, "23456789ABCDEFGHJKLMNPQRSTUVWXYZ")}`;
  }

  function employeeRef(nip) {
    if (!nip) return null;
    const employee = employees.get(nip);
    if (!employee || !employee.active) throw new Error("Pemegang harus pegawai aktif yang terdaftar.");
    return { nip: employee.nip, name: employee.name };
  }

  const samePerson = (a, b) => (a ? a.nip : "") === (b ? b.nip : "");

  async function freshAsset(id) {
    if (assets.has(id)) return assets.get(id);
    const snapshot = await getDoc(doc(db, "assets", id)).catch(() => null);
    return snapshot && snapshot.exists() ? mapAsset(snapshot) : null;
  }

  /*
   * Menulis satu aset (baru atau perubahan) dalam satu transaksi beserta:
   * indeks keunikan kode+NUP, indeks token QR, catatan serah terima bila
   * pemegang berganti, dan catatan audit.
   */
  async function writeAsset(source, { isNew, action, handoverNote, handoverDate, extra }) {
    ensure("manageAssets");
    const id = isNew ? doc(collection(db, "assets")).id : source.id;
    const existing = isNew ? null : await freshAsset(id);
    if (!isNew && !existing) throw new Error("Aset tidak ditemukan.");
    const data = normalizeAsset(source);
    if (!data.code || !data.register || !data.name || !data.location) throw new Error("Kode barang, NUP, nama barang, dan lokasi wajib diisi.");
    if (!/^[0-9A-Z][0-9A-Z $%*+\-.:]{0,24}$/.test(data.qrToken)) throw new Error("Token QR tidak valid.");
    const currentHolder = existing ? existing.holder || null : null;
    // Pemegang lama yang kini nonaktif tetap boleh dipertahankan; hanya pemegang BARU yang wajib aktif.
    const keepHolder = !("holderNip" in source) || (source.holderNip || "") === (currentHolder ? currentHolder.nip : "");
    const holder = keepHolder ? currentHolder : employeeRef(source.holderNip);
    const assetRef = doc(db, "assets", id);
    const auditRef = doc(collection(db, "audit"));
    const newKey = keyId(data.code, data.register);
    const oldKey = existing ? keyId(existing.code, existing.register) : null;

    await runTransaction(db, async (transaction) => {
      const keyRef = doc(db, "keys", newKey);
      const qrRef = doc(db, "qr", data.qrToken);
      const [keySnap, qrSnap] = await Promise.all([transaction.get(keyRef), transaction.get(qrRef)]);
      if (keySnap.exists() && keySnap.data().assetId !== id) throw new Error(`Kombinasi kode barang ${data.code} dan NUP ${data.register} sudah terdaftar.`);
      if (qrSnap.exists() && qrSnap.data().assetId !== id) throw new Error(`Token QR ${data.qrToken} sudah dipakai aset lain.`);

      // Perubahan dikirim sebagai update agar createdAt/createdBy asli tidak tersentuh.
      const record = { ...data, holder, updatedBy: me(), updatedAt: serverTimestamp(), auditId: auditRef.id };
      if (isNew) Object.assign(record, { holderSince: null, handoverId: null, verifiedAt: null, createdBy: me(), createdAt: serverTimestamp() });
      if (!samePerson(existing ? existing.holder : null, holder)) {
        const handoverRef = doc(collection(db, "assets", id, "handovers"));
        transaction.set(handoverRef, {
          from: existing ? existing.holder || null : null,
          to: holder,
          date: handoverDate || localToday(),
          note: String(handoverNote || (isNew ? "Pemegang awal saat aset didaftarkan." : "Diubah melalui formulir aset.")).slice(0, 1000),
          by: me(),
          createdAt: serverTimestamp()
        });
        record.handoverId = handoverRef.id;
        record.holderSince = holder ? serverTimestamp() : null;
      }
      if (isNew) transaction.set(assetRef, record);
      else transaction.update(assetRef, record);
      if (!keySnap.exists()) transaction.set(keyRef, { assetId: id });
      if (oldKey && oldKey !== newKey) transaction.delete(doc(db, "keys", oldKey));
      if (!qrSnap.exists()) transaction.set(qrRef, { assetId: id });
      if (existing && existing.qrToken && existing.qrToken !== data.qrToken) transaction.delete(doc(db, "qr", existing.qrToken));
      transaction.set(auditRef, {
        action: action || (isNew ? "Aset ditambahkan" : "Data aset diperbarui"),
        detail: `${data.name} · ${data.code}/${data.register}${extra ? ` · ${extra}` : ""}`.slice(0, 1000),
        assetId: id,
        actor: me(),
        createdAt: serverTimestamp()
      });
    }).catch((error) => { throw friendlyError(error); });
    // Transaksi tidak langsung muncul di cache listener; ambil versi terbaru agar tampilan tidak tertinggal.
    const latest = await getDoc(assetRef).catch(() => null);
    if (latest && latest.exists()) assets.set(id, mapAsset(latest));
    return { ...data, id, holder };
  }

  const backend = {
    mode: "cloud",
    roles: ROLES,
    can,
    get session() { return session; },
    onChange(callback) { listeners.add(callback); return () => listeners.delete(callback); },

    async initialize() {
      await setPersistence(auth, browserSessionPersistence);
      const publicConfig = await getDoc(doc(db, "config", "public")).catch((error) => { throw friendlyError(error); });
      const setupDone = publicConfig.exists() && publicConfig.data().setupDone === true;
      const user = await new Promise((resolve) => {
        const stop = onAuthStateChanged(auth, (current) => { stop(); resolve(current); });
      });
      let current = null;
      if (user) {
        try { current = await loadSession(user); } catch (error) { current = null; }
      }
      return { setupDone, organization: setupDone ? publicConfig.data().organization || "" : "", session: current };
    },

    async signIn(nip, password) {
      const cleanNip = String(nip || "").replace(/\s+/g, "");
      if (!/^[0-9]{8,20}$/.test(cleanNip)) throw new Error("NIP harus berupa angka (tanpa spasi).");
      let login;
      try { login = await getDoc(doc(db, "logins", cleanNip)); } catch (error) { throw friendlyError(error); }
      if (!login.exists()) throw new Error("NIP atau password salah.");
      try {
        const credential = await signInWithEmailAndPassword(auth, login.data().email, String(password || ""));
        return await loadSession(credential.user);
      } catch (error) { throw friendlyError(error); }
    },

    async signOut() {
      stopListeners();
      session = null;
      await fbSignOut(auth);
    },

    async changePassword(currentPassword, newPassword) {
      if (!session || !auth.currentUser) throw new Error("Sesi berakhir. Silakan masuk kembali.");
      if (String(newPassword).length < 8) throw new Error("Password baru minimal 8 karakter.");
      if (newPassword === currentPassword) throw new Error("Password baru harus berbeda dari password lama / kode aktivasi.");
      try {
        await reauthenticateWithCredential(auth.currentUser, EmailAuthProvider.credential(auth.currentUser.email, currentPassword));
        await updatePassword(auth.currentUser, newPassword);
        if (session.mustChangePassword) {
          const batch = writeBatch(db);
          batch.update(doc(db, "accounts", session.uid), { mustChangePassword: false });
          await batch.commit();
          session.mustChangePassword = false;
        }
      } catch (error) { throw friendlyError(error); }
    },

    async completeSetup({ code, nip, name, position, unit, password, organization }) {
      const cleanNip = String(nip || "").replace(/\s+/g, "");
      if (!/^[0-9]{8,20}$/.test(cleanNip)) throw new Error("NIP harus berupa 8–20 digit angka.");
      if (!String(name || "").trim()) throw new Error("Nama wajib diisi.");
      if (String(password || "").length < 8) throw new Error("Password minimal 8 karakter.");
      const email = `u-${randomString(20, "abcdefghijklmnopqrstuvwxyz0123456789")}@${emailDomain}`;
      let credential;
      try { credential = await createUserWithEmailAndPassword(auth, email, password); } catch (error) { throw friendlyError(error); }
      const uid = credential.user.uid;
      const person = { nip: cleanNip, name: String(name).trim() };
      const batch = writeBatch(db);
      batch.set(doc(db, "config", "setup"), { code: String(code || "").trim(), uid, createdAt: serverTimestamp() });
      batch.set(doc(db, "config", "public"), { setupDone: true, organization: String(organization || "").trim() });
      batch.set(doc(db, "employees", cleanNip), {
        ...person, position: String(position || "").trim(), unit: String(unit || "").trim(), role: "admin", active: true, uid,
        createdAt: serverTimestamp(), createdBy: person, updatedAt: serverTimestamp(), updatedBy: person
      });
      batch.set(doc(db, "accounts", uid), { ...person, role: "admin", active: true, mustChangePassword: false });
      batch.set(doc(db, "logins", cleanNip), { email });
      try {
        await batch.commit();
      } catch (error) {
        await credential.user.delete().catch(() => {});
        if (error && error.code === "permission-denied") throw new Error("Kode setup salah, belum diganti di aturan Firestore, atau setup sudah pernah dilakukan.");
        throw friendlyError(error);
      }
      return loadSession(credential.user);
    },

    // ----- Aset (API sama dengan mode lokal) -----
    makeQrToken,
    async listAssets() {
      if (assetsReady) await assetsReady;
      return [...assets.values()].sort((a, b) => a.name.localeCompare(b.name, "id"));
    },
    async findAsset(id) { return assets.get(id) || null; },
    async findAssetByQr(token) {
      const target = String(token || "").trim().toUpperCase();
      if (!target) return null;
      const cached = [...assets.values()].find((asset) => asset.qrToken === target);
      if (cached) return cached;
      if (!/^[0-9A-Z][0-9A-Z $%*+\-.:]{0,24}$/.test(target)) return null;
      const snapshot = await getDoc(doc(db, "qr", target)).catch(() => null);
      return snapshot && snapshot.exists() ? assets.get(snapshot.data().assetId) || null : null;
    },
    async saveAsset(source, isNew) { return writeAsset(source, { isNew }); },

    async deleteAsset(id) {
      ensure("deleteAssets");
      const asset = assets.get(id);
      if (!asset) throw new Error("Aset tidak ditemukan.");
      const batch = writeBatch(db);
      batch.delete(doc(db, "assets", id));
      batch.delete(doc(db, "keys", keyId(asset.code, asset.register)));
      if (asset.qrToken) batch.delete(doc(db, "qr", asset.qrToken));
      batch.set(doc(db, "audit", `hapus_${id}`), {
        action: "Aset dihapus", detail: `${asset.name} · ${asset.code}/${asset.register}`.slice(0, 1000),
        assetId: id, actor: me(), createdAt: serverTimestamp()
      });
      await batch.commit().catch((error) => { throw friendlyError(error); });
    },

    async importAssets(records) {
      ensure("manageAssets");
      const imported = [];
      for (const record of records) {
        const saved = await writeAsset({ ...record, holderNip: "" }, { isNew: true, action: "Aset diimpor", extra: "impor CSV" });
        if (record.lastInspection) {
          const batch = writeBatch(db);
          batch.set(doc(collection(db, "assets", saved.id, "inspections")), {
            condition: saved.condition, date: record.lastInspection, inspector: me(),
            note: "Tanggal pemeriksaan terakhir dari berkas impor.", recommendation: "", createdAt: serverTimestamp()
          });
          await batch.commit().catch((error) => { throw friendlyError(error); });
        }
        imported.push(saved);
      }
      const batch = writeBatch(db);
      batch.set(doc(collection(db, "audit")), {
        action: "Impor inventaris", detail: `${imported.length} aset baru berhasil ditambahkan dari berkas CSV.`,
        assetId: null, actor: me(), createdAt: serverTimestamp()
      });
      await batch.commit().catch(() => {});
      return imported;
    },

    async listInspections(assetId) {
      if (!assetId) return [];
      const snapshot = await getDocs(collection(db, "assets", assetId, "inspections")).catch(() => null);
      if (!snapshot) return [];
      return snapshot.docs
        .map((item) => ({ ...item.data(), id: item.id, assetId, createdAt: iso(item.data().createdAt), inspector: personLabel(item.data().inspector) }))
        .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.createdAt).localeCompare(String(a.createdAt)));
    },

    async addInspection(source) {
      ensure("inspect");
      const asset = await freshAsset(source.assetId);
      if (!asset) throw new Error("Aset tidak ditemukan.");
      const date = String(source.date || localToday());
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Tanggal pemeriksaan tidak valid.");
      if (date > localToday()) throw new Error("Tanggal pemeriksaan tidak boleh melebihi hari ini.");
      const condition = conditions.includes(source.condition) ? source.condition : "Baik";
      const updatedAsset = !asset.lastInspection || date >= asset.lastInspection;
      const batch = writeBatch(db);
      const auditRef = doc(collection(db, "audit"));
      batch.set(doc(collection(db, "assets", asset.id, "inspections")), {
        condition, date, inspector: me(),
        note: String(source.note || "").trim().slice(0, 2000),
        recommendation: String(source.recommendation || "").trim().slice(0, 2000),
        createdAt: serverTimestamp()
      });
      if (updatedAsset) {
        batch.update(doc(db, "assets", asset.id), { condition, lastInspection: date, updatedBy: me(), updatedAt: serverTimestamp(), auditId: auditRef.id });
      }
      batch.set(auditRef, {
        action: "Kondisi aset diperiksa",
        detail: `${asset.name}: ${condition}. ${String(source.recommendation || "").trim()}`.trim().slice(0, 1000),
        assetId: asset.id, actor: me(), createdAt: serverTimestamp()
      });
      await batch.commit().catch((error) => { throw friendlyError(error); });
      return { condition, date, updatedAsset };
    },

    async listAudit(limit) {
      if (!can("viewAudit")) return [];
      const snapshot = await getDocs(query(collection(db, "audit"), orderBy("createdAt", "desc"), limitTo(limit || 200))).catch(() => null);
      if (!snapshot) return [];
      return snapshot.docs.map((item) => ({ ...item.data(), id: item.id, createdAt: iso(item.data().createdAt), actor: personLabel(item.data().actor) }));
    },

    async resetDemo() { throw new Error("Pemulihan data contoh tidak tersedia pada database Firebase."); },

    // ----- Pemegang barang & serah terima -----
    async listHandovers(assetId) {
      const snapshot = await getDocs(collection(db, "assets", assetId, "handovers")).catch(() => null);
      if (!snapshot) return [];
      return snapshot.docs
        .map((item) => ({ ...item.data(), id: item.id, createdAt: iso(item.data().createdAt) }))
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    },

    async transferHolder(assetId, toNip, date, note) {
      const asset = await freshAsset(assetId);
      if (!asset) throw new Error("Aset tidak ditemukan.");
      const target = toNip ? employeeRef(toNip) : null;
      if (samePerson(asset.holder, target)) throw new Error("Pemegang baru sama dengan pemegang saat ini.");
      if (date && date > localToday()) throw new Error("Tanggal serah terima tidak boleh melebihi hari ini.");
      return writeAsset({ ...asset, holderNip: toNip || "" }, {
        isNew: false,
        action: "Serah terima aset",
        extra: `${asset.holder ? asset.holder.name : "Tanpa pemegang"} → ${target ? target.name : "Tanpa pemegang"}`,
        handoverNote: note || "",
        handoverDate: date || localToday()
      });
    },

    // ----- Pegawai -----
    listEmployees() {
      return [...employees.values()].sort((a, b) => a.name.localeCompare(b.name, "id"));
    },

    async createEmployee({ nip, name, position, unit, role }) {
      ensure("manageEmployees");
      const cleanNip = String(nip || "").replace(/\s+/g, "");
      if (!/^[0-9]{8,20}$/.test(cleanNip)) throw new Error("NIP harus berupa 8–20 digit angka.");
      if (!String(name || "").trim()) throw new Error("Nama pegawai wajib diisi.");
      if (!ROLES[role]) throw new Error("Peran tidak valid.");
      const existing = await getDoc(doc(db, "employees", cleanNip)).catch((error) => { throw friendlyError(error); });
      if (existing.exists()) throw new Error(`NIP ${cleanNip} sudah terdaftar atas nama ${existing.data().name}.`);
      const code = activationCode();
      const { uid, email } = await createAuthUser(code).catch((error) => { throw friendlyError(error); });
      const person = { nip: cleanNip, name: String(name).trim().slice(0, 120) };
      const batch = writeBatch(db);
      batch.set(doc(db, "employees", cleanNip), {
        ...person, position: String(position || "").trim().slice(0, 120), unit: String(unit || "").trim().slice(0, 120),
        role, active: true, uid, createdAt: serverTimestamp(), createdBy: me(), updatedAt: serverTimestamp(), updatedBy: me()
      });
      batch.set(doc(db, "accounts", uid), { ...person, role, active: true, mustChangePassword: true });
      batch.set(doc(db, "logins", cleanNip), { email });
      batch.set(doc(collection(db, "audit")), {
        action: "Pegawai didaftarkan", detail: `${person.name} (NIP ${cleanNip}) sebagai ${ROLES[role]}.`,
        assetId: null, actor: me(), createdAt: serverTimestamp()
      });
      await batch.commit().catch((error) => { throw friendlyError(error); });
      return code;
    },

    async updateEmployee(nip, changes) {
      ensure("manageEmployees");
      const current = employees.get(nip);
      if (!current) throw new Error("Pegawai tidak ditemukan.");
      if (current.uid === session.uid && (changes.role !== "admin" || changes.active === false)) {
        throw new Error("Anda tidak dapat menurunkan peran atau menonaktifkan akun Anda sendiri.");
      }
      if (!ROLES[changes.role]) throw new Error("Peran tidak valid.");
      const name = String(changes.name || "").trim().slice(0, 120);
      if (!name) throw new Error("Nama pegawai wajib diisi.");
      const next = {
        name, position: String(changes.position || "").trim().slice(0, 120), unit: String(changes.unit || "").trim().slice(0, 120),
        role: changes.role, active: changes.active !== false, updatedAt: serverTimestamp(), updatedBy: me()
      };
      const batch = writeBatch(db);
      batch.update(doc(db, "employees", nip), next);
      if (current.uid !== session.uid) batch.update(doc(db, "accounts", current.uid), { name, role: next.role, active: next.active });
      const changesText = [
        current.role !== next.role ? `peran ${ROLES[current.role]} → ${ROLES[next.role]}` : "",
        current.active !== next.active ? (next.active ? "diaktifkan kembali" : "dinonaktifkan") : ""
      ].filter(Boolean).join(", ");
      batch.set(doc(collection(db, "audit")), {
        action: "Data pegawai diperbarui", detail: `${name} (NIP ${nip})${changesText ? `: ${changesText}` : ""}.`,
        assetId: null, actor: me(), createdAt: serverTimestamp()
      });
      await batch.commit().catch((error) => { throw friendlyError(error); });
    },

    async resetEmployeePassword(nip) {
      ensure("manageEmployees");
      const current = employees.get(nip);
      if (!current) throw new Error("Pegawai tidak ditemukan.");
      if (current.uid === session.uid) throw new Error("Untuk akun Anda sendiri, gunakan menu Ganti password.");
      // Firebase Auth versi gratis tidak bisa mengganti password pegawai lain, jadi
      // dibuat akun login baru dengan kode aktivasi baru dan akun lama dinonaktifkan.
      const code = activationCode();
      const { uid, email } = await createAuthUser(code).catch((error) => { throw friendlyError(error); });
      const person = { nip, name: current.name };
      const batch = writeBatch(db);
      batch.update(doc(db, "employees", nip), { uid, active: true, updatedAt: serverTimestamp(), updatedBy: me() });
      batch.set(doc(db, "accounts", uid), { ...person, role: current.role, active: true, mustChangePassword: true });
      batch.update(doc(db, "accounts", current.uid), { name: current.name, role: current.role, active: false });
      batch.set(doc(db, "logins", nip), { email });
      batch.set(doc(collection(db, "audit")), {
        action: "Kode aktivasi baru diterbitkan", detail: `${current.name} (NIP ${nip}); akun login lama dinonaktifkan.`,
        assetId: null, actor: me(), createdAt: serverTimestamp()
      });
      await batch.commit().catch((error) => { throw friendlyError(error); });
      return code;
    }
  };

  onAuthStateChanged(auth, (user) => {
    if (!user && session) {
      session = null;
      stopListeners();
      listeners.forEach((callback) => callback({ signedOut: true }));
    }
  });

  return backend;
}
