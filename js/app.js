(function () {
  "use strict";

  const { conditions, statuses, inspectionWindowDays } = window.SATRIA_CONFIG;
  const state = {
    assets: [],
    inspections: [],
    audit: [],
    route: "dashboard",
    importPreview: null,
    scanner: null,
    previousFocus: null,
    employees: [],
    emulator: false,
    setupDone: true,
    signedIn: false,
    idleTimer: null,
    refreshTimer: null
  };
  const IDLE_LIMIT_MS = 30 * 60 * 1000;

  const pageMeta = {
    dashboard: { title: "Dashboard aset", eyebrow: "Bidang Pembinaan" },
    inventory: { title: "Inventaris BMN", eyebrow: "SATRIA BMN" },
    monitoring: { title: "Monitoring kondisi", eyebrow: "Pemeriksaan berkala" },
    reports: { title: "Laporan inventaris", eyebrow: "Rekap dan analitik" },
    import: { title: "Impor inventaris", eyebrow: "Validasi data BMN" },
    audit: { title: "Jejak aktivitas", eyebrow: "Akuntabilitas data" },
    employees: { title: "Pegawai & akses", eyebrow: "Khusus admin" }
  };
  const routePermission = { import: "manageAssets", audit: "viewAudit", employees: "manageEmployees" };

  // Mode lokal = prototipe di browser tanpa login (semua izin). Mode cloud = Firebase + peran pegawai.
  const isCloud = () => SATRIA_DB.mode === "cloud";
  const can = (permission) => !isCloud() || SATRIA_DB.can(permission);
  const canRoute = (route) => Boolean(pageMeta[route]) && (route !== "employees" || isCloud())
    && (!routePermission[route] || can(routePermission[route]));

  const $ = (selector, parent) => (parent || document).querySelector(selector);
  const $$ = (selector, parent) => Array.from((parent || document).querySelectorAll(selector));

  function escapeHTML(value) {
    return String(value == null ? "" : value).replace(/[&<>'"]/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;"
    })[character]);
  }

  function today() {
    const now = new Date();
    const pad = (value) => String(value).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }

  function holderName(asset) {
    return asset && asset.holder && asset.holder.name ? asset.holder.name : "";
  }

  function personText(person, fallback) {
    return person && person.name ? `${person.name} (NIP ${person.nip})` : (fallback || "-");
  }

  function activeEmployees() {
    return state.employees.filter((employee) => employee.active);
  }

  function assetKey(code, register) {
    return `${String(code || "").trim()}|${String(register || "").trim()}`.toUpperCase();
  }

  function localDate(value) {
    if (!value) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(`${value}T00:00:00`);
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function formatDate(value) {
    const date = localDate(value);
    if (!date) return "Belum ada data";
    return new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "short", year: "numeric" }).format(date);
  }

  function formatDateTime(value) {
    const date = localDate(value);
    if (!date) return "-";
    return new Intl.DateTimeFormat("id-ID", {
      day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"
    }).format(date);
  }

  function formatCurrency(value) {
    return new Intl.NumberFormat("id-ID", {
      style: "currency", currency: "IDR", minimumFractionDigits: 0, maximumFractionDigits: 0
    }).format(Number(value) || 0);
  }

  function shortCurrency(value) {
    const numeric = Number(value) || 0;
    if (numeric >= 1000000000) return `Rp${(numeric / 1000000000).toLocaleString("id-ID", { maximumFractionDigits: 1 })} M`;
    if (numeric >= 1000000) return `Rp${(numeric / 1000000).toLocaleString("id-ID", { maximumFractionDigits: 1 })} jt`;
    return formatCurrency(numeric);
  }

  function assetInitial(asset) {
    return (asset.category || asset.name || "A").trim().charAt(0).toUpperCase();
  }

  function conditionClass(condition) {
    if (condition === "Rusak Ringan") return "ringan";
    if (condition === "Rusak Berat") return "berat";
    if (condition === "Tidak Ditemukan") return "missing";
    return "baik";
  }

  function conditionBadge(condition) {
    return `<span class="status-badge status-badge--${conditionClass(condition)}">${escapeHTML(condition)}</span>`;
  }

  function inspectionState(asset) {
    if (!asset.lastInspection) return { due: true, className: "berat", label: "Belum diperiksa", age: null };
    const inspected = localDate(asset.lastInspection);
    if (!inspected) return { due: true, className: "berat", label: "Tanggal tidak valid", age: null };
    const now = localDate(today());
    const age = Math.floor((now - inspected) / 86400000);
    if (age >= inspectionWindowDays) return { due: true, className: "late", label: "Jatuh tempo", age };
    const left = Math.max(0, inspectionWindowDays - age);
    return { due: false, className: "baik", label: `Berlaku · ${left} hari`, age };
  }

  function uniqueSorted(values) {
    return [...new Set(values.filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), "id"));
  }

  function optionMarkup(values, selected, firstLabel) {
    const first = `<option value="">${escapeHTML(firstLabel)}</option>`;
    return first + values.map((value) => `<option value="${escapeHTML(value)}"${value === selected ? " selected" : ""}>${escapeHTML(value)}</option>`).join("");
  }

  function fillFilterOptions() {
    const locations = uniqueSorted(state.assets.map((asset) => asset.location));
    const inventoryCondition = $("#inventory-condition-filter");
    const inventoryLocation = $("#inventory-location-filter");
    const reportCondition = $("#report-condition-filter");
    const reportLocation = $("#report-location-filter");
    const saved = {
      inventoryCondition: inventoryCondition.value,
      inventoryLocation: inventoryLocation.value,
      reportCondition: reportCondition.value,
      reportLocation: reportLocation.value
    };
    inventoryCondition.innerHTML = optionMarkup(conditions, saved.inventoryCondition, "Semua kondisi");
    inventoryLocation.innerHTML = optionMarkup(locations, saved.inventoryLocation, "Semua lokasi");
    reportCondition.innerHTML = optionMarkup(conditions, saved.reportCondition, "Semua kondisi");
    reportLocation.innerHTML = optionMarkup(locations, saved.reportLocation, "Semua lokasi");
  }

  async function refreshData() {
    const [assets, audit] = await Promise.all([SATRIA_DB.listAssets(), SATRIA_DB.listAudit()]);
    state.assets = assets;
    state.audit = audit;
    state.employees = isCloud() ? SATRIA_DB.listEmployees() : [];
  }

  function applyAccess() {
    const cloud = isCloud();
    $$(".cloud-only").forEach((node) => { node.hidden = !cloud; });
    $$(".local-only").forEach((node) => { node.hidden = cloud; });
    $$("[data-permission]").forEach((node) => {
      node.hidden = (node.classList.contains("cloud-only") && !cloud) || !can(node.dataset.permission);
    });
  }

  function renderSession() {
    const cloud = isCloud();
    const session = cloud ? SATRIA_DB.session : null;
    const name = session ? session.name : "Operator BMN";
    const role = session ? (SATRIA_DB.roles[session.role] || session.role) : "Mode uji lokal";
    const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word.charAt(0)).join("").toUpperCase() || "?";
    $$('[data-session="name"]').forEach((node) => { node.textContent = name; });
    $$('[data-session="role"]').forEach((node) => { node.textContent = session ? `${role} · NIP ${session.nip}` : role; });
    $$('[data-session="initials"]').forEach((node) => { node.textContent = initials; });
    $("#profile-chip").setAttribute("aria-label", `Akun ${name}, ${role}. Buka pengaturan akun`);
    $("#mode-label").textContent = cloud ? `${state.emulator ? "Emulator Firebase (uji)" : "Database Firebase · Jakarta"} · v0.4` : "Prototipe lokal v0.4";
    $("#inventory-storage-label").textContent = cloud ? "Tersimpan di database server" : "Data tersimpan pada perangkat ini";
    $("#notice-text").innerHTML = cloud
      ? (state.emulator
        ? "<strong>Mode uji emulator.</strong> Database berjalan di komputer ini hanya untuk pengujian; data akan hilang saat emulator dimatikan."
        : "<strong>Database terpusat.</strong> Setiap penambahan, perubahan, pemeriksaan, dan serah terima barang tercatat atas nama akun Anda.")
      : "<strong>Mode prototipe lokal.</strong> Data awal adalah contoh sintetis; impor inventaris yang telah diverifikasi sebelum digunakan untuk operasional.";
    $("#audit-description").textContent = cloud
      ? "Riwayat perubahan dari seluruh pegawai, tersimpan di server."
      : "Riwayat perubahan yang terjadi pada prototipe di perangkat ini.";
    $("#audit-note").innerHTML = cloud
      ? '<span aria-hidden="true">i</span> Jejak aktivitas dikunci oleh aturan keamanan server: tidak dapat diubah atau dihapus, termasuk oleh admin.'
      : '<span aria-hidden="true">i</span> Pada penerapan produksi, jejak audit wajib tersimpan di server dan tidak dapat diubah melalui antarmuka pengguna.';
  }

  function renderAll() {
    applyAccess();
    renderSession();
    fillFilterOptions();
    renderDashboard();
    renderInventory();
    renderMonitoring();
    renderReports();
    renderAudit();
    renderEmployees();
  }

  function conditionBreakdown(items) {
    return conditions.map((condition) => ({
      label: condition,
      count: items.filter((item) => item.condition === condition).length
    }));
  }

  function conditionChartMarkup(items) {
    const breakdown = conditionBreakdown(items);
    const maximum = Math.max(1, ...breakdown.map((item) => item.count));
    return breakdown.map((item) => {
      const className = conditionClass(item.label);
      const width = Math.round((item.count / maximum) * 100);
      return `<div class="condition-row">
        <span class="condition-label"><i class="condition-dot condition-dot--${className}"></i>${escapeHTML(item.label)}</span>
        <div class="condition-track" aria-hidden="true"><div class="condition-fill condition-fill--${className}" style="width:${width}%"></div></div>
        <span class="condition-total">${item.count}</span>
      </div>`;
    }).join("");
  }

  function barChartMarkup(items, formatter) {
    if (!items.length) return '<p class="empty-state">Belum ada data untuk ditampilkan.</p>';
    const maximum = Math.max(1, ...items.map((item) => item.value));
    return items.map((item) => `<div class="location-row">
      <span class="location-name" title="${escapeHTML(item.label)}">${escapeHTML(item.label)}</span>
      <div class="location-track" aria-hidden="true"><div class="location-fill" style="width:${Math.max(3, Math.round((item.value / maximum) * 100))}%"></div></div>
      <span class="location-value">${escapeHTML(formatter(item.value))}</span>
    </div>`).join("");
  }

  function renderDashboard() {
    const totalValue = state.assets.reduce((sum, asset) => sum + (Number(asset.acquiredValue) || 0), 0);
    const issueCount = state.assets.filter((asset) => asset.condition !== "Baik").length;
    const overdueCount = state.assets.filter((asset) => inspectionState(asset).due).length;
    const withoutQr = state.assets.filter((asset) => !asset.qrToken).length;
    $("#dashboard-date").textContent = `${isCloud() ? "Data server" : "Pembaruan lokal"} · ${formatDate(today())}`;
    $("#metric-grid").innerHTML = [
      { icon: "▦", label: "Total aset", value: state.assets.length.toLocaleString("id-ID"), detail: isCloud() ? "Aset terdaftar di database" : "Aset tersimpan di perangkat", variant: "accent" },
      { icon: "Rp", label: "Nilai perolehan", value: shortCurrency(totalValue), detail: formatCurrency(totalValue), variant: "" },
      { icon: "!", label: "Perlu tindak lanjut", value: issueCount.toLocaleString("id-ID"), detail: issueCount ? "Kondisi bukan Baik" : "Tidak ada temuan kondisi", variant: "alert" },
      { icon: "◷", label: "Pemeriksaan jatuh tempo", value: overdueCount.toLocaleString("id-ID"), detail: `Siklus pemeriksaan ${inspectionWindowDays} hari${withoutQr ? ` · ${withoutQr} tanpa QR` : ""}`, variant: "" }
    ].map((metric) => `<article class="metric-card ${metric.variant ? `metric-card--${metric.variant}` : ""}">
      <span class="metric-card__icon" aria-hidden="true">${metric.icon}</span>
      <p class="metric-card__label">${metric.label}</p>
      <p class="metric-card__value">${metric.value}</p>
      <p class="metric-card__detail">${metric.detail}</p>
    </article>`).join("");

    $("#condition-chart").innerHTML = conditionChartMarkup(state.assets);
    const attention = state.assets
      .filter((asset) => asset.condition !== "Baik" || inspectionState(asset).due)
      .sort((a, b) => {
        const aScore = (a.condition === "Rusak Berat" || a.condition === "Tidak Ditemukan" ? 2 : 0) + (inspectionState(a).due ? 1 : 0);
        const bScore = (b.condition === "Rusak Berat" || b.condition === "Tidak Ditemukan" ? 2 : 0) + (inspectionState(b).due ? 1 : 0);
        return bScore - aScore;
      });
    $("#attention-count").textContent = `${attention.length} aset`;
    $("#attention-list").innerHTML = attention.length ? attention.slice(0, 5).map((asset) => {
      const urgent = asset.condition === "Rusak Berat" || asset.condition === "Tidak Ditemukan";
      const detail = asset.condition !== "Baik" ? asset.condition : inspectionState(asset).label;
      return `<div class="attention-item ${urgent ? "attention-item--danger" : ""}">
        <span class="attention-icon" aria-hidden="true">${urgent ? "!" : "◷"}</span>
        <div class="attention-copy"><strong>${escapeHTML(asset.name)}</strong><span>${escapeHTML(asset.location)} · ${escapeHTML(detail)}</span></div>
        <button class="text-button" data-action="detail" data-id="${escapeHTML(asset.id)}" type="button">Buka</button>
      </div>`;
    }).join("") : '<p class="empty-state">Belum ada aset yang membutuhkan perhatian.</p>';

    const locationCounts = Object.entries(state.assets.reduce((groups, asset) => {
      groups[asset.location || "Belum ditetapkan"] = (groups[asset.location || "Belum ditetapkan"] || 0) + 1;
      return groups;
    }, {})).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value).slice(0, 6);
    $("#location-chart").innerHTML = barChartMarkup(locationCounts, (value) => `${value} aset`);
    $("#activity-list").innerHTML = state.audit.length ? state.audit.slice(0, 5).map((event) => `<li>
      <strong>${escapeHTML(event.action)}</strong>
      <span>${escapeHTML(event.detail)} · ${formatDateTime(event.createdAt)}</span>
    </li>`).join("") : '<li><strong>Belum ada aktivitas</strong><span>Aktivitas akan muncul setelah data digunakan.</span></li>';
  }

  function assetCell(asset) {
    return `<div class="asset-cell"><span class="asset-symbol" aria-hidden="true">${escapeHTML(assetInitial(asset))}</span><div>
      <strong>${escapeHTML(asset.name)}</strong><span>${escapeHTML(asset.category)} · ${escapeHTML(asset.brand)}</span>
    </div></div>`;
  }

  function getInventoryFiltered() {
    const term = $("#inventory-search").value.trim().toLocaleLowerCase("id");
    const condition = $("#inventory-condition-filter").value;
    const location = $("#inventory-location-filter").value;
    const holder = isCloud() ? $("#inventory-holder-filter").value : "";
    const myNip = isCloud() && SATRIA_DB.session ? SATRIA_DB.session.nip : "";
    return state.assets.filter((asset) => {
      const haystack = [asset.name, asset.code, asset.register, asset.serialNumber, asset.location, asset.category, asset.responsible,
        holderName(asset), asset.holder ? asset.holder.nip : ""]
        .join(" ").toLocaleLowerCase("id");
      const holderMatch = !holder
        || (holder === "me" && asset.holder && asset.holder.nip === myNip)
        || (holder === "none" && !asset.holder);
      return (!term || haystack.includes(term)) && (!condition || asset.condition === condition) && (!location || asset.location === location) && holderMatch;
    });
  }

  function renderInventory() {
    const assets = getInventoryFiltered();
    $("#inventory-result-count").textContent = `${assets.length} dari ${state.assets.length} aset`;
    $("#inventory-table-body").innerHTML = assets.length ? assets.map((asset) => {
      const inspection = inspectionState(asset);
      return `<tr>
        <td class="cell-main">${assetCell(asset)}</td>
        <td class="code-cell" data-label="Kode / NUP">${escapeHTML(asset.code)}<span>NUP ${escapeHTML(asset.register)}</span></td>
        <td data-label="Lokasi">${escapeHTML(asset.location)}<span class="muted-cell">${escapeHTML(isCloud() ? (holderName(asset) ? `Dipegang: ${holderName(asset)}` : "Belum ada pemegang") : asset.responsible)}</span></td>
        <td data-label="Kondisi">${conditionBadge(asset.condition)}</td>
        <td class="inspection-cell" data-label="Pemeriksaan"><strong>${formatDate(asset.lastInspection)}</strong><span class="status-badge status-badge--${inspection.className}">${escapeHTML(inspection.label)}</span></td>
        <td class="cell-actions"><div class="table-actions">
          <button class="table-action" data-action="qr" data-id="${escapeHTML(asset.id)}" type="button">QR</button>
          <button class="table-action" data-action="detail" data-id="${escapeHTML(asset.id)}" type="button">Detail</button>
        </div></td>
      </tr>`;
    }).join("") : `<tr><td colspan="6"><p class="empty-state">${state.assets.length ? "Tidak ada aset yang sesuai dengan filter." : "Belum ada aset. Tambahkan aset baru atau impor dari CSV."}</p></td></tr>`;
  }

  function renderMonitoring() {
    const due = state.assets.filter((asset) => inspectionState(asset).due).length;
    const issues = state.assets.filter((asset) => asset.condition !== "Baik").length;
    $("#monitoring-summary").innerHTML = [
      { value: due, label: "Pemeriksaan jatuh tempo" },
      { value: issues, label: "Kondisi perlu tindak lanjut" },
      { value: state.assets.length - due, label: "Masih dalam periode pemeriksaan" }
    ].map((item) => `<div class="mini-stat"><strong>${item.value}</strong><span>${item.label}</span></div>`).join("");
    const assets = [...state.assets].sort((a, b) => {
      const aWeight = (a.condition === "Baik" ? 0 : 2) + (inspectionState(a).due ? 1 : 0);
      const bWeight = (b.condition === "Baik" ? 0 : 2) + (inspectionState(b).due ? 1 : 0);
      return bWeight - aWeight || a.name.localeCompare(b.name, "id");
    });
    $("#monitoring-table-body").innerHTML = assets.length ? assets.map((asset) => {
      const inspection = inspectionState(asset);
      return `<tr>
        <td class="cell-main">${assetCell(asset)}</td>
        <td data-label="Lokasi">${escapeHTML(asset.location)}</td>
        <td data-label="Kondisi">${conditionBadge(asset.condition)}</td>
        <td data-label="Pemeriksaan terakhir">${formatDate(asset.lastInspection)}</td>
        <td data-label="Status pemeriksaan"><span class="status-badge status-badge--${inspection.className}">${escapeHTML(inspection.label)}</span></td>
        <td class="cell-actions">${can("inspect") ? `<button class="table-action" data-action="inspect" data-id="${escapeHTML(asset.id)}" type="button">Catat pemeriksaan</button>` : `<button class="table-action" data-action="detail" data-id="${escapeHTML(asset.id)}" type="button">Detail</button>`}</td>
      </tr>`;
    }).join("") : '<tr><td colspan="6"><p class="empty-state">Belum ada aset untuk dimonitor.</p></td></tr>';
  }

  function getReportFiltered() {
    const condition = $("#report-condition-filter").value;
    const location = $("#report-location-filter").value;
    const status = $("#report-status-filter").value;
    return state.assets.filter((asset) => (!condition || asset.condition === condition) && (!location || asset.location === location) && (!status || asset.status === status));
  }

  function renderReports() {
    const assets = getReportFiltered();
    const value = assets.reduce((sum, asset) => sum + (Number(asset.acquiredValue) || 0), 0);
    const issues = assets.filter((asset) => asset.condition !== "Baik").length;
    $("#report-period-label").textContent = `Dihasilkan pada ${formatDate(today())}`;
    $("#report-stat-grid").innerHTML = [
      { label: "Jumlah aset", value: `${assets.length} aset` },
      { label: "Nilai perolehan", value: shortCurrency(value) },
      { label: "Perlu tindak lanjut", value: `${issues} aset` }
    ].map((item) => `<div class="report-stat"><span>${item.label}</span><strong>${item.value}</strong></div>`).join("");
    $("#report-condition-chart").innerHTML = conditionChartMarkup(assets);
    const categories = Object.entries(assets.reduce((groups, asset) => {
      groups[asset.category || "Lainnya"] = (groups[asset.category || "Lainnya"] || 0) + (Number(asset.acquiredValue) || 0);
      return groups;
    }, {})).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value).slice(0, 6);
    $("#report-category-chart").innerHTML = barChartMarkup(categories, shortCurrency);
    $("#report-table-body").innerHTML = assets.length ? assets.map((asset) => `<tr>
      <td><strong>${escapeHTML(asset.name)}</strong><span class="muted-cell">${escapeHTML(asset.category)}</span></td>
      <td class="code-cell">${escapeHTML(asset.code)}<span>NUP ${escapeHTML(asset.register)}</span></td>
      <td>${escapeHTML(asset.location)}</td>
      <td>${conditionBadge(asset.condition)}</td>
      <td class="align-right">${formatCurrency(asset.acquiredValue)}</td>
    </tr>`).join("") : '<tr><td colspan="5"><p class="empty-state">Tidak ada data dalam filter laporan ini.</p></td></tr>';
  }

  function renderAudit() {
    $("#audit-list").innerHTML = state.audit.length ? state.audit.map((event) => `<li>
      <strong>${escapeHTML(event.action)}</strong>
      <span>${escapeHTML(event.detail)}</span>
      <span>${escapeHTML(event.actor || "Sistem")} · ${formatDateTime(event.createdAt)}</span>
    </li>`).join("") : '<li><strong>Belum ada aktivitas.</strong><span>Aktivitas berikutnya akan dicatat di sini.</span></li>';
  }

  function setRoute(route) {
    if (!canRoute(route)) route = "dashboard";
    state.route = route;
    $$(".page-section").forEach((section) => {
      const visible = section.dataset.page === route;
      section.hidden = !visible;
      section.classList.toggle("is-visible", visible);
    });
    $$(".nav-item").forEach((item) => {
      const active = item.dataset.route === route;
      item.classList.toggle("is-active", active);
      if (active) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
    });
    $("#page-title").textContent = pageMeta[route].title;
    $("#page-eyebrow").textContent = pageMeta[route].eyebrow;
    document.title = `${pageMeta[route].title} | SATRIA BMN`;
    if (window.location.hash.slice(1) !== route) {
      try { window.history.pushState(null, "", `#${route}`); } catch (error) { /* file:// dapat membatasi history */ }
    }
    closeMobileMenu();
    window.scrollTo(0, 0);
  }

  function closeMobileMenu() {
    document.body.classList.remove("menu-open");
    const button = $("#mobile-menu-button");
    if (button) button.setAttribute("aria-expanded", "false");
  }

  function toggleMobileMenu() {
    const open = document.body.classList.toggle("menu-open");
    $("#mobile-menu-button").setAttribute("aria-expanded", String(open));
  }

  function openModal(content) {
    stopScanner();
    if ($("#modal-layer").hidden) state.previousFocus = document.activeElement;
    closeMobileMenu();
    $("#modal-content").innerHTML = content;
    $("#modal").scrollTop = 0;
    $("#modal-layer").hidden = false;
    document.body.style.overflow = "hidden";
    window.setTimeout(() => {
      const touch = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
      const field = touch ? null : $("#modal-content input:not([type=hidden]), #modal-content select, #modal-content textarea");
      const target = field || $("#modal-content button") || $("#modal");
      target.focus({ preventScroll: touch });
    }, 0);
  }

  function closeModal() {
    stopScanner();
    $("#modal-layer").hidden = true;
    $("#modal-content").innerHTML = "";
    document.body.style.overflow = "";
    if (state.previousFocus && typeof state.previousFocus.focus === "function") state.previousFocus.focus();
    state.previousFocus = null;
  }

  function conditionOptions(selected) {
    return conditions.map((condition) => `<option value="${escapeHTML(condition)}"${condition === selected ? " selected" : ""}>${escapeHTML(condition)}</option>`).join("");
  }

  function statusOptions(selected) {
    return statuses.map((status) => `<option value="${escapeHTML(status)}"${status === selected ? " selected" : ""}>${escapeHTML(status)}</option>`).join("");
  }

  function openAssetForm(assetId) {
    const existing = state.assets.find((asset) => asset.id === assetId);
    const asset = existing || {
      id: "", code: "", register: "", name: "", category: "", brand: "", serialNumber: "", acquisitionYear: new Date().getFullYear(),
      acquiredValue: "", location: "", responsible: "", condition: "Baik", status: "Aktif", lastInspection: today(), notes: "", qrToken: SATRIA_DB.makeQrToken()
    };
    openModal(`
      <div class="modal-heading"><h2>${existing ? "Ubah data aset" : "Tambah aset baru"}</h2><p>Lengkapi data minimum inventaris. Perubahan kondisi penting sebaiknya dicatat melalui pemeriksaan agar riwayat tersimpan.</p></div>
      <form class="asset-form" id="asset-form">
        <input type="hidden" name="id" value="${escapeHTML(asset.id)}" />
        <input type="hidden" name="qrToken" value="${escapeHTML(asset.qrToken)}" />
        <div class="form-field"><label for="asset-code">Kode barang <span aria-hidden="true">*</span></label><input id="asset-code" name="code" required value="${escapeHTML(asset.code)}" placeholder="Contoh: 3.10.01.01.001" /></div>
        <div class="form-field"><label for="asset-register">NUP / nomor register <span aria-hidden="true">*</span></label><input id="asset-register" name="register" required value="${escapeHTML(asset.register)}" placeholder="Contoh: 0001" /></div>
        <div class="form-field form-field--full"><label for="asset-name">Nama barang <span aria-hidden="true">*</span></label><input id="asset-name" name="name" required value="${escapeHTML(asset.name)}" placeholder="Nama aset sesuai dokumen inventaris" /></div>
        <div class="form-field"><label for="asset-category">Kategori</label><input id="asset-category" name="category" value="${escapeHTML(asset.category)}" placeholder="Contoh: Peralatan TI" /></div>
        <div class="form-field"><label for="asset-brand">Merek / model</label><input id="asset-brand" name="brand" value="${escapeHTML(asset.brand)}" /></div>
        <div class="form-field"><label for="asset-serial">Nomor seri</label><input id="asset-serial" name="serialNumber" value="${escapeHTML(asset.serialNumber)}" /></div>
        <div class="form-field"><label for="asset-year">Tahun perolehan <span aria-hidden="true">*</span></label><input id="asset-year" name="acquisitionYear" required type="number" min="1900" max="${new Date().getFullYear()}" value="${escapeHTML(asset.acquisitionYear)}" /></div>
        <div class="form-field"><label for="asset-value">Nilai perolehan (Rp) <span aria-hidden="true">*</span></label><input id="asset-value" name="acquiredValue" required type="number" min="0" step="1" value="${escapeHTML(asset.acquiredValue)}" /></div>
        <div class="form-field"><label for="asset-location">Lokasi <span aria-hidden="true">*</span></label><input id="asset-location" name="location" required value="${escapeHTML(asset.location)}" placeholder="Gedung / ruangan" /></div>
        <div class="form-field"><label for="asset-responsible">Penanggung jawab</label><input id="asset-responsible" name="responsible" value="${escapeHTML(asset.responsible)}" /></div>
        ${isCloud() ? holderField(existing) : ""}
        <div class="form-field"><label for="asset-condition">Kondisi saat ini</label><select id="asset-condition" name="condition">${conditionOptions(asset.condition)}</select></div>
        <div class="form-field"><label for="asset-status">Status</label><select id="asset-status" name="status">${statusOptions(asset.status)}</select></div>
        <div class="form-field"><label for="asset-inspection">Tanggal pemeriksaan terakhir</label><input id="asset-inspection" name="lastInspection" type="date" max="${today()}" value="${escapeHTML(asset.lastInspection || "")}" /></div>
        <div class="form-field form-field--full"><label for="asset-notes">Keterangan</label><textarea id="asset-notes" name="notes" placeholder="Catatan singkat aset atau tindak lanjut">${escapeHTML(asset.notes)}</textarea><span class="form-hint">Token QR dibuat otomatis dan tidak memuat nilai atau NUP aset.</span></div>
        <div class="form-actions"><button class="button button--secondary" type="button" data-close-modal="true">Batal</button><button class="button button--primary" type="submit">${existing ? "Simpan perubahan" : "Simpan aset"}</button></div>
      </form>
    `);
  }

  function holderField(existing) {
    if (existing) {
      return `<div class="form-field form-field--full"><label for="asset-holder-view">Pemegang barang</label><input id="asset-holder-view" readonly value="${escapeHTML(personText(existing.holder, "Belum ada pemegang"))}" /><span class="form-hint">Pergantian pemegang dilakukan melalui tombol "Serah terima" pada detail aset agar riwayatnya tercatat.</span></div>`;
    }
    const options = activeEmployees().map((employee) => `<option value="${escapeHTML(employee.nip)}">${escapeHTML(employee.name)} · NIP ${escapeHTML(employee.nip)}</option>`).join("");
    return `<div class="form-field form-field--full"><label for="asset-holder">Pemegang barang</label><select id="asset-holder" name="holderNip"><option value="">Belum ada pemegang</option>${options}</select><span class="form-hint">Pegawai yang memegang/menggunakan barang ini. Dapat diubah nanti melalui serah terima.</span></div>`;
  }

  async function openAssetDetail(assetId) {
    const asset = state.assets.find((item) => item.id === assetId) || await SATRIA_DB.findAsset(assetId);
    if (!asset) {
      showToast("Aset tidak ditemukan.", true);
      return;
    }
    const cloud = isCloud();
    const [inspectionList, handovers] = await Promise.all([
      SATRIA_DB.listInspections(asset.id),
      cloud ? SATRIA_DB.listHandovers(asset.id) : Promise.resolve([])
    ]);
    const inspections = inspectionList.slice(0, 5);
    const id = escapeHTML(asset.id);
    const actions = [
      `<button class="button button--secondary button--small" data-action="qr" data-id="${id}" type="button">⌁ Lihat QR</button>`,
      can("inspect") ? `<button class="button button--secondary button--small" data-action="inspect" data-id="${id}" type="button">◌ Catat pemeriksaan</button>` : "",
      cloud && can("manageAssets") ? `<button class="button button--secondary button--small" data-action="handover" data-id="${id}" type="button">⇄ Serah terima</button>` : "",
      can("manageAssets") ? `<button class="button button--secondary button--small" data-action="edit" data-id="${id}" type="button">Ubah data</button>` : "",
      can("deleteAssets") ? `<button class="button button--danger-ghost button--small" data-action="delete" data-id="${id}" type="button">Hapus</button>` : ""
    ].join("");
    const cloudItems = cloud ? `
          <div class="detail-item detail-item--holder"><span>Pemegang barang</span><strong>${escapeHTML(personText(asset.holder, "Belum ada pemegang"))}</strong></div>
          <div class="detail-item"><span>Dipegang sejak</span><strong>${asset.holder ? formatDateTime(asset.holderSince) : "-"}</strong></div>
          <div class="detail-item"><span>Didaftarkan oleh</span><strong>${escapeHTML(personText(asset.createdBy))}<small>${formatDateTime(asset.createdAt)}</small></strong></div>
          <div class="detail-item"><span>Terakhir diinput / diubah oleh</span><strong>${escapeHTML(personText(asset.updatedBy))}<small>${formatDateTime(asset.updatedAt)}</small></strong></div>` : "";
    const handoverHistory = cloud ? `<div class="detail-history"><h3>Riwayat pemegang (serah terima)</h3><ol class="activity-list">${handovers.length ? handovers.slice(0, 8).map((item) => `<li><strong>${escapeHTML(item.from ? item.from.name : "Tanpa pemegang")} → ${escapeHTML(item.to ? item.to.name : "Dikembalikan / tanpa pemegang")} · ${formatDate(item.date)}</strong><span>${escapeHTML(item.note || "Tidak ada catatan.")} · dicatat oleh ${escapeHTML(personText(item.by))}</span></li>`).join("") : '<li><strong>Belum ada serah terima.</strong><span>Gunakan tombol "Serah terima" saat barang berpindah tangan.</span></li>'}</ol></div>` : "";
    openModal(`
      <div class="asset-detail">
        <div class="detail-hero"><span class="asset-symbol" aria-hidden="true">${escapeHTML(assetInitial(asset))}</span><div><h2>${escapeHTML(asset.name)}</h2><p>${escapeHTML(asset.code)} · NUP ${escapeHTML(asset.register)} · ${escapeHTML(asset.category)}</p></div></div>
        <div class="detail-actions">${actions}</div>
        <div class="detail-grid">${cloudItems}
          <div class="detail-item"><span>Lokasi</span><strong>${escapeHTML(asset.location)}</strong></div>
          <div class="detail-item"><span>Penanggung jawab</span><strong>${escapeHTML(asset.responsible)}</strong></div>
          <div class="detail-item"><span>Kondisi</span><strong>${conditionBadge(asset.condition)}</strong></div>
          <div class="detail-item"><span>Status</span><strong>${escapeHTML(asset.status)}</strong></div>
          <div class="detail-item"><span>Merek / model</span><strong>${escapeHTML(asset.brand)}</strong></div>
          <div class="detail-item"><span>Nomor seri</span><strong>${escapeHTML(asset.serialNumber)}</strong></div>
          <div class="detail-item"><span>Tahun perolehan</span><strong>${escapeHTML(asset.acquisitionYear)}</strong></div>
          <div class="detail-item"><span>Nilai perolehan</span><strong>${formatCurrency(asset.acquiredValue)}</strong></div>
          <div class="detail-item"><span>QR token</span><strong>${escapeHTML(asset.qrToken)}</strong></div>
          <div class="detail-item"><span>Pemeriksaan terakhir</span><strong>${formatDate(asset.lastInspection)}</strong></div>
        </div>
        ${asset.notes ? `<div class="detail-history"><h3>Keterangan</h3><p>${escapeHTML(asset.notes)}</p></div>` : ""}
        ${handoverHistory}
        <div class="detail-history"><h3>Riwayat pemeriksaan</h3><ol class="activity-list">${inspections.length ? inspections.map((item) => `<li><strong>${escapeHTML(item.condition)} · ${formatDate(item.date)}</strong><span>${escapeHTML(item.note || item.recommendation || "Tidak ada catatan.")} · ${escapeHTML(item.inspector || "-")}</span></li>`).join("") : '<li><strong>Belum ada riwayat.</strong><span>Catat pemeriksaan pertama untuk aset ini.</span></li>'}</ol></div>
      </div>
    `);
  }

  function openInspectionForm(assetId) {
    const asset = state.assets.find((item) => item.id === assetId);
    if (!asset) return;
    openModal(`
      <div class="modal-heading"><h2>Catat pemeriksaan kondisi</h2><p>${escapeHTML(asset.name)} · ${escapeHTML(asset.code)} / NUP ${escapeHTML(asset.register)}</p></div>
      <form class="inspection-form" id="inspection-form">
        <input type="hidden" name="assetId" value="${escapeHTML(asset.id)}" />
        <div class="form-field"><label for="inspection-date">Tanggal pemeriksaan <span aria-hidden="true">*</span></label><input id="inspection-date" name="date" required type="date" max="${today()}" value="${today()}" /></div>
        <div class="form-field"><label for="inspection-condition">Kondisi hasil pemeriksaan <span aria-hidden="true">*</span></label><select id="inspection-condition" name="condition">${conditionOptions(asset.condition)}</select></div>
        <div class="form-field form-field--full"><label for="inspection-inspector">Petugas pemeriksa</label>${isCloud()
          ? `<input id="inspection-inspector" readonly value="${escapeHTML(personText(SATRIA_DB.session))}" /><span class="form-hint">Tercatat otomatis sesuai akun yang sedang masuk.</span>`
          : '<input id="inspection-inspector" name="inspector" value="Operator BMN (prototipe)" />'}</div>
        <div class="form-field form-field--full"><label for="inspection-note">Catatan pemeriksaan</label><textarea id="inspection-note" name="note" placeholder="Contoh: kondisi fisik, hasil uji fungsi, atau bukti pemeriksaan"></textarea></div>
        <div class="form-field form-field--full"><label for="inspection-recommendation">Rekomendasi / tindak lanjut</label><textarea id="inspection-recommendation" name="recommendation" placeholder="Contoh: servis ringan sebelum 30 November 2026"></textarea></div>
        <div class="form-actions"><button class="button button--secondary" type="button" data-close-modal="true">Batal</button><button class="button button--primary" type="submit">Simpan pemeriksaan</button></div>
      </form>
    `);
  }

  function openQrModal(assetId) {
    const asset = state.assets.find((item) => item.id === assetId);
    if (!asset) return;
    let svg;
    try {
      svg = SATRIA_QR.toSvg(asset.qrToken, `QR Code label untuk ${asset.name}`);
    } catch (error) {
      showToast(error.message || "QR Code tidak dapat dibuat.", true);
      return;
    }
    openModal(`
      <div class="qr-modal">
        <h2>Label QR aset</h2>
        <p>${escapeHTML(asset.name)} · ${escapeHTML(asset.code)} / NUP ${escapeHTML(asset.register)}</p>
        <div class="qr-code-wrap" id="qr-code-output">${svg}</div>
        <span class="qr-token">${escapeHTML(asset.qrToken)}</span>
        <p class="qr-help">QR menyimpan token internal acak, bukan nilai, NUP, atau data pegawai. Pada produksi, detail aset tetap hanya dapat dibuka setelah autentikasi.</p>
        <div class="form-actions"><button class="button button--secondary" data-action="download-qr" data-id="${escapeHTML(asset.id)}" type="button">⇩ Unduh SVG</button><button class="button button--primary" data-action="print-qr" data-id="${escapeHTML(asset.id)}" type="button">▣ Cetak label</button></div>
      </div>
    `);
  }

  async function handleAssetSubmit(form) {
    const data = new FormData(form);
    const existing = state.assets.find((asset) => asset.id === data.get("id"));
    const payload = {
      ...(existing || {}),
      id: data.get("id"),
      code: data.get("code"),
      register: data.get("register"),
      name: data.get("name"),
      category: data.get("category"),
      brand: data.get("brand"),
      serialNumber: data.get("serialNumber"),
      acquisitionYear: data.get("acquisitionYear"),
      acquiredValue: data.get("acquiredValue"),
      location: data.get("location"),
      responsible: data.get("responsible"),
      condition: data.get("condition"),
      status: data.get("status"),
      lastInspection: data.get("lastInspection"),
      notes: data.get("notes"),
      qrToken: data.get("qrToken")
    };
    if (data.has("holderNip")) payload.holderNip = data.get("holderNip");
    const key = assetKey(payload.code, payload.register);
    const duplicate = state.assets.some((asset) => asset.id !== payload.id && assetKey(asset.code, asset.register) === key);
    if (duplicate) {
      showFormError(form, "Kombinasi kode barang dan NUP sudah ada pada inventaris.");
      return;
    }
    const saved = await SATRIA_DB.saveAsset(payload, !existing);
    const conditionChanged = !existing || existing.condition !== saved.condition || existing.lastInspection !== saved.lastInspection;
    if (conditionChanged && saved.lastInspection && can("inspect")) {
      await SATRIA_DB.addInspection({
        assetId: saved.id,
        condition: saved.condition,
        date: saved.lastInspection,
        inspector: "Operator BMN (form aset)",
        note: !existing ? "Pencatatan awal aset." : "Pembaruan kondisi dari formulir aset.",
        recommendation: ""
      });
    }
    await refreshData();
    renderAll();
    closeModal();
    showToast(existing ? "Data aset diperbarui." : "Aset baru berhasil ditambahkan.");
  }

  async function handleInspectionSubmit(form) {
    const data = new FormData(form);
    const result = await SATRIA_DB.addInspection({
      assetId: data.get("assetId"),
      date: data.get("date"),
      condition: data.get("condition"),
      inspector: data.get("inspector"),
      note: data.get("note"),
      recommendation: data.get("recommendation")
    });
    await refreshData();
    renderAll();
    closeModal();
    showToast(result.updatedAsset
      ? "Pemeriksaan kondisi tersimpan dan dashboard diperbarui."
      : "Pemeriksaan tersimpan sebagai riwayat. Kondisi aset tidak diubah karena ada pemeriksaan yang lebih baru.");
  }

  function showFormError(form, message) {
    let node = $(".form-error", form);
    if (!node) {
      node = document.createElement("p");
      node.className = "form-error";
      form.prepend(node);
    }
    node.textContent = message;
    node.setAttribute("role", "alert");
  }

  function downloadText(filename, text, mimeType) {
    const blob = new Blob([text], { type: mimeType || "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 500);
  }

  function csvEscape(value) {
    let text = String(value == null ? "" : value);
    // Cegah "formula injection": sel diawali = + @ atau -teks dijalankan sebagai rumus oleh Excel.
    if (/^[=+@\t\r]/.test(text) || /^-[^\d.,\s]/.test(text)) text = `'${text}`;
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function assetsToCsv(assets) {
    const headers = SATRIA_CONFIG.csvHeaders;
    const rows = assets.map((asset) => [
      asset.code, asset.register, asset.name, asset.category, asset.brand, asset.serialNumber, asset.acquisitionYear,
      asset.acquiredValue, asset.location, asset.responsible, asset.condition, asset.status, asset.notes,
      asset.lastInspection || "", asset.qrToken || ""
    ]);
    return `\ufeff${[headers, ...rows].map((row) => row.map(csvEscape).join(",")).join("\r\n")}`;
  }

  function downloadInventory(assets, filename) {
    downloadText(filename, assetsToCsv(assets), "text/csv;charset=utf-8");
  }

  function detectDelimiter(source) {
    const firstLine = source.split(/\r?\n/, 1)[0] || "";
    const count = (character) => firstLine.split(character).length - 1;
    return count(";") > count(",") ? ";" : ",";
  }

  function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = "";
    let quoted = false;
    const source = String(text || "").replace(/^\uFEFF/, "");
    const delimiter = detectDelimiter(source);
    for (let index = 0; index < source.length; index += 1) {
      const char = source[index];
      const next = source[index + 1];
      if (char === '"') {
        if (quoted && next === '"') {
          field += '"';
          index += 1;
        } else quoted = !quoted;
      } else if (char === delimiter && !quoted) {
        row.push(field);
        field = "";
      } else if (char === "\n" && !quoted) {
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else if (char !== "\r") {
        field += char;
      }
    }
    if (field.length || row.length) {
      row.push(field);
      rows.push(row);
    }
    return rows.filter((item) => item.some((value) => String(value).trim() !== ""));
  }

  function normalizeHeader(value) {
    return String(value || "").trim().toLocaleLowerCase("id").replace(/\s+/g, "_");
  }

  function normalizeCondition(value) {
    const target = String(value || "").trim().toLocaleLowerCase("id");
    return conditions.find((condition) => condition.toLocaleLowerCase("id") === target) || "";
  }

  function parseImportText(text) {
    const rows = parseCsv(text);
    if (!rows.length) return { valid: [], errors: ["Berkas CSV kosong."], total: 0 };
    const headers = rows[0].map(normalizeHeader);
    const required = ["kode_barang", "nup", "nama_barang", "lokasi", "kondisi", "tahun_perolehan", "nilai_perolehan"];
    const missing = required.filter((header) => !headers.includes(header));
    if (missing.length) return { valid: [], errors: [`Kolom wajib tidak ditemukan: ${missing.join(", ")}.`], total: Math.max(0, rows.length - 1) };
    const index = Object.fromEntries(headers.map((header, position) => [header, position]));
    const value = (row, header) => String(row[index[header]] == null ? "" : row[index[header]]).trim();
    const errors = [];
    const valid = [];
    const keys = new Set(state.assets.map((asset) => assetKey(asset.code, asset.register)));
    const inFile = new Set();
    const tokens = new Set(state.assets.map((asset) => String(asset.qrToken || "").toUpperCase()));
    rows.slice(1).forEach((row, offset) => {
      const line = offset + 2;
      const code = value(row, "kode_barang");
      const register = value(row, "nup");
      const name = value(row, "nama_barang");
      const location = value(row, "lokasi");
      const condition = normalizeCondition(value(row, "kondisi"));
      const year = Number(value(row, "tahun_perolehan"));
      const amountText = value(row, "nilai_perolehan");
      // Nilai rupiah: buang pemisah ribuan & desimal ",00" ala Excel Indonesia.
      const amount = amountText ? Number(amountText.replace(/,\d{1,2}$/, "").replace(/[^0-9-]/g, "")) : NaN;
      const lastInspection = value(row, "pemeriksaan_terakhir");
      const qrToken = value(row, "token_qr").toUpperCase();
      const issues = [];
      if (!code || !register || !name || !location) issues.push("kode barang, NUP, nama barang, dan lokasi wajib diisi");
      if (!condition) issues.push("kondisi harus Baik, Rusak Ringan, Rusak Berat, atau Tidak Ditemukan");
      if (!Number.isInteger(year) || year < 1900 || year > new Date().getFullYear()) issues.push("tahun perolehan tidak valid");
      if (!Number.isFinite(amount) || amount < 0) issues.push("nilai perolehan tidak valid");
      if (lastInspection && (!/^\d{4}-\d{2}-\d{2}$/.test(lastInspection) || !localDate(lastInspection) || lastInspection > today())) {
        issues.push("pemeriksaan_terakhir harus berformat TTTT-BB-HH dan tidak melebihi hari ini");
      }
      if (qrToken) {
        if (!/^[0-9A-Z][0-9A-Z $%*+\-.:]{0,24}$/.test(qrToken)) issues.push("token_qr maksimal 25 karakter, diawali huruf/angka, tanpa garis miring");
        else if (tokens.has(qrToken)) issues.push("token_qr sudah dipakai aset lain");
      }
      const key = assetKey(code, register);
      if (keys.has(key) || inFile.has(key)) issues.push("kombinasi kode barang dan NUP duplikat");
      if (issues.length) {
        errors.push(`Baris ${line}: ${issues.join("; ")}.`);
        return;
      }
      inFile.add(key);
      if (qrToken) tokens.add(qrToken);
      valid.push({
        code,
        register,
        name,
        category: value(row, "kategori") || "Lainnya",
        brand: value(row, "merek_model") || "-",
        serialNumber: value(row, "serial_number") || "-",
        acquisitionYear: year,
        acquiredValue: amount,
        location,
        responsible: value(row, "penanggung_jawab") || "-",
        condition,
        status: statuses.find((item) => item.toLocaleLowerCase("id") === value(row, "status").toLocaleLowerCase("id")) || "Aktif",
        notes: value(row, "keterangan"),
        lastInspection,
        qrToken
      });
    });
    return { valid, errors, total: Math.max(0, rows.length - 1) };
  }

  function renderImportPreview() {
    const preview = state.importPreview;
    const node = $("#import-preview");
    if (!preview) {
      node.hidden = true;
      node.innerHTML = "";
      return;
    }
    node.hidden = false;
    const sample = preview.valid.slice(0, 5);
    node.innerHTML = `
      <div class="preview-summary"><div><h3>Hasil validasi berkas</h3><p>${preview.total} baris dibaca. Hanya aset valid yang akan dapat ditambahkan.</p></div><div class="preview-counts"><span class="preview-count">${preview.valid.length} valid</span><span class="preview-count preview-count--error">${preview.errors.length} bermasalah</span></div></div>
      ${sample.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Nama barang</th><th>Kode / NUP</th><th>Lokasi</th><th>Kondisi</th></tr></thead><tbody>${sample.map((asset) => `<tr><td><strong>${escapeHTML(asset.name)}</strong></td><td class="code-cell">${escapeHTML(asset.code)}<span>NUP ${escapeHTML(asset.register)}</span></td><td>${escapeHTML(asset.location)}</td><td>${conditionBadge(asset.condition)}</td></tr>`).join("")}</tbody></table></div>` : ""}
      ${preview.errors.length ? `<div class="import-validation" role="alert"><strong>Baris yang harus diperbaiki</strong><ul>${preview.errors.slice(0, 8).map((error) => `<li>${escapeHTML(error)}</li>`).join("")}${preview.errors.length > 8 ? `<li>… dan ${preview.errors.length - 8} kesalahan lainnya.</li>` : ""}</ul></div>` : ""}
      ${preview.valid.length ? `<div class="page-actions" style="margin-top:14px"><button class="button button--primary" data-action="import-confirm" type="button">Tambahkan ${preview.valid.length} aset valid</button></div>` : ""}
    `;
  }

  async function handleImportFile(file) {
    if (!file) return;
    if (!/\.csv$/i.test(file.name) && file.type && !/csv/.test(file.type)) {
      showToast("Gunakan berkas berformat CSV.", true);
      return;
    }
    const text = await file.text();
    state.importPreview = parseImportText(text);
    renderImportPreview();
  }

  async function confirmImport() {
    if (state.importing || !state.importPreview || !state.importPreview.valid.length) return;
    const count = state.importPreview.valid.length;
    state.importing = true;
    const button = $('[data-action="import-confirm"]');
    if (button) button.disabled = true;
    try {
      await SATRIA_DB.importAssets(state.importPreview.valid);
    } finally {
      state.importing = false;
      if (button) button.disabled = false;
    }
    state.importPreview = null;
    renderImportPreview();
    await refreshData();
    renderAll();
    setRoute("inventory");
    showToast(`${count} aset valid berhasil ditambahkan.`);
  }

  function downloadTemplate() {
    const sample = [
      "3.10.01.01.001", "0001", "Contoh nama barang", "Peralatan TI", "Contoh merek/model", "SERIAL-CONTOH", "2024", "15000000", "Contoh ruangan", "Contoh penanggung jawab", "Baik", "Aktif", "Hapus baris contoh ini sebelum impor data aktual", "", ""
    ];
    const csv = `\ufeff${[SATRIA_CONFIG.csvHeaders, sample].map((row) => row.map(csvEscape).join(",")).join("\r\n")}`;
    downloadText("template-impor-satria-bmn.csv", csv, "text/csv;charset=utf-8");
  }

  function downloadQr(assetId) {
    const asset = state.assets.find((item) => item.id === assetId);
    if (!asset) return;
    try {
      const svg = SATRIA_QR.toSvg(asset.qrToken, `QR Code ${asset.name}`);
      downloadText(`label-qr-${asset.code}-${asset.register}.svg`.replace(/[^a-zA-Z0-9._-]/g, "-"), svg, "image/svg+xml;charset=utf-8");
      showToast("Label QR SVG diunduh.");
    } catch (error) {
      showToast(error.message || "QR tidak dapat diunduh.", true);
    }
  }

  function printQr(assetId) {
    const asset = state.assets.find((item) => item.id === assetId);
    if (!asset) return;
    let svg;
    try { svg = SATRIA_QR.toSvg(asset.qrToken, `QR Code ${asset.name}`); } catch (error) { showToast(error.message, true); return; }
    const popup = window.open("", "_blank", "width=480,height=640");
    if (!popup) {
      showToast("Peramban memblokir jendela cetak. Izinkan pop-up lalu coba kembali.", true);
      return;
    }
    const logoUrl = new URL("assets/logo-256.png", window.location.href).href;
    popup.document.write(`<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Label QR SATRIA BMN</title><style>body{font-family:Arial,sans-serif;margin:0;padding:24px;color:#17211d}.label{width:300px;border:1px solid #17211d;padding:16px;text-align:center}.brand{display:flex;align-items:center;justify-content:center;gap:8px;color:#0f1d3d;font-weight:800;letter-spacing:.08em}.brand img{width:40px;height:40px}.brand span{color:#b8871f}.label h1{font-size:16px;margin:7px 0}.label p{font-size:11px;margin:4px 0;color:#415348}.qr{width:210px;height:210px;margin:14px auto}.qr svg{display:block;width:100%;height:100%}.token{font-family:monospace;font-size:10px}@media print{body{padding:0}.label{border:0}}</style></head><body><div class="label"><div class="brand"><img src="${escapeHTML(logoUrl)}" alt=""><b>SATRIA <span>BMN</span></b></div><h1>${escapeHTML(asset.name)}</h1><p>${escapeHTML(asset.code)} · NUP ${escapeHTML(asset.register)}</p><div class="qr">${svg}</div><p class="token">${escapeHTML(asset.qrToken)}</p><p>Keperluan internal · ${escapeHTML(SATRIA_CONFIG.organization)}</p></div><script>window.onload=function(){window.focus();window.print();};<\/script></body></html>`);
    popup.document.close();
    popup.opener = null;
  }

  function showToast(message, isError) {
    const toast = document.createElement("div");
    toast.className = `toast${isError ? " toast--error" : ""}`;
    toast.textContent = message;
    $("#toast-region").appendChild(toast);
    window.setTimeout(() => toast.remove(), 3600);
  }

  function openScanModal() {
    openModal(`
      <div class="scanner-modal"><h2>Pindai QR aset</h2><p>Arahkan kamera ke label SATRIA BMN. ${isCloud() ? "Detail aset hanya dapat dibuka oleh pegawai yang sudah masuk." : "Detail aset hanya ditampilkan dari data lokal perangkat ini."}</p>
      <div class="scanner-video-wrap" id="scanner-video-wrap"><div class="scanner-placeholder" id="scanner-placeholder">Menyiapkan kamera…</div><video id="scanner-video" muted playsinline hidden></video></div>
      <p class="scanner-status" id="scanner-status" aria-live="polite">Jika kamera tidak tersedia, masukkan token QR secara manual.</p>
      <form class="manual-scan" id="manual-scan-form"><label class="sr-only" for="manual-qr-token">Token QR</label><input id="manual-qr-token" name="token" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Contoh: SATRIA:BMN:001" /><button class="button button--primary" type="submit">Cari aset</button></form></div>
    `);
    startScanner();
  }

  function scannerStatus(message, error) {
    const node = $("#scanner-status");
    if (!node) return;
    node.textContent = message;
    node.classList.toggle("is-error", Boolean(error));
  }

  const scriptLoads = {};

  function loadScript(src) {
    if (!scriptLoads[src]) {
      scriptLoads[src] = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = src;
        script.onload = resolve;
        script.onerror = () => {
          delete scriptLoads[src];
          reject(new Error("Pustaka pemindai QR tidak dapat dimuat."));
        };
        document.head.appendChild(script);
      });
    }
    return scriptLoads[src];
  }

  async function createQrDetector(video) {
    // 1) Pemindai bawaan browser (Chrome/Edge Android, macOS, ChromeOS).
    if (window.BarcodeDetector) {
      try {
        const formats = typeof window.BarcodeDetector.getSupportedFormats === "function"
          ? await window.BarcodeDetector.getSupportedFormats() : ["qr_code"];
        if (formats.includes("qr_code")) {
          const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
          return async () => {
            const results = await detector.detect(video);
            return results && results[0] && results[0].rawValue ? results[0].rawValue : null;
          };
        }
      } catch (error) { /* lanjut ke pemindai cadangan */ }
    }
    // 2) Cadangan jsQR untuk iPhone/iPad, Firefox, dan Chrome Windows.
    await loadScript("js/vendor/jsQR.min.js");
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    return async () => {
      const width = video.videoWidth;
      const height = video.videoHeight;
      if (!width || !height || typeof window.jsQR !== "function") return null;
      const scale = Math.min(1, 720 / Math.max(width, height));
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const image = context.getImageData(0, 0, canvas.width, canvas.height);
      const result = window.jsQR(image.data, image.width, image.height, { inversionAttempts: "dontInvert" });
      return result && result.data ? result.data : null;
    };
  }

  function cameraErrorMessage(error) {
    const name = error && error.name;
    if (name === "NotAllowedError" || name === "SecurityError") return "Izin kamera ditolak. Izinkan kamera di pengaturan browser, atau masukkan token secara manual.";
    if (name === "NotFoundError" || name === "OverconstrainedError") return "Perangkat ini tidak memiliki kamera yang dapat dipakai. Masukkan token secara manual.";
    if (name === "NotReadableError") return "Kamera sedang dipakai aplikasi lain. Tutup aplikasi tersebut lalu coba lagi.";
    return (error && error.message) || "Kamera tidak dapat digunakan. Masukkan token secara manual.";
  }

  async function startScanner() {
    const video = $("#scanner-video");
    const placeholder = $("#scanner-placeholder");
    if (!video) return;
    if (!window.isSecureContext) {
      if (placeholder) placeholder.textContent = "Kamera hanya dapat dipakai melalui HTTPS atau localhost.";
      scannerStatus("Buka aplikasi melalui alamat HTTPS, atau masukkan token QR secara manual.");
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (placeholder) placeholder.textContent = "Browser ini tidak mendukung akses kamera.";
      scannerStatus("Masukkan token QR secara manual atau gunakan browser versi terbaru.");
      return;
    }
    const scanner = { stream: null, timer: null, stopped: false, lastToken: null };
    state.scanner = scanner;
    try {
      const detect = await createQrDetector(video);
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      if (scanner.stopped || state.scanner !== scanner || !$("#scanner-video")) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      scanner.stream = stream;
      video.srcObject = stream;
      video.hidden = false;
      if (placeholder) placeholder.hidden = true;
      await video.play();
      scannerStatus("Kamera aktif. Arahkan ke QR Code.");
      const loop = async () => {
        if (scanner.stopped || state.scanner !== scanner) return;
        if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
          try {
            const token = await detect();
            if (token && token !== scanner.lastToken && !scanner.stopped) {
              scanner.lastToken = token;
              if (await handleScannedToken(token)) return;
              // Token tidak dikenal: tetap memindai, abaikan QR yang sama selama 3 detik.
              window.setTimeout(() => { scanner.lastToken = null; }, 3000);
            }
          } catch (error) { /* frame belum siap; lanjutkan */ }
        }
        if (!scanner.stopped && state.scanner === scanner) scanner.timer = window.setTimeout(loop, 250);
      };
      loop();
    } catch (error) {
      if (scanner.stopped) return;
      stopScanner();
      if (placeholder) { placeholder.hidden = false; placeholder.textContent = "Kamera tidak dapat digunakan."; }
      video.hidden = true;
      scannerStatus(cameraErrorMessage(error), true);
    }
  }

  function stopScanner() {
    const scanner = state.scanner;
    if (!scanner) return;
    scanner.stopped = true;
    if (scanner.timer) window.clearTimeout(scanner.timer);
    if (scanner.stream) scanner.stream.getTracks().forEach((track) => track.stop());
    state.scanner = null;
  }

  async function handleScannedToken(rawToken) {
    const token = String(rawToken || "").trim().toUpperCase();
    if (!token) {
      scannerStatus("Masukkan token QR terlebih dahulu.", true);
      return false;
    }
    const asset = await SATRIA_DB.findAssetByQr(token);
    if (!asset) {
      scannerStatus(`Token "${token.slice(0, 40)}" tidak ditemukan di inventaris${isCloud() ? "" : " perangkat ini"}.`, true);
      return false;
    }
    closeModal();
    setRoute("inventory");
    await openAssetDetail(asset.id);
    showToast(`Aset ditemukan: ${asset.name}.`);
    return true;
  }

  async function deleteAsset(assetId) {
    const asset = state.assets.find((item) => item.id === assetId);
    if (!asset) return;
    const confirmed = window.confirm(`Hapus "${asset.name}" (${asset.code} / NUP ${asset.register}) ${isCloud() ? "dari database? Riwayat pemeriksaan dan serah terima tetap tersimpan sebagai arsip, dan penghapusan tercatat di jejak aktivitas." : "beserta riwayat pemeriksaannya dari perangkat ini?"}\n\nGunakan hanya untuk data yang salah input. Aset yang tidak lagi dipakai sebaiknya diubah statusnya menjadi Nonaktif.`);
    if (!confirmed) return;
    await SATRIA_DB.deleteAsset(asset.id);
    closeModal();
    await refreshData();
    renderAll();
    showToast(`Aset "${asset.name}" dihapus.`);
  }

  async function dispatchAction(action, idValue) {
    if (action === "detail") return openAssetDetail(idValue);
    if (action === "edit") return openAssetForm(idValue);
    if (action === "qr") return openQrModal(idValue);
    if (action === "inspect") return openInspectionForm(idValue);
    if (action === "download-qr") return downloadQr(idValue);
    if (action === "print-qr") return printQr(idValue);
    if (action === "import-confirm") return confirmImport();
    if (action === "delete") return deleteAsset(idValue);
    if (action === "handover") return openHandoverForm(idValue);
    if (action === "account") return openAccountModal();
    if (action === "logout") return logout();
    if (action === "employee-add") return openEmployeeForm();
    if (action === "employee-edit") return openEmployeeForm(idValue);
    if (action === "employee-reset") return resetEmployeeCode(idValue);
    if (action === "copy-code") return copyActivationCode();
  }

  function bindEvents() {
    document.addEventListener("click", (event) => {
      if (document.body.classList.contains("menu-open") && !event.target.closest(".sidebar, #mobile-menu-button")) {
        closeMobileMenu();
        return;
      }
      const route = event.target.closest("[data-route]");
      if (route) {
        setRoute(route.dataset.route);
        return;
      }
      if (event.target.closest("[data-close-modal]")) {
        closeModal();
        return;
      }
      const action = event.target.closest("[data-action]");
      if (action) {
        dispatchAction(action.dataset.action, action.dataset.id).catch((error) => showToast(error.message || "Aksi tidak dapat dilakukan.", true));
      }
    });

    $("#dashboard-add-asset").addEventListener("click", () => openAssetForm());
    $("#inventory-add-asset").addEventListener("click", () => openAssetForm());
    $("#scan-qr-button").addEventListener("click", openScanModal);
    $("#mobile-qr-button").addEventListener("click", openScanModal);
    $("#mobile-menu-button").addEventListener("click", toggleMobileMenu);
    window.addEventListener("hashchange", () => {
      const route = window.location.hash.slice(1) || "dashboard";
      if (!state.signedIn || !canRoute(route)) return;
      if (!$("#modal-layer").hidden) closeModal();
      setRoute(route);
    });
    $("#dismiss-notice").addEventListener("click", () => {
      $(".prototype-notice").hidden = true;
      try { window.localStorage.setItem(`satria-notice-dismissed-${SATRIA_DB.mode}`, "true"); } catch (error) { /* penyimpanan privat dapat diblokir */ }
    });
    $("#inventory-search").addEventListener("input", renderInventory);
    $("#inventory-condition-filter").addEventListener("change", renderInventory);
    $("#inventory-location-filter").addEventListener("change", renderInventory);
    $("#inventory-holder-filter").addEventListener("change", renderInventory);
    $("#employee-search").addEventListener("input", renderEmployees);
    $("#add-employee-button").addEventListener("click", () => openEmployeeForm());
    $("#inventory-clear-filter").addEventListener("click", () => {
      $("#inventory-search").value = "";
      $("#inventory-condition-filter").value = "";
      $("#inventory-location-filter").value = "";
      $("#inventory-holder-filter").value = "";
      renderInventory();
    });
    $("#report-condition-filter").addEventListener("change", renderReports);
    $("#report-location-filter").addEventListener("change", renderReports);
    $("#report-status-filter").addEventListener("change", renderReports);
    $("#export-inventory-button").addEventListener("click", () => {
      downloadInventory(getInventoryFiltered(), `inventaris-satria-bmn-${today()}.csv`);
      showToast("Inventaris sesuai filter diunduh sebagai CSV.");
    });
    $("#monitoring-export-button").addEventListener("click", () => {
      const csv = `\ufeff${[["nama_barang", "kode_barang", "nup", "lokasi", "kondisi", "pemeriksaan_terakhir", "status_pemeriksaan"], ...state.assets.map((asset) => [asset.name, asset.code, asset.register, asset.location, asset.condition, asset.lastInspection, inspectionState(asset).label])].map((row) => row.map(csvEscape).join(",")).join("\r\n")}`;
      downloadText(`monitoring-kondisi-satria-bmn-${today()}.csv`, csv, "text/csv;charset=utf-8");
      showToast("Rekap monitoring diunduh.");
    });
    $("#report-export-button").addEventListener("click", () => {
      downloadInventory(getReportFiltered(), `laporan-inventaris-satria-bmn-${today()}.csv`);
      showToast("Laporan sesuai filter diunduh sebagai CSV.");
    });
    $("#report-print-button").addEventListener("click", () => window.print());
    $("#download-template-button").addEventListener("click", downloadTemplate);
    $("#import-file-input").addEventListener("change", (event) => {
      const file = event.target.files[0];
      handleImportFile(file)
        .catch((error) => showToast(error.message || "Berkas tidak dapat dibaca.", true))
        .finally(() => { event.target.value = ""; });
    });
    $("#reset-demo-button").addEventListener("click", async () => {
      const confirmed = window.confirm("Pulihkan seluruh data lokal menjadi 7 data contoh? Data yang telah diimpor di perangkat ini akan dihapus.");
      if (!confirmed) return;
      try {
        await SATRIA_DB.resetDemo();
        state.importPreview = null;
        renderImportPreview();
        await refreshData();
        renderAll();
        showToast("Data lokal dipulihkan ke data contoh.");
      } catch (error) {
        showToast(error.message || "Data contoh tidak dapat dipulihkan.", true);
      }
    });

    document.addEventListener("submit", (event) => {
      const form = event.target;
      const guarded = (handler, fallback) => {
        event.preventDefault();
        if (form.dataset.busy === "true") return;
        form.dataset.busy = "true";
        const previousError = $(".form-error", form);
        if (previousError) previousError.remove();
        const buttons = $$("button[type=submit]", form);
        buttons.forEach((button) => { button.disabled = true; });
        handler(form)
          .catch((error) => showFormError(form, error.message || fallback))
          .finally(() => {
            form.dataset.busy = "false";
            buttons.forEach((button) => { button.disabled = false; });
          });
      };
      if (form.matches("#asset-form")) guarded(handleAssetSubmit, "Data aset tidak dapat disimpan.");
      if (form.matches("#inspection-form")) guarded(handleInspectionSubmit, "Pemeriksaan tidak dapat disimpan.");
      if (form.matches("#handover-form")) guarded(handleHandoverSubmit, "Serah terima tidak dapat disimpan.");
      if (form.matches("#employee-form")) guarded(handleEmployeeSubmit, "Data pegawai tidak dapat disimpan.");
      if (form.matches("#password-form")) guarded(handlePasswordSubmit, "Password tidak dapat diganti.");
      if (form.matches("#login-form")) guarded(handleLogin, "Tidak dapat masuk.");
      if (form.matches("#setup-form")) guarded(handleSetup, "Setup admin gagal.");
      if (event.target.matches("#manual-scan-form")) {
        event.preventDefault();
        const token = new FormData(event.target).get("token");
        handleScannedToken(token).catch((error) => scannerStatus(error.message || "Token tidak dapat diperiksa.", true));
      }
    });

    document.addEventListener("keydown", (event) => {
      const modalOpen = !$("#modal-layer").hidden;
      if (event.key === "Escape") {
        if (modalOpen) closeModal();
        else closeMobileMenu();
        return;
      }
      if (event.key === "Tab" && modalOpen) {
        const focusable = $$("#modal button:not([disabled]), #modal input:not([type=hidden]), #modal select, #modal textarea, #modal a[href]")
          .filter((node) => node.offsetParent !== null);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    });
  }

  // ===================== Serah terima (pemegang barang) =====================
  function openHandoverForm(assetId) {
    const asset = state.assets.find((item) => item.id === assetId);
    if (!asset) return;
    const current = asset.holder ? asset.holder.nip : "";
    const options = activeEmployees().filter((employee) => employee.nip !== current)
      .map((employee) => `<option value="${escapeHTML(employee.nip)}">${escapeHTML(employee.name)} · NIP ${escapeHTML(employee.nip)}${employee.unit ? ` · ${escapeHTML(employee.unit)}` : ""}</option>`).join("");
    openModal(`
      <div class="modal-heading"><h2>Serah terima barang</h2><p>${escapeHTML(asset.name)} · ${escapeHTML(asset.code)} / NUP ${escapeHTML(asset.register)}</p></div>
      <form class="inspection-form" id="handover-form">
        <input type="hidden" name="assetId" value="${escapeHTML(asset.id)}" />
        <div class="form-field form-field--full"><label for="handover-from">Pemegang saat ini</label><input id="handover-from" readonly value="${escapeHTML(personText(asset.holder, "Belum ada pemegang"))}" /></div>
        <div class="form-field form-field--full"><label for="handover-to">Diserahkan kepada <span aria-hidden="true">*</span></label><select id="handover-to" name="toNip" required><option value="" disabled selected>Pilih pegawai penerima</option>${options}${asset.holder ? '<option value="__none__">Dikembalikan ke gudang / tanpa pemegang</option>' : ""}</select></div>
        <div class="form-field"><label for="handover-date">Tanggal serah terima <span aria-hidden="true">*</span></label><input id="handover-date" name="date" required type="date" max="${today()}" value="${today()}" /></div>
        <div class="form-field form-field--full"><label for="handover-note">Catatan / nomor berita acara</label><textarea id="handover-note" name="note" maxlength="1000" placeholder="Contoh: BAST No. 12/BMN/2026, kondisi baik dan lengkap dengan charger"></textarea><span class="form-hint">Tercatat atas nama ${escapeHTML(personText(SATRIA_DB.session))} dan tidak dapat dihapus.</span></div>
        <div class="form-actions"><button class="button button--secondary" type="button" data-close-modal="true">Batal</button><button class="button button--primary" type="submit">Simpan serah terima</button></div>
      </form>
    `);
  }

  async function handleHandoverSubmit(form) {
    const data = new FormData(form);
    const toNip = data.get("toNip");
    if (!toNip) throw new Error("Pilih pegawai penerima.");
    const assetId = data.get("assetId");
    await SATRIA_DB.transferHolder(assetId, toNip === "__none__" ? "" : toNip, data.get("date"), data.get("note"));
    await refreshData();
    renderAll();
    closeModal();
    await openAssetDetail(assetId);
    showToast("Serah terima tercatat.");
  }

  // ===================== Pegawai & akses (admin) =====================
  function getEmployeeFiltered() {
    const term = $("#employee-search").value.trim().toLocaleLowerCase("id");
    return state.employees.filter((employee) => !term || [employee.name, employee.nip, employee.position, employee.unit]
      .join(" ").toLocaleLowerCase("id").includes(term));
  }

  function renderEmployees() {
    if (!isCloud() || !can("manageEmployees")) {
      $("#employee-table-body").innerHTML = "";
      return;
    }
    const employees = getEmployeeFiltered();
    const held = state.assets.reduce((groups, asset) => {
      if (asset.holder) groups[asset.holder.nip] = (groups[asset.holder.nip] || 0) + 1;
      return groups;
    }, {});
    const myUid = SATRIA_DB.session ? SATRIA_DB.session.uid : "";
    $("#employee-result-count").textContent = `${employees.length} dari ${state.employees.length} pegawai`;
    $("#employee-table-body").innerHTML = employees.length ? employees.map((employee) => {
      const nip = escapeHTML(employee.nip);
      const self = employee.uid === myUid;
      return `<tr>
        <td class="cell-main"><div class="asset-cell"><span class="asset-symbol" aria-hidden="true">${escapeHTML(employee.name.charAt(0).toUpperCase())}</span><div><strong>${escapeHTML(employee.name)}${self ? " (Anda)" : ""}</strong><span>NIP ${nip}</span></div></div></td>
        <td data-label="Jabatan / unit">${escapeHTML(employee.position || "-")}<span class="muted-cell">${escapeHTML(employee.unit || "-")}</span></td>
        <td data-label="Peran"><span class="role-badge role-badge--${escapeHTML(employee.role)}">${escapeHTML(SATRIA_DB.roles[employee.role] || employee.role)}</span></td>
        <td data-label="Status"><span class="status-badge status-badge--${employee.active ? "baik" : "missing"}">${employee.active ? "Aktif" : "Nonaktif"}</span></td>
        <td data-label="Barang dipegang">${held[employee.nip] || 0} aset</td>
        <td class="cell-actions"><div class="table-actions">
          <button class="table-action" data-action="employee-edit" data-id="${nip}" type="button">Ubah</button>
          ${self ? "" : `<button class="table-action" data-action="employee-reset" data-id="${nip}" type="button">Kode baru</button>`}
        </div></td>
      </tr>`;
    }).join("") : `<tr><td colspan="6"><p class="empty-state">${state.employees.length ? "Tidak ada pegawai yang sesuai pencarian." : "Belum ada pegawai terdaftar."}</p></td></tr>`;
  }

  function roleOptions(selected) {
    return Object.entries(SATRIA_DB.roles).map(([value, label]) => `<option value="${value}"${value === selected ? " selected" : ""}>${escapeHTML(label)}</option>`).join("");
  }

  function openEmployeeForm(nip) {
    const existing = nip ? state.employees.find((employee) => employee.nip === nip) : null;
    if (nip && !existing) return;
    const employee = existing || { nip: "", name: "", position: "", unit: "", role: "operator", active: true };
    const self = existing && SATRIA_DB.session && existing.uid === SATRIA_DB.session.uid;
    openModal(`
      <div class="modal-heading"><h2>${existing ? "Ubah data pegawai" : "Daftarkan pegawai"}</h2><p>${existing ? `NIP ${escapeHTML(employee.nip)}` : "Gunakan NIP sesuai SK/kartu pegawai. Setelah disimpan, sistem menampilkan kode aktivasi sekali pakai untuk diberikan langsung kepada pegawai."}</p></div>
      <form class="asset-form" id="employee-form">
        <input type="hidden" name="mode" value="${existing ? "edit" : "create"}" />
        <div class="form-field"><label for="employee-nip">NIP <span aria-hidden="true">*</span></label><input id="employee-nip" name="nip" required inputmode="numeric" pattern="[0-9 ]{8,24}" maxlength="24" value="${escapeHTML(employee.nip)}" ${existing ? "readonly" : ""} placeholder="18 digit tanpa spasi" /></div>
        <div class="form-field"><label for="employee-name">Nama lengkap <span aria-hidden="true">*</span></label><input id="employee-name" name="name" required maxlength="120" value="${escapeHTML(employee.name)}" /></div>
        <div class="form-field"><label for="employee-position">Jabatan</label><input id="employee-position" name="position" maxlength="120" value="${escapeHTML(employee.position)}" placeholder="Contoh: Pengelola BMN" /></div>
        <div class="form-field"><label for="employee-unit">Bidang / seksi</label><input id="employee-unit" name="unit" maxlength="120" value="${escapeHTML(employee.unit)}" placeholder="Contoh: Seksi Pembinaan" /></div>
        <div class="form-field"><label for="employee-role">Peran di SATRIA BMN</label><select id="employee-role" name="role" ${self ? "disabled" : ""}>${roleOptions(employee.role)}</select>${self ? `<input type="hidden" name="role" value="${escapeHTML(employee.role)}" />` : ""}</div>
        ${existing ? `<div class="form-field"><label for="employee-active">Status akun</label><select id="employee-active" name="active" ${self ? "disabled" : ""}><option value="true"${employee.active ? " selected" : ""}>Aktif</option><option value="false"${employee.active ? "" : " selected"}>Nonaktif (tidak dapat login)</option></select>${self ? '<input type="hidden" name="active" value="true" />' : ""}</div>` : ""}
        <div class="form-field form-field--full"><div class="role-help"><strong>Hak akses peran</strong><ul><li><b>Admin</b>: semua fitur, termasuk mengelola pegawai dan menghapus aset.</li><li><b>Operator BMN</b>: tambah/ubah/impor aset, serah terima, dan pemeriksaan.</li><li><b>Pemeriksa</b>: melihat aset dan mencatat pemeriksaan kondisi.</li><li><b>Pimpinan</b>: hanya melihat data, laporan, dan jejak aktivitas.</li></ul></div></div>
        <div class="form-actions"><button class="button button--secondary" type="button" data-close-modal="true">Batal</button><button class="button button--primary" type="submit">${existing ? "Simpan perubahan" : "Daftarkan & buat kode aktivasi"}</button></div>
      </form>
    `);
  }

  function showActivationCode(employee, code, isReset) {
    openModal(`
      <div class="activation-result">
        <div class="modal-heading"><h2>${isReset ? "Kode aktivasi baru" : "Pegawai berhasil didaftarkan"}</h2><p>${escapeHTML(employee.name)} · NIP ${escapeHTML(employee.nip)}</p></div>
        <p class="activation-label">Kode aktivasi (hanya ditampilkan sekali)</p>
        <div class="activation-code" id="activation-code">${escapeHTML(code)}</div>
        <ol class="activation-steps">
          <li>Berikan kode ini <strong>secara langsung</strong> kepada pegawai (jangan dikirim ke grup).</li>
          <li>Pegawai membuka SATRIA BMN, masuk dengan <strong>NIP</strong> dan kode ini sebagai password.</li>
          <li>Pegawai langsung diminta membuat password baru miliknya sendiri.</li>
        </ol>
        ${isReset ? '<p class="form-hint">Akun login lama pegawai ini sudah dinonaktifkan.</p>' : ""}
        <div class="form-actions"><button class="button button--secondary" data-action="copy-code" type="button">Salin kode</button><button class="button button--primary" type="button" data-close-modal="true">Selesai</button></div>
      </div>
    `);
  }

  async function copyActivationCode() {
    const node = $("#activation-code");
    if (!node) return;
    try {
      await navigator.clipboard.writeText(node.textContent.trim());
      showToast("Kode aktivasi disalin.");
    } catch (error) {
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      showToast("Salin otomatis tidak tersedia. Kode sudah diseleksi, tekan Ctrl+C.");
    }
  }

  async function handleEmployeeSubmit(form) {
    const data = new FormData(form);
    const record = {
      nip: String(data.get("nip") || "").replace(/\s+/g, ""),
      name: data.get("name"),
      position: data.get("position"),
      unit: data.get("unit"),
      role: data.get("role")
    };
    if (data.get("mode") === "edit") {
      await SATRIA_DB.updateEmployee(record.nip, { ...record, active: data.get("active") !== "false" });
      await refreshData();
      renderAll();
      closeModal();
      showToast("Data pegawai diperbarui.");
      return;
    }
    const code = await SATRIA_DB.createEmployee(record);
    await refreshData();
    renderAll();
    showActivationCode(record, code, false);
  }

  async function resetEmployeeCode(nip) {
    const employee = state.employees.find((item) => item.nip === nip);
    if (!employee) return;
    const confirmed = window.confirm(`Terbitkan kode aktivasi baru untuk ${employee.name} (NIP ${employee.nip})?\n\nGunakan bila pegawai lupa password. Password lamanya langsung tidak berlaku.`);
    if (!confirmed) return;
    const code = await SATRIA_DB.resetEmployeePassword(nip);
    await refreshData();
    renderAll();
    showActivationCode(employee, code, true);
  }

  // ===================== Akun & autentikasi =====================
  function passwordFields(currentLabel) {
    return `
      <div class="form-field form-field--full"><label for="password-current">${currentLabel}</label><input id="password-current" name="current" type="password" required autocomplete="current-password" /></div>
      <div class="form-field form-field--full"><label for="password-new">Password baru <span aria-hidden="true">*</span></label><input id="password-new" name="password" type="password" required minlength="8" autocomplete="new-password" /><span class="form-hint">Minimal 8 karakter. Jangan gunakan NIP atau tanggal lahir.</span></div>
      <div class="form-field form-field--full"><label for="password-confirm">Ulangi password baru <span aria-hidden="true">*</span></label><input id="password-confirm" name="confirm" type="password" required minlength="8" autocomplete="new-password" /></div>`;
  }

  function openAccountModal() {
    if (!isCloud()) {
      openModal(`<div class="modal-heading"><h2>Mode prototipe lokal</h2><p>Aplikasi berjalan tanpa login karena database Firebase belum dikonfigurasi. Semua data hanya tersimpan di browser perangkat ini.</p></div>
        <p class="account-help">Untuk mengaktifkan login pegawai dan database terpusat, ikuti <strong>PANDUAN-FIREBASE.md</strong> di repositori.</p>
        <div class="form-actions"><button class="button button--primary" type="button" data-close-modal="true">Tutup</button></div>`);
      return;
    }
    const session = SATRIA_DB.session;
    openModal(`
      <div class="modal-heading"><h2>Akun saya</h2><p>${escapeHTML(session.name)} · NIP ${escapeHTML(session.nip)} · ${escapeHTML(SATRIA_DB.roles[session.role] || session.role)}</p></div>
      <form class="inspection-form" id="password-form">
        <input type="hidden" name="forced" value="false" />
        <div class="form-field form-field--full"><h3 class="form-section-title">Ganti password</h3></div>
        ${passwordFields("Password saat ini")}
        <div class="form-actions"><button class="button button--danger-ghost" type="button" data-action="logout">Keluar</button><button class="button button--primary" type="submit">Simpan password</button></div>
      </form>
    `);
  }

  async function handlePasswordSubmit(form) {
    const data = new FormData(form);
    if (data.get("password") !== data.get("confirm")) throw new Error("Konfirmasi password baru tidak sama.");
    await SATRIA_DB.changePassword(data.get("current"), data.get("password"));
    if (data.get("forced") === "true") {
      await enterApp();
      showToast("Password tersimpan. Selamat datang di SATRIA BMN.");
      return;
    }
    closeModal();
    showToast("Password berhasil diganti.");
  }

  function showAuth(view, message) {
    state.signedIn = false;
    document.body.classList.remove("is-signed-in");
    const notice = message ? `<p class="auth-message" role="status">${escapeHTML(message)}</p>` : "";
    let html = "";
    if (view === "setup") {
      html = `<h1>Setup admin pertama</h1>
        <p class="auth-lead">Database masih kosong. Buat akun admin pertama dengan <strong>kode setup</strong> yang Anda tulis di aturan Firestore (lihat PANDUAN-FIREBASE.md). Langkah ini hanya dapat dilakukan sekali.</p>${notice}
        <form class="auth-form" id="setup-form">
          <div class="form-field"><label for="setup-code">Kode setup</label><input id="setup-code" name="code" type="password" required minlength="12" autocomplete="off" /></div>
          <div class="form-field"><label for="setup-org">Nama satuan kerja</label><input id="setup-org" name="organization" required maxlength="120" value="${escapeHTML(SATRIA_CONFIG.organization)}" /></div>
          <div class="form-field"><label for="setup-nip">NIP admin</label><input id="setup-nip" name="nip" required inputmode="numeric" pattern="[0-9 ]{8,24}" maxlength="24" autocomplete="username" /></div>
          <div class="form-field"><label for="setup-name">Nama lengkap</label><input id="setup-name" name="name" required maxlength="120" /></div>
          <div class="form-field"><label for="setup-position">Jabatan</label><input id="setup-position" name="position" maxlength="120" placeholder="Contoh: Kasubsi Pengelolaan BMN" /></div>
          <div class="form-field"><label for="setup-unit">Bidang / seksi</label><input id="setup-unit" name="unit" maxlength="120" placeholder="Contoh: Seksi Pembinaan" /></div>
          <div class="form-field"><label for="setup-password">Password admin</label><input id="setup-password" name="password" type="password" required minlength="8" autocomplete="new-password" /></div>
          <div class="form-field"><label for="setup-confirm">Ulangi password</label><input id="setup-confirm" name="confirm" type="password" required minlength="8" autocomplete="new-password" /></div>
          <button class="button button--primary auth-submit" type="submit">Buat akun admin</button>
        </form>`;
    } else if (view === "change-password") {
      const session = SATRIA_DB.session;
      html = `<h1>Buat password baru</h1>
        <p class="auth-lead">Halo, <strong>${escapeHTML(session ? session.name : "")}</strong>. Anda masuk menggunakan kode aktivasi. Buat password pribadi sebelum melanjutkan.</p>${notice}
        <form class="auth-form" id="password-form">
          <input type="hidden" name="forced" value="true" />
          ${passwordFields("Kode aktivasi")}
          <button class="button button--primary auth-submit" type="submit">Simpan & lanjutkan</button>
          <button class="button button--ghost auth-submit" type="button" data-action="logout">Batal & keluar</button>
        </form>`;
    } else if (view === "error") {
      html = `<h1>Tidak dapat terhubung</h1><p class="auth-message auth-message--error" role="alert">${escapeHTML(message || "Server tidak dapat dihubungi.")}</p>
        <button class="button button--primary auth-submit" type="button" onclick="location.reload()">Coba lagi</button>`;
    } else {
      html = `<h1>Masuk</h1>
        <p class="auth-lead">Gunakan NIP dan password Anda. Pegawai baru: masukkan <strong>kode aktivasi</strong> dari admin sebagai password.</p>${notice}
        <form class="auth-form" id="login-form">
          <div class="form-field"><label for="login-nip">NIP</label><input id="login-nip" name="nip" required inputmode="numeric" autocomplete="username" pattern="[0-9 ]{8,24}" maxlength="24" placeholder="Contoh: 199001012015031001" /></div>
          <div class="form-field"><label for="login-password">Password / kode aktivasi</label><input id="login-password" name="password" type="password" required autocomplete="current-password" /></div>
          <button class="button button--primary auth-submit" type="submit">Masuk</button>
        </form>
        <p class="auth-help">Lupa password? Hubungi admin SATRIA BMN untuk mendapatkan kode aktivasi baru.</p>`;
    }
    $("#auth-content").innerHTML = html;
    const field = $("#auth-content input:not([type=hidden])");
    if (field) window.setTimeout(() => field.focus(), 0);
  }

  async function handleLogin(form) {
    const data = new FormData(form);
    await SATRIA_DB.signIn(data.get("nip"), data.get("password"));
    await afterSignIn();
  }

  async function handleSetup(form) {
    const data = new FormData(form);
    if (data.get("password") !== data.get("confirm")) throw new Error("Konfirmasi password tidak sama.");
    await SATRIA_DB.completeSetup({
      code: data.get("code"),
      organization: data.get("organization"),
      nip: data.get("nip"),
      name: data.get("name"),
      position: data.get("position"),
      unit: data.get("unit"),
      password: data.get("password")
    });
    state.setupDone = true;
    await afterSignIn();
    showToast("Akun admin dibuat. Selanjutnya daftarkan pegawai di menu Pegawai & akses.");
  }

  async function afterSignIn() {
    const session = SATRIA_DB.session;
    if (!session) {
      showAuth("login");
      return;
    }
    if (session.mustChangePassword) {
      showAuth("change-password");
      return;
    }
    await enterApp();
  }

  async function enterApp() {
    await refreshData();
    state.signedIn = true;
    document.body.classList.add("is-signed-in");
    $("#auth-content").innerHTML = "";
    renderAll();
    const initialRoute = window.location.hash.slice(1);
    setRoute(canRoute(initialRoute) ? initialRoute : "dashboard");
    try {
      if (window.localStorage.getItem(`satria-notice-dismissed-${SATRIA_DB.mode}`) === "true") $(".prototype-notice").hidden = true;
    } catch (error) { /* mode privat mungkin membatasi localStorage */ }
    if (isCloud()) resetIdleTimer();
  }

  function lockApp(message) {
    window.clearTimeout(state.idleTimer);
    window.clearTimeout(state.refreshTimer);
    closeModal();
    state.assets = [];
    state.audit = [];
    state.employees = [];
    state.importPreview = null;
    renderImportPreview();
    renderAll();
    showAuth(state.setupDone ? "login" : "setup", message);
  }

  async function logout(message) {
    if (!isCloud()) return;
    await SATRIA_DB.signOut();
    lockApp(message || "Anda telah keluar.");
  }

  function resetIdleTimer() {
    if (!state.signedIn || !isCloud()) return;
    window.clearTimeout(state.idleTimer);
    state.idleTimer = window.setTimeout(() => {
      logout("Anda dikeluarkan otomatis setelah 30 menit tidak aktif.").catch(() => {});
    }, IDLE_LIMIT_MS);
  }

  function handleBackendChange(event) {
    if (event && event.signedOut) {
      if (state.signedIn) lockApp("Sesi Anda berakhir. Silakan masuk kembali.");
      return;
    }
    if (!state.signedIn) return;
    // Data berubah (oleh Anda atau pegawai lain): segarkan tampilan, tanpa menutup jendela yang terbuka.
    window.clearTimeout(state.refreshTimer);
    state.refreshTimer = window.setTimeout(() => {
      refreshData().then(renderAll).catch(() => {});
    }, 300);
  }

  async function chooseBackend() {
    const local = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
    state.emulator = local && new URLSearchParams(window.location.search).get("emulator") === "1";
    const config = state.emulator
      ? { apiKey: "demo-api-key", projectId: "demo-satria", authDomain: "demo-satria.firebaseapp.com", appId: "demo" }
      : window.SATRIA_FIREBASE;
    if (!config) return;
    const module = await import(new URL("js/cloud.js", document.baseURI).href);
    window.SATRIA_DB = module.createCloudBackend(config, state.emulator ? { emulator: { host: window.location.hostname } } : {});
  }

  async function boot() {
    let cloud = false;
    try {
      await chooseBackend();
      cloud = isCloud();
      bindEvents();
      if (cloud) {
        ["pointerdown", "keydown", "scroll", "touchstart"].forEach((type) => {
          document.addEventListener(type, () => {
            if (!state.idleThrottle) {
              state.idleThrottle = window.setTimeout(() => { state.idleThrottle = null; }, 15000);
              resetIdleTimer();
            }
          }, { passive: true, capture: true });
        });
        SATRIA_DB.onChange(handleBackendChange);
        const result = await SATRIA_DB.initialize();
        state.setupDone = result.setupDone;
        if (result.session) await afterSignIn();
        else showAuth(result.setupDone ? "login" : "setup");
        return;
      }
      await SATRIA_DB.initialize();
      await enterApp();
    } catch (error) {
      if (cloud) {
        showAuth("error", error.message);
        return;
      }
      document.body.innerHTML = `<main style="max-width:680px;margin:60px auto;padding:24px;font-family:system-ui"><h1>SATRIA BMN tidak dapat dimulai</h1><p>${escapeHTML(error.message || "Penyimpanan lokal tidak tersedia.")}</p><p>Gunakan browser modern dan buka aplikasi melalui server lokal.</p></main>`;
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
