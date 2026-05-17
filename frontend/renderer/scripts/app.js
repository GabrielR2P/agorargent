const API = "http://localhost:8000";

// ─── Storage helpers ──────────────────────────────────────────────────────────

function getToken() { return localStorage.getItem("token"); }
function getUser()  { return JSON.parse(localStorage.getItem("user") || "null"); }

function setSession(token, user) {
  localStorage.setItem("token", token);
  localStorage.setItem("user", JSON.stringify(user));
}

function logout() {
  localStorage.removeItem("token");
  localStorage.removeItem("user");
  window.location.href = "index.html";
}

// ─── Authenticated fetch ───────────────────────────────────────────────────────

async function fetchWithAuth(url, options = {}) {
  const token = getToken();
  const isFormData = options.body instanceof FormData;
  const headers = {
    ...(isFormData ? {} : { "Content-Type": "application/json" }),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };
  const res = await fetch(`${API}${url}`, { ...options, headers });
  if (res.status === 401) { logout(); return null; }
  return res;
}

// ─── Auth ─────────────────────────────────────────────────────────────────────

async function login(email, password) {
  const res = await fetch(`${API}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    const error = await res.json().catch(() => ({}));
    throw new Error(typeof error.detail === "string" ? error.detail : "Identifiants incorrects");
  }
  const { access_token } = await res.json();
  const payload = JSON.parse(atob(access_token.split(".")[1]));
  setSession(access_token, { email: payload.email, id: payload.sub, role: payload.role });
  return payload;
}

// ─── Période globale ──────────────────────────────────────────────────────────

window.periodeFiltree = { dateDebut: null, dateFin: null };

function _computePeriode(mode) {
  const now = new Date();
  const pad = n => String(n).padStart(2, "0");
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  switch (mode) {
    case "mois": {
      const debut = new Date(now.getFullYear(), now.getMonth(), 1);
      const fin   = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      return { dateDebut: ymd(debut), dateFin: ymd(fin) };
    }
    case "3mois": {
      const debut = new Date(now.getFullYear(), now.getMonth() - 2, 1);
      return { dateDebut: ymd(debut), dateFin: ymd(now) };
    }
    case "6mois": {
      const debut = new Date(now.getFullYear(), now.getMonth() - 5, 1);
      return { dateDebut: ymd(debut), dateFin: ymd(now) };
    }
    case "annee": {
      return { dateDebut: `${now.getFullYear()}-01-01`, dateFin: `${now.getFullYear()}-12-31` };
    }
    default:
      return { dateDebut: null, dateFin: null };
  }
}

function _periodeParams(extra = {}) {
  const { dateDebut, dateFin } = window.periodeFiltree;
  const p = new URLSearchParams();
  if (dateDebut) p.set("date_debut", dateDebut);
  if (dateFin)   p.set("date_fin", dateFin);
  Object.entries(extra).forEach(([k, v]) => { if (v != null && v !== "") p.set(k, v); });
  const qs = p.toString();
  return qs ? "?" + qs : "";
}

function _getPeriodeLabel() {
  const { dateDebut, dateFin } = window.periodeFiltree;
  if (!dateDebut && !dateFin) return "Toute la période";
  if (dateDebut && dateFin)   return `${formatDate(dateDebut)} → ${formatDate(dateFin)}`;
  if (dateDebut)               return `Depuis le ${formatDate(dateDebut)}`;
  return `Jusqu'au ${formatDate(dateFin)}`;
}

function initPeriodeBar() {
  window.periodeFiltree = _computePeriode("mois");
  _updatePeriodeActiveLabel();

  const sel   = document.getElementById("periode-select");
  const perso = document.getElementById("periode-perso");
  const btn   = document.getElementById("btn-periode-appliquer");

  sel?.addEventListener("change", () => {
    perso?.classList.toggle("hidden", sel.value !== "perso");
  });

  btn?.addEventListener("click", () => {
    if (sel.value === "perso") {
      window.periodeFiltree = {
        dateDebut: document.getElementById("periode-debut").value || null,
        dateFin:   document.getElementById("periode-fin").value   || null,
      };
    } else {
      window.periodeFiltree = _computePeriode(sel.value);
    }
    _updatePeriodeActiveLabel();
    const section = document.querySelector(".nav-item.active")?.dataset.section;
    const loaders = {
      accueil: loadDashboardStats, transactions: loadTransactions,
      evenements: loadEvenements, subventions: loadSubventions,
    };
    loaders[section]?.();
  });
}

function _updatePeriodeActiveLabel() {
  const el = document.getElementById("periode-active-label");
  if (el) el.textContent = _getPeriodeLabel();
}

// ─── Dashboard stats ───────────────────────────────────────────────────────────

function renderSoldeParCompte(comptes) {
  const el = document.getElementById("solde-par-compte");
  if (!el) return;
  const actifs = comptes.filter(c => c.actif);
  if (!actifs.length) {
    el.innerHTML = '<span class="table-empty">Aucun compte actif.</span>';
    return;
  }
  el.innerHTML = actifs.map(c => `
    <div class="solde-compte-item">
      <span class="solde-compte-nom">${escHtml(c.nom)}</span>
      <span class="solde-compte-type">${escHtml(c.type)}</span>
      <span class="solde-compte-montant ${(c.solde_reel ?? 0) >= 0 ? "solde-positif" : "solde-negatif"}">
        ${formatEur(c.solde_reel ?? 0)}
      </span>
    </div>`).join("");
}

async function loadDashboardStats() {
  setStat("stat-recettes-mois", _getPeriodeLabel());
  setStat("stat-depenses-mois", _getPeriodeLabel());

  const qs = _periodeParams();
  const [txRes, membresRes, comptesRes] = await Promise.all([
    fetchWithAuth("/transactions" + qs),
    fetchWithAuth("/membres"),
    fetchWithAuth("/comptes-bancaires"),
  ]);

  if (comptesRes?.ok) {
    const comptes = await comptesRes.json();
    _comptesCache = comptes;
    const solde = comptes.filter(c => c.actif).reduce((acc, c) => acc + (c.solde_reel ?? 0), 0);
    setStat("stat-solde", formatEur(solde));
    renderSoldeParCompte(comptes);
    if (document.getElementById("comptes-tbody")) renderCompteRows(comptes);
  } else {
    setStat("stat-solde", "–");
  }

  if (txRes?.ok) {
    const transactions = await txRes.json();
    const realTx = transactions.filter(t => t.type_special !== "virement");
    setStat("stat-recettes", formatEur(realTx.filter(t => t.type === "recette").reduce((s, t) => s + t.montant, 0)));
    setStat("stat-depenses", formatEur(realTx.filter(t => t.type === "depense").reduce((s, t) => s + t.montant, 0)));
  } else {
    ["stat-recettes", "stat-depenses"].forEach(id => setStat(id, "–"));
  }

  if (membresRes?.ok) {
    setStat("stat-membres", (await membresRes.json()).length.toString());
  } else {
    setStat("stat-membres", "–");
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function setStat(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

function formatEur(amount) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(amount);
}

function formatDate(str) {
  if (!str) return "—";
  return new Date(str).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function escHtml(str) {
  return String(str ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function showError(id, msg) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
}

function hideError(id) { document.getElementById(id)?.classList.remove("show"); }
function openModal(id)  { document.getElementById(id)?.classList.remove("hidden"); }
function closeModal(id) { document.getElementById(id)?.classList.add("hidden"); }

function bindModalClose(overlayId, ...closeBtnIds) {
  document.getElementById(overlayId)
    ?.addEventListener("click", e => { if (e.target === e.currentTarget) closeModal(overlayId); });
  closeBtnIds.forEach(btnId =>
    document.getElementById(btnId)?.addEventListener("click", () => closeModal(overlayId)));
}

async function apiPost(url, body) {
  return fetchWithAuth(url, { method: "POST", body: JSON.stringify(body) });
}

async function apiPut(url, body) {
  return fetchWithAuth(url, { method: "PUT", body: JSON.stringify(body) });
}

async function apiDelete(url) {
  return fetchWithAuth(url, { method: "DELETE" });
}

function apiErrMsg(err, fallback = "Erreur lors de l'enregistrement.") {
  return typeof err?.detail === "string" ? err.detail : fallback;
}

// ─── Sort + Filter utilities ──────────────────────────────────────────────────

function sortTable(data, key, direction) {
  return [...data].sort((a, b) => {
    let va = a[key] ?? "";
    let vb = b[key] ?? "";
    if (typeof va === "number" || typeof vb === "number") {
      va = Number(va) || 0; vb = Number(vb) || 0;
      return direction === "asc" ? va - vb : vb - va;
    }
    if (typeof va === "boolean") {
      if (va === vb) return 0;
      return direction === "asc" ? (va ? -1 : 1) : (va ? 1 : -1);
    }
    va = String(va).toLowerCase(); vb = String(vb).toLowerCase();
    if (va < vb) return direction === "asc" ? -1 : 1;
    if (va > vb) return direction === "asc" ? 1 : -1;
    return 0;
  });
}

// Each filter: { type, field|fields, value }
// types: "text" (substring on multiple fields), "exact", "contains", "month", "year", "bool"
function filterData(data, filters) {
  return data.filter(item =>
    filters.every(f => {
      if (f.value === "" || f.value == null) return true;
      switch (f.type) {
        case "text": {
          const hay = f.fields.map(k => String(item[k] ?? "")).join(" ").toLowerCase();
          return hay.includes(f.value.toLowerCase());
        }
        case "exact":
          return String(item[f.field] ?? "") === f.value;
        case "contains":
          return String(item[f.field] ?? "").toLowerCase().includes(f.value.toLowerCase());
        case "month": {
          const d = new Date(item[f.field]);
          return !isNaN(d.getTime()) && d.getMonth() === Number(f.value);
        }
        case "year": {
          const d = new Date(item[f.field]);
          return !isNaN(d.getTime()) && d.getFullYear() === Number(f.value);
        }
        case "bool":
          return item[f.field] === (f.value === "true");
        default:
          return true;
      }
    })
  );
}

function initSortHeaders(tableId, onSort) {
  const table = document.getElementById(tableId);
  if (!table) return;
  let activeKey = null;
  let activeDir = "asc";

  table.querySelectorAll("thead th[data-sort-key]").forEach(th => {
    th.classList.add("th-sortable");
    const icon = document.createElement("span");
    icon.className = "sort-icon";
    icon.textContent = "↕";
    th.appendChild(icon);

    th.addEventListener("click", () => {
      const key = th.dataset.sortKey;
      activeDir = activeKey === key && activeDir === "asc" ? "desc" : "asc";
      activeKey = key;

      table.querySelectorAll("thead th[data-sort-key]").forEach(t => {
        const ic = t.querySelector(".sort-icon");
        if (!ic) return;
        const isActive = t.dataset.sortKey === activeKey;
        ic.textContent = isActive ? (activeDir === "asc" ? "↑" : "↓") : "↕";
        ic.classList.toggle("active", isActive);
      });

      onSort(activeKey, activeDir);
    });
  });
}

// ─── Auto-refresh ──────────────────────────────────────────────────────────────

let refreshInterval = null;

function startRefresh(loader) {
  clearInterval(refreshInterval);
  refreshInterval = loader ? setInterval(loader, 60_000) : null;
}

// ─── Tx select sync ───────────────────────────────────────────────────────────

function _syncTxCompteSelect() {
  const sel = document.getElementById("tx-source");
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = '<option value="">— Choisir —</option>';
  const actifs = _comptesCache.filter(c => c.actif);
  if (actifs.length) {
    const grp = document.createElement("optgroup");
    grp.label = "Comptes bancaires";
    actifs.forEach(c => {
      const opt = document.createElement("option");
      opt.value = c.nom; opt.textContent = c.nom;
      grp.appendChild(opt);
    });
    sel.appendChild(grp);
  }
  const grp2 = document.createElement("optgroup");
  grp2.label = "Autres sources";
  ["Virement", "Espèces", "Chèque", "Lydia", "HelloAsso", "Autre"].forEach(v => {
    const opt = document.createElement("option");
    opt.value = v; opt.textContent = v;
    grp2.appendChild(opt);
  });
  sel.appendChild(grp2);
  if (current && [...sel.options].some(o => o.value === current)) sel.value = current;
}

function _syncTxCategorieSelect(type) {
  const sel = document.getElementById("tx-categorie");
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = '<option value="">— Sans catégorie —</option>';
  _categoriesCache
    .filter(c => c.actif && (!type || c.type === type))
    .forEach(c => {
      const opt = document.createElement("option");
      opt.value = c.id; opt.textContent = c.nom;
      sel.appendChild(opt);
    });
  if (current && [...sel.options].some(o => o.value === current)) sel.value = current;
}

// ─── Transactions ──────────────────────────────────────────────────────────────

let _transactionsCache = [];
let _comptesCache = [];
let _categoriesCache = [];
let _utilisateursCache = [];
let _txSort = { key: null, dir: "asc" };

function getTxFilters() {
  return [
    { type: "text",     fields: ["description"],  value: document.getElementById("filter-tx-q")?.value ?? "" },
    { type: "exact",    field: "type",            value: document.getElementById("filter-tx-type")?.value ?? "" },
    { type: "month",    field: "date",            value: document.getElementById("filter-tx-mois")?.value ?? "" },
    { type: "year",     field: "date",            value: document.getElementById("filter-tx-annee")?.value ?? "" },
    { type: "contains", field: "source_paiement", value: document.getElementById("filter-tx-source")?.value ?? "" },
  ];
}

function applyTxFilters() {
  let d = filterData(_transactionsCache, getTxFilters());
  if (_txSort.key) d = sortTable(d, _txSort.key, _txSort.dir);
  renderTransactionRows(d);
}

function initTxFilters() {
  document.getElementById("filter-tx-q")?.addEventListener("input", applyTxFilters);
  ["filter-tx-type", "filter-tx-mois", "filter-tx-annee", "filter-tx-source"].forEach(id =>
    document.getElementById(id)?.addEventListener("change", applyTxFilters));
  document.getElementById("btn-reset-tx")?.addEventListener("click", () => {
    ["filter-tx-q", "filter-tx-type", "filter-tx-mois", "filter-tx-annee", "filter-tx-source"]
      .forEach(id => { const el = document.getElementById(id); if (el) el.value = ""; });
    applyTxFilters();
  });
}

function renderTransactionRows(data) {
  const tbody = document.getElementById("tx-tbody");
  if (!tbody) return;
  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="table-empty">Aucune transaction enregistrée.</td></tr>';
    return;
  }
  tbody.innerHTML = data.map(tx => `
    <tr>
      <td>${formatDate(tx.date)}</td>
      <td>${escHtml(tx.description)}</td>
      <td>${tx.categorie_id ? escHtml(_categoriesCache.find(c => c.id === tx.categorie_id)?.nom ?? "—") : "—"}</td>
      <td>${escHtml(tx.source_paiement)}</td>
      <td>${tx.type_special === "virement"
        ? '<span class="badge badge-virement">↔ Virement</span>'
        : `<span class="badge badge-${tx.type}">${tx.type}</span>`
      }</td>
      <td class="tx-montant ${tx.type}">${formatEur(tx.montant)}</td>
      <td class="td-justificatif">
        <button class="btn-just ${tx.justificatifs?.length ? "has-files" : ""}"
          data-id="${escHtml(tx.id)}" data-desc="${escHtml(tx.description)}">
          ${tx.justificatifs?.length
            ? `📄 ${tx.justificatifs.length} fichier${tx.justificatifs.length > 1 ? "s" : ""}`
            : "📎 Aucun"}
        </button>
      </td>
      <td class="td-actions td-actions-2">
        <button class="btn-icon btn-edit" data-id="${escHtml(tx.id)}" title="Modifier">✎</button>
        <button class="btn-icon btn-delete" data-id="${escHtml(tx.id)}" title="Supprimer">✕</button>
      </td>
    </tr>`).join("");

  tbody.querySelectorAll(".btn-just").forEach(btn =>
    btn.addEventListener("click", () => openJustificatifsModal(btn.dataset.id, btn.dataset.desc)));
  tbody.querySelectorAll(".btn-edit").forEach(btn =>
    btn.addEventListener("click", () => {
      const tx = _transactionsCache.find(t => t.id === btn.dataset.id);
      if (tx) openTransactionEditModal(tx);
    }));
  tbody.querySelectorAll(".btn-delete").forEach(btn =>
    btn.addEventListener("click", () => deleteTransaction(btn.dataset.id)));
}

async function loadTransactions() {
  const tbody = document.getElementById("tx-tbody");
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="8" class="table-loading"><span class="spinner"></span></td></tr>';
  const res = await fetchWithAuth("/transactions" + _periodeParams());
  if (!res || !res.ok) {
    tbody.innerHTML = '<tr><td colspan="8" class="table-empty">Impossible de charger les transactions.</td></tr>';
    return;
  }
  _transactionsCache = await res.json();
  applyTxFilters();
}

async function deleteTransaction(id) {
  if (!confirm("Supprimer définitivement cette transaction ? Elle sera déplacée dans la corbeille.")) return;
  const res = await apiDelete(`/transactions/${id}`);
  if (res && (res.ok || res.status === 204)) loadTransactions();
}

function openTransactionEditModal(tx) {
  const form = document.getElementById("form-transaction");
  form.dataset.id = tx.id;
  setStat("modal-tx-title", "Modifier la transaction");
  document.getElementById("tx-date").value        = tx.date ?? "";
  document.getElementById("tx-montant").value     = tx.montant ?? "";
  document.getElementById("tx-type").value        = tx.type ?? "recette";
  document.getElementById("tx-description").value = tx.description ?? "";
  _syncTxCategorieSelect(tx.type ?? "recette");
  document.getElementById("tx-categorie").value   = tx.categorie_id ?? "";
  _syncTxCompteSelect();
  const srcSel = document.getElementById("tx-source");
  const srcVal = tx.source_paiement ?? "";
  if (srcVal && ![...srcSel.options].some(o => o.value === srcVal)) {
    const opt = document.createElement("option");
    opt.value = opt.textContent = srcVal;
    srcSel.insertBefore(opt, srcSel.options[1] ?? null);
  }
  srcSel.value = srcVal;
  document.getElementById("modal-submit").textContent = "Mettre à jour";
  hideError("modal-error");
  openModal("modal-transaction");
}

function initTransactionModal() {
  bindModalClose("modal-transaction", "modal-close", "modal-cancel");

  document.getElementById("btn-new-transaction")?.addEventListener("click", () => {
    const form = document.getElementById("form-transaction");
    form.reset();
    delete form.dataset.id;
    setStat("modal-tx-title", "Nouvelle transaction");
    document.getElementById("tx-date").value = new Date().toISOString().split("T")[0];
    document.getElementById("modal-submit").textContent = "Enregistrer";
    _syncTxCompteSelect();
    _syncTxCategorieSelect(document.getElementById("tx-type").value);
    hideError("modal-error");
    openModal("modal-transaction");
  });

  document.getElementById("tx-type")?.addEventListener("change", e =>
    _syncTxCategorieSelect(e.target.value));

  document.getElementById("form-transaction")?.addEventListener("submit", async e => {
    e.preventDefault();
    const form = e.target;
    const editId = form.dataset.id;
    const btn = document.getElementById("modal-submit");
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    hideError("modal-error");

    const body = {
      date:            document.getElementById("tx-date").value,
      montant:         parseFloat(document.getElementById("tx-montant").value),
      type:            document.getElementById("tx-type").value,
      description:     document.getElementById("tx-description").value,
      source_paiement: document.getElementById("tx-source").value,
      categorie_id:    document.getElementById("tx-categorie").value || null,
    };

    try {
      const res = editId
        ? await apiPut(`/transactions/${editId}`, body)
        : await apiPost("/transactions", body);
      if (!res || !res.ok) {
        showError("modal-error", apiErrMsg(await res?.json().catch(() => ({}))));
      } else {
        closeModal("modal-transaction");
        loadTransactions();
      }
    } finally {
      btn.disabled = false;
      btn.textContent = editId ? "Mettre à jour" : "Enregistrer";
    }
  });
}

// ─── Membres ──────────────────────────────────────────────────────────────────

let _membresCache = [];
let _mbSort = { key: null, dir: "asc" };

function getMbFilters() {
  return [
    { type: "text",  fields: ["nom", "prenom", "email"], value: document.getElementById("filter-mb-q")?.value ?? "" },
    { type: "exact", field: "type_adhesion",              value: document.getElementById("filter-mb-type")?.value ?? "" },
    { type: "bool",  field: "actif",                      value: document.getElementById("filter-mb-statut")?.value ?? "" },
  ];
}

function applyMbFilters() {
  let d = filterData(_membresCache, getMbFilters());
  if (_mbSort.key) d = sortTable(d, _mbSort.key, _mbSort.dir);
  renderMembreRows(d);
}

function initMbFilters() {
  document.getElementById("filter-mb-q")?.addEventListener("input", applyMbFilters);
  ["filter-mb-type", "filter-mb-statut"].forEach(id =>
    document.getElementById(id)?.addEventListener("change", applyMbFilters));
  document.getElementById("btn-reset-mb")?.addEventListener("click", () => {
    ["filter-mb-q", "filter-mb-type", "filter-mb-statut"]
      .forEach(id => { const el = document.getElementById(id); if (el) el.value = ""; });
    applyMbFilters();
  });
}

function renderMembreRows(data) {
  const tbody = document.getElementById("membres-tbody");
  if (!tbody) return;
  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="table-empty">Aucun membre enregistré.</td></tr>';
    return;
  }
  tbody.innerHTML = data.map(m => `
    <tr>
      <td>${escHtml(m.nom)}</td>
      <td>${escHtml(m.prenom)}</td>
      <td>${m.email ? escHtml(m.email) : "—"}</td>
      <td>${m.telephone ? escHtml(m.telephone) : "—"}</td>
      <td>${escHtml(m.type_adhesion)}</td>
      <td><span class="badge badge-${m.actif ? "actif" : "inactif"}">${m.actif ? "Actif" : "Inactif"}</span></td>
      <td class="td-actions td-actions-3">
        <button class="btn-icon btn-view" data-id="${escHtml(m.id)}"
          data-nom="${escHtml(m.nom)} ${escHtml(m.prenom)}" title="Cotisations">◎</button>
        <button class="btn-icon btn-edit" data-id="${escHtml(m.id)}" title="Modifier">✎</button>
        <button class="btn-icon btn-delete" data-id="${escHtml(m.id)}" title="Désactiver">✕</button>
      </td>
    </tr>`).join("");

  tbody.querySelectorAll(".btn-view").forEach(btn =>
    btn.addEventListener("click", () => openCotisationsModal(btn.dataset.id, btn.dataset.nom)));
  tbody.querySelectorAll(".btn-edit").forEach(btn =>
    btn.addEventListener("click", () => {
      const m = _membresCache.find(x => x.id === btn.dataset.id);
      if (m) openMembreEditModal(m);
    }));
  tbody.querySelectorAll(".btn-delete").forEach(btn =>
    btn.addEventListener("click", () => desactiverMembre(btn.dataset.id)));
}

async function loadMembres() {
  loadCotisationStats();
  const tbody = document.getElementById("membres-tbody");
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="7" class="table-loading"><span class="spinner"></span></td></tr>';
  const res = await fetchWithAuth("/membres");
  if (!res || !res.ok) {
    tbody.innerHTML = '<tr><td colspan="7" class="table-empty">Impossible de charger les membres.</td></tr>';
    return;
  }
  _membresCache = await res.json();
  applyMbFilters();
}

async function desactiverMembre(id) {
  if (!confirm("Désactiver ce membre ? Il sera archivé dans la corbeille.")) return;
  const res = await apiDelete(`/membres/${id}`);
  if (res && (res.ok || res.status === 204)) loadMembres();
}

function openMembreEditModal(m) {
  const form = document.getElementById("form-membre");
  form.dataset.id = m.id;
  setStat("modal-membre-title", "Modifier le membre");
  document.getElementById("mb-nom").value       = m.nom ?? "";
  document.getElementById("mb-prenom").value    = m.prenom ?? "";
  document.getElementById("mb-email").value     = m.email ?? "";
  document.getElementById("mb-telephone").value = m.telephone ?? "";
  document.getElementById("mb-type").value      = m.type_adhesion ?? "normal";
  document.getElementById("mb-date").value      = m.date_adhesion ?? "";
  document.getElementById("modal-membre-submit").textContent = "Mettre à jour";
  hideError("modal-membre-error");
  openModal("modal-membre");
}

function initMembreModal() {
  bindModalClose("modal-membre", "modal-membre-close", "modal-membre-cancel");

  document.getElementById("btn-new-membre")?.addEventListener("click", () => {
    const form = document.getElementById("form-membre");
    form.reset();
    delete form.dataset.id;
    setStat("modal-membre-title", "Nouveau membre");
    document.getElementById("mb-date").value = new Date().toISOString().split("T")[0];
    document.getElementById("modal-membre-submit").textContent = "Enregistrer";
    hideError("modal-membre-error");
    openModal("modal-membre");
  });

  document.getElementById("form-membre")?.addEventListener("submit", async e => {
    e.preventDefault();
    const form = e.target;
    const editId = form.dataset.id;
    const btn = document.getElementById("modal-membre-submit");
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    hideError("modal-membre-error");

    const body = {
      nom:           document.getElementById("mb-nom").value,
      prenom:        document.getElementById("mb-prenom").value,
      email:         document.getElementById("mb-email").value.trim() || null,
      telephone:     document.getElementById("mb-telephone").value.trim() || null,
      type_adhesion: document.getElementById("mb-type").value,
      date_adhesion: document.getElementById("mb-date").value,
    };

    try {
      const res = editId
        ? await apiPut(`/membres/${editId}`, body)
        : await apiPost("/membres", body);
      if (!res || !res.ok) {
        showError("modal-membre-error", apiErrMsg(await res?.json().catch(() => ({}))));
      } else {
        closeModal("modal-membre");
        loadMembres();
      }
    } finally {
      btn.disabled = false;
      btn.textContent = editId ? "Mettre à jour" : "Enregistrer";
    }
  });
}

// ─── Cotisations ──────────────────────────────────────────────────────────────

async function openCotisationsModal(membreId, membreNom) {
  setStat("cotisations-modal-title", `Cotisations — ${membreNom}`);
  document.getElementById("cotisations-tbody").innerHTML =
    '<tr><td colspan="4" class="table-loading"><span class="spinner"></span></td></tr>';
  const form = document.getElementById("form-cotisation");
  form.dataset.membreId = membreId;
  form.reset();
  document.getElementById("cot-exercice").value = new Date().getFullYear();
  hideError("modal-cotisation-error");
  openModal("modal-cotisations");
  await loadCotisations(membreId);
}

async function loadCotisations(membreId) {
  const tbody = document.getElementById("cotisations-tbody");
  if (!tbody) return;
  const res = await fetchWithAuth(`/membres/${membreId}/cotisations`);
  if (!res || !res.ok) {
    tbody.innerHTML = '<tr><td colspan="4" class="table-empty">Impossible de charger.</td></tr>';
    return;
  }
  const rows = await res.json();
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="4" class="table-empty">Aucune cotisation.</td></tr>';
    return;
  }
  tbody.innerHTML = rows.map(c => `
    <tr>
      <td>${c.exercice}</td>
      <td>${formatEur(c.montant)}</td>
      <td>${c.date_paiement ? formatDate(c.date_paiement) : "—"}</td>
      <td><span class="badge badge-cot-${c.statut}">${c.statut.replace("_", " ")}</span></td>
    </tr>`).join("");
}

function initCotisationModal() {
  bindModalClose("modal-cotisations", "modal-cotisations-close");

  document.getElementById("form-cotisation")?.addEventListener("submit", async e => {
    e.preventDefault();
    const form = e.target;
    const membreId = form.dataset.membreId;
    const btn = document.getElementById("modal-cotisation-submit");
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    hideError("modal-cotisation-error");

    const body = {
      exercice:      parseInt(document.getElementById("cot-exercice").value),
      montant:       parseFloat(document.getElementById("cot-montant").value),
      date_paiement: document.getElementById("cot-date").value || null,
      statut:        document.getElementById("cot-statut").value,
    };

    try {
      const res = await apiPost(`/membres/${membreId}/cotisations`, body);
      if (!res || !res.ok) {
        showError("modal-cotisation-error", apiErrMsg(await res?.json().catch(() => ({}))));
      } else {
        form.reset();
        document.getElementById("cot-exercice").value = new Date().getFullYear();
        await loadCotisations(membreId);
      }
    } finally {
      btn.disabled = false;
      btn.textContent = "Ajouter";
    }
  });
}

// ─── Événements ───────────────────────────────────────────────────────────────

let _evenementsCache = [];
let _evSort = { key: null, dir: "asc" };

function getEvFilters() {
  return [
    { type: "text",  fields: ["nom"],  value: document.getElementById("filter-ev-q")?.value ?? "" },
    { type: "exact", field: "statut", value: document.getElementById("filter-ev-statut")?.value ?? "" },
  ];
}

function applyEvFilters() {
  let d = filterData(_evenementsCache, getEvFilters());
  if (_evSort.key) d = sortTable(d, _evSort.key, _evSort.dir);
  renderEvenementRows(d);
}

function initEvFilters() {
  document.getElementById("filter-ev-q")?.addEventListener("input", applyEvFilters);
  document.getElementById("filter-ev-statut")?.addEventListener("change", applyEvFilters);
  document.getElementById("btn-reset-ev")?.addEventListener("click", () => {
    ["filter-ev-q", "filter-ev-statut"]
      .forEach(id => { const el = document.getElementById(id); if (el) el.value = ""; });
    applyEvFilters();
  });
}

function renderEvenementRows(data) {
  const tbody = document.getElementById("evenements-tbody");
  if (!tbody) return;
  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="table-empty">Aucun événement enregistré.</td></tr>';
    return;
  }
  tbody.innerHTML = data.map(ev => {
    const bp = ev.bilan_prevu ?? 0;
    const br = ev.bilan_reel  ?? 0;
    return `
    <tr>
      <td>${escHtml(ev.nom)}</td>
      <td>${formatDate(ev.date_debut)}</td>
      <td>${ev.date_fin ? formatDate(ev.date_fin) : "—"}</td>
      <td>${formatEur(ev.budget_prevu)}</td>
      <td>${formatEur(ev.recettes_prevues ?? 0)}</td>
      <td class="${bp >= 0 ? "solde-positif" : "solde-negatif"}">${formatEur(bp)}</td>
      <td class="${br >= 0 ? "solde-positif" : "solde-negatif"}">${formatEur(br)}</td>
      <td><span class="badge badge-ev-${ev.statut}">${ev.statut.replace("_", " ")}</span></td>
      <td class="td-actions td-actions-2">
        <button class="btn-icon btn-edit" data-id="${escHtml(ev.id)}" title="Modifier">✎</button>
        <button class="btn-icon btn-delete" data-id="${escHtml(ev.id)}" title="Supprimer">✕</button>
      </td>
    </tr>`;
  }).join("");

  tbody.querySelectorAll(".btn-edit").forEach(btn =>
    btn.addEventListener("click", () => {
      const ev = _evenementsCache.find(x => x.id === btn.dataset.id);
      if (ev) openEvenementEditModal(ev);
    }));
  tbody.querySelectorAll(".btn-delete").forEach(btn =>
    btn.addEventListener("click", () => deleteEvenement(btn.dataset.id)));
}

async function loadEvenements() {
  const tbody = document.getElementById("evenements-tbody");
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="9" class="table-loading"><span class="spinner"></span></td></tr>';
  const res = await fetchWithAuth("/evenements" + _periodeParams());
  if (!res || !res.ok) {
    tbody.innerHTML = '<tr><td colspan="9" class="table-empty">Impossible de charger les événements.</td></tr>';
    return;
  }
  _evenementsCache = await res.json();
  applyEvFilters();
}

async function deleteEvenement(id) {
  if (!confirm("Supprimer définitivement cet événement ? Il sera déplacé dans la corbeille.")) return;
  const res = await apiDelete(`/evenements/${id}`);
  if (res && (res.ok || res.status === 204)) loadEvenements();
}

function openEvenementEditModal(ev) {
  const form = document.getElementById("form-evenement");
  form.dataset.id = ev.id;
  setStat("modal-evenement-title", "Modifier l'événement");
  document.getElementById("ev-nom").value         = ev.nom ?? "";
  document.getElementById("ev-date-debut").value  = ev.date_debut ?? "";
  document.getElementById("ev-date-fin").value    = ev.date_fin ?? "";
  document.getElementById("ev-budget").value           = ev.budget_prevu    ?? "";
  document.getElementById("ev-recettes-prevues").value = ev.recettes_prevues ?? 0;
  document.getElementById("ev-statut").value           = ev.statut ?? "prevu";
  document.getElementById("ev-description").value = ev.description ?? "";
  document.getElementById("modal-evenement-submit").textContent = "Mettre à jour";
  hideError("modal-evenement-error");
  openModal("modal-evenement");
}

function initEvenementModal() {
  bindModalClose("modal-evenement", "modal-evenement-close", "modal-evenement-cancel");

  document.getElementById("btn-new-evenement")?.addEventListener("click", () => {
    const form = document.getElementById("form-evenement");
    form.reset();
    delete form.dataset.id;
    setStat("modal-evenement-title", "Nouvel événement");
    document.getElementById("modal-evenement-submit").textContent = "Enregistrer";
    hideError("modal-evenement-error");
    openModal("modal-evenement");
  });

  document.getElementById("form-evenement")?.addEventListener("submit", async e => {
    e.preventDefault();
    const form = e.target;
    const editId = form.dataset.id;
    const btn = document.getElementById("modal-evenement-submit");
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    hideError("modal-evenement-error");

    const body = {
      nom:              document.getElementById("ev-nom").value,
      date_debut:       document.getElementById("ev-date-debut").value,
      date_fin:         document.getElementById("ev-date-fin").value || null,
      budget_prevu:     parseFloat(document.getElementById("ev-budget").value) || 0,
      recettes_prevues: parseFloat(document.getElementById("ev-recettes-prevues").value) || 0,
      description:      document.getElementById("ev-description").value || null,
      statut:           document.getElementById("ev-statut").value,
    };

    try {
      const res = editId
        ? await apiPut(`/evenements/${editId}`, body)
        : await apiPost("/evenements", body);
      if (!res || !res.ok) {
        showError("modal-evenement-error", apiErrMsg(await res?.json().catch(() => ({}))));
      } else {
        closeModal("modal-evenement");
        loadEvenements();
      }
    } finally {
      btn.disabled = false;
      btn.textContent = editId ? "Mettre à jour" : "Enregistrer";
    }
  });
}

// ─── Subventions ──────────────────────────────────────────────────────────────

let _subventionsCache = [];
let _svSort = { key: null, dir: "asc" };

function getSvFilters() {
  return [
    { type: "text",  fields: ["financeur", "objet"], value: document.getElementById("filter-sv-q")?.value ?? "" },
    { type: "exact", field: "statut",                value: document.getElementById("filter-sv-statut")?.value ?? "" },
  ];
}

function applySvFilters() {
  let d = filterData(_subventionsCache, getSvFilters());
  if (_svSort.key) d = sortTable(d, _svSort.key, _svSort.dir);
  renderSubventionRows(d);
}

function initSvFilters() {
  document.getElementById("filter-sv-q")?.addEventListener("input", applySvFilters);
  document.getElementById("filter-sv-statut")?.addEventListener("change", applySvFilters);
  document.getElementById("btn-reset-sv")?.addEventListener("click", () => {
    ["filter-sv-q", "filter-sv-statut"]
      .forEach(id => { const el = document.getElementById(id); if (el) el.value = ""; });
    applySvFilters();
  });
}

function renderSubventionRows(data) {
  const tbody = document.getElementById("subventions-tbody");
  if (!tbody) return;
  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="table-empty">Aucune subvention enregistrée.</td></tr>';
    return;
  }
  tbody.innerHTML = data.map(sv => {
    const pct = sv.montant_accorde > 0
      ? Math.min(100, Math.round(sv.montant_verse / sv.montant_accorde * 100)) : 0;
    return `
      <tr>
        <td>${escHtml(sv.financeur)}</td>
        <td>${escHtml(sv.objet)}</td>
        <td>${formatEur(sv.montant_accorde)}</td>
        <td>${formatEur(sv.montant_verse)}</td>
        <td>
          <div class="progress-wrap">
            <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
            <span class="progress-label">${pct}%</span>
          </div>
        </td>
        <td><span class="badge badge-sv-${sv.statut}">${sv.statut.replace("_", " ")}</span></td>
        <td class="td-actions td-actions-3">
          <button class="btn-icon btn-link-sv" data-id="${escHtml(sv.id)}"
            data-nom="${escHtml(sv.financeur)}" title="Lier événements / transactions">⛓</button>
          <button class="btn-icon btn-edit" data-id="${escHtml(sv.id)}" title="Modifier">✎</button>
          <button class="btn-icon btn-delete" data-id="${escHtml(sv.id)}" title="Supprimer">✕</button>
        </td>
      </tr>`;
  }).join("");

  tbody.querySelectorAll(".btn-link-sv").forEach(btn =>
    btn.addEventListener("click", () => openLierSubventionModal(btn.dataset.id, btn.dataset.nom)));
  tbody.querySelectorAll(".btn-edit").forEach(btn =>
    btn.addEventListener("click", () => {
      const sv = _subventionsCache.find(s => s.id === btn.dataset.id);
      if (sv) openSubventionEditModal(sv);
    }));
  tbody.querySelectorAll(".btn-delete").forEach(btn =>
    btn.addEventListener("click", () => deleteSubvention(btn.dataset.id)));
}

async function loadSubventions() {
  const tbody = document.getElementById("subventions-tbody");
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="7" class="table-loading"><span class="spinner"></span></td></tr>';
  const res = await fetchWithAuth("/subventions" + _periodeParams());
  if (!res || !res.ok) {
    tbody.innerHTML = '<tr><td colspan="7" class="table-empty">Impossible de charger les subventions.</td></tr>';
    return;
  }
  _subventionsCache = await res.json();
  applySvFilters();
}

async function deleteSubvention(id) {
  if (!confirm("Supprimer définitivement cette subvention ? Elle sera déplacée dans la corbeille.")) return;
  const res = await apiDelete(`/subventions/${id}`);
  if (res && (res.ok || res.status === 204)) loadSubventions();
}

function openSubventionModal() {
  const form = document.getElementById("form-subvention");
  form.reset();
  delete form.dataset.id;
  setStat("modal-subvention-title", "Nouvelle subvention");
  document.getElementById("modal-subvention-submit").textContent = "Enregistrer";
  hideError("modal-subvention-error");
  openModal("modal-subvention");
}

function openSubventionEditModal(sv) {
  const form = document.getElementById("form-subvention");
  form.dataset.id = sv.id;
  setStat("modal-subvention-title", "Modifier la subvention");
  document.getElementById("sv-financeur").value       = sv.financeur ?? "";
  document.getElementById("sv-objet").value           = sv.objet ?? "";
  document.getElementById("sv-montant-accorde").value = sv.montant_accorde ?? 0;
  document.getElementById("sv-montant-verse").value   = sv.montant_verse ?? 0;
  document.getElementById("sv-date-accord").value     = sv.date_accord ?? "";
  document.getElementById("sv-statut").value          = sv.statut ?? "en_attente";
  document.getElementById("sv-conditions").value      = sv.conditions ?? "";
  document.getElementById("modal-subvention-submit").textContent = "Mettre à jour";
  hideError("modal-subvention-error");
  openModal("modal-subvention");
}

function initSubventionModal() {
  bindModalClose("modal-subvention", "modal-subvention-close", "modal-subvention-cancel");
  document.getElementById("btn-new-subvention")?.addEventListener("click", openSubventionModal);

  document.getElementById("form-subvention")?.addEventListener("submit", async e => {
    e.preventDefault();
    const form = e.target;
    const editId = form.dataset.id;
    const btn = document.getElementById("modal-subvention-submit");
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    hideError("modal-subvention-error");

    const body = {
      financeur:       document.getElementById("sv-financeur").value,
      objet:           document.getElementById("sv-objet").value,
      montant_accorde: parseFloat(document.getElementById("sv-montant-accorde").value),
      montant_verse:   parseFloat(document.getElementById("sv-montant-verse").value) || 0,
      date_accord:     document.getElementById("sv-date-accord").value || null,
      statut:          document.getElementById("sv-statut").value,
      conditions:      document.getElementById("sv-conditions").value || null,
    };

    try {
      const res = editId
        ? await apiPut(`/subventions/${editId}`, body)
        : await apiPost("/subventions", body);
      if (!res || !res.ok) {
        showError("modal-subvention-error", apiErrMsg(await res?.json().catch(() => ({}))));
      } else {
        closeModal("modal-subvention");
        loadSubventions();
      }
    } finally {
      btn.disabled = false;
      btn.textContent = editId ? "Mettre à jour" : "Enregistrer";
    }
  });
}

// ─── Subvention liaison modal ─────────────────────────────────────────────────

let _lierSubventionId = null;

async function openLierSubventionModal(svId, svNom) {
  _lierSubventionId = svId;
  setStat("modal-lier-title", `Liaisons — ${svNom}`);
  openModal("modal-lier-subvention");
  _switchTab("lier-evenements");
  await loadLierEvenements();
}

function _switchTab(tabId) {
  document.querySelectorAll("#modal-lier-subvention .tab-btn").forEach(btn =>
    btn.classList.toggle("active", btn.dataset.tab === tabId));
  document.querySelectorAll("#modal-lier-subvention .tab-panel").forEach(panel =>
    panel.classList.toggle("active", panel.id === tabId));
}

function _renderLiaisonList(ulId, items, labelFn, onAdd, onRemove) {
  const ul = document.getElementById(ulId);
  if (!ul) return;
  if (!items.length) {
    ul.innerHTML = '<li class="liaison-empty">Aucun élément</li>';
    return;
  }
  ul.innerHTML = items.map(item => `
    <li class="liaison-item" data-id="${escHtml(item.id)}">
      <span>${escHtml(labelFn(item))}</span>
      <button class="btn-icon ${onRemove ? "btn-delete" : "btn-link"}" title="${onRemove ? "Délier" : "Lier"}">
        ${onRemove ? "✕" : "+"}
      </button>
    </li>`).join("");

  ul.querySelectorAll("li[data-id]").forEach(li => {
    li.querySelector("button").addEventListener("click", async () => {
      const id = li.dataset.id;
      if (onRemove) await onRemove(id);
      else if (onAdd) await onAdd(id);
    });
  });
}

async function loadLierEvenements() {
  if (!_lierSubventionId) return;
  const [svRes, evRes] = await Promise.all([
    fetchWithAuth(`/subventions/${_lierSubventionId}`),
    fetchWithAuth("/evenements"),
  ]);
  if (!svRes?.ok || !evRes?.ok) return;

  const sv = await svRes.json();
  const allEv = await evRes.json();
  const linkedIds = new Set((sv.evenements || []).map(e => e.id));
  const linked    = allEv.filter(e => linkedIds.has(e.id));
  const available = allEv.filter(e => !linkedIds.has(e.id));

  const reload = () => loadLierEvenements();

  _renderLiaisonList("lier-ev-linked", linked, e => e.nom,
    null,
    async id => {
      await apiDelete(`/subventions/${_lierSubventionId}/evenements/${id}`);
      await reload();
    });

  _renderLiaisonList("lier-ev-available", available, e => `${e.nom} (${formatDate(e.date_debut)})`,
    async id => {
      await apiPost(`/subventions/${_lierSubventionId}/evenements/${id}`, {});
      await reload();
    },
    null);
}

async function loadLierTransactions() {
  if (!_lierSubventionId) return;
  const [svRes, txRes] = await Promise.all([
    fetchWithAuth(`/subventions/${_lierSubventionId}`),
    fetchWithAuth("/transactions"),
  ]);
  if (!svRes?.ok || !txRes?.ok) return;

  const sv = await svRes.json();
  const allTx = await txRes.json();
  const linkedIds = new Set((sv.transactions || []).map(t => t.id));
  const linked    = allTx.filter(t => linkedIds.has(t.id));
  const available = allTx.filter(t => !linkedIds.has(t.id));

  const reload = () => loadLierTransactions();

  _renderLiaisonList("lier-tx-linked", linked,
    t => `${t.description} — ${formatEur(t.montant)}`,
    null,
    async id => {
      await apiDelete(`/subventions/${_lierSubventionId}/transactions/${id}`);
      await reload();
    });

  _renderLiaisonList("lier-tx-available", available,
    t => `${t.description} — ${formatEur(t.montant)} (${formatDate(t.date)})`,
    async id => {
      await apiPost(`/subventions/${_lierSubventionId}/transactions/${id}`, {});
      await reload();
    },
    null);
}

function initLierSubventionModal() {
  bindModalClose("modal-lier-subvention", "modal-lier-close");

  document.querySelectorAll("#modal-lier-subvention .tab-btn").forEach(btn =>
    btn.addEventListener("click", async () => {
      _switchTab(btn.dataset.tab);
      if (btn.dataset.tab === "lier-evenements") await loadLierEvenements();
      else if (btn.dataset.tab === "lier-transactions") await loadLierTransactions();
    }));
}

// ─── Corbeille ────────────────────────────────────────────────────────────────

let _corbeilleCache = [];
let _cbSort = { key: null, dir: "asc" };

const _CB_BADGES = {
  transactions: "badge-cb-tx",
  membres:      "badge-cb-mb",
  evenements:   "badge-cb-ev",
  subventions:  "badge-cb-sv",
};

function _corbeillePreview(item) {
  const d = item.donnees || {};
  switch (item.table_source) {
    case "transactions": return d.description || d.type || "";
    case "membres":      return `${d.nom || ""} ${d.prenom || ""}`.trim();
    case "evenements":   return d.nom || "";
    case "subventions":  return d.financeur ? `${d.financeur} — ${d.objet || ""}` : (d.objet || "");
    default:             return "";
  }
}

function getCbFilters() {
  return [
    { type: "text",  fields: ["_preview"], value: document.getElementById("filter-cb-q")?.value ?? "" },
    { type: "exact", field: "table_source", value: document.getElementById("filter-cb-table")?.value ?? "" },
  ];
}

function applyCbFilters() {
  const enriched = _corbeilleCache.map(item => ({
    ...item,
    _preview: _corbeillePreview(item),
  }));
  let d = filterData(enriched, getCbFilters());
  if (_cbSort.key) d = sortTable(d, _cbSort.key, _cbSort.dir);
  renderCorbeilleRows(d);
}

function initCbFilters() {
  document.getElementById("filter-cb-q")?.addEventListener("input", applyCbFilters);
  document.getElementById("filter-cb-table")?.addEventListener("change", applyCbFilters);
  document.getElementById("btn-reset-cb")?.addEventListener("click", () => {
    ["filter-cb-q", "filter-cb-table"]
      .forEach(id => { const el = document.getElementById(id); if (el) el.value = ""; });
    applyCbFilters();
  });
}

function renderCorbeilleRows(data) {
  const tbody = document.getElementById("corbeille-tbody");
  if (!tbody) return;
  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="table-empty">La corbeille est vide.</td></tr>';
    return;
  }
  tbody.innerHTML = data.map(item => {
    const preview = item._preview ?? _corbeillePreview(item);
    const badgeClass = _CB_BADGES[item.table_source] || "";
    return `
      <tr>
        <td>${formatDate(item.supprime_le)}</td>
        <td><span class="badge ${badgeClass}">${escHtml(item.table_source)}</span></td>
        <td>${escHtml(preview)}</td>
        <td>${formatDate(item.expire_le)}</td>
        <td class="td-actions td-actions-2">
          <button class="btn-icon btn-restore" data-id="${escHtml(item.id)}" title="Restaurer">↩</button>
          <button class="btn-icon btn-delete"  data-id="${escHtml(item.id)}" title="Supprimer définitivement">✕</button>
        </td>
      </tr>`;
  }).join("");

  tbody.querySelectorAll(".btn-restore").forEach(btn =>
    btn.addEventListener("click", () => restaurerCorbeille(btn.dataset.id)));
  tbody.querySelectorAll(".btn-delete").forEach(btn =>
    btn.addEventListener("click", () => supprimerDefinitif(btn.dataset.id)));
}

async function loadCorbeille() {
  const tbody = document.getElementById("corbeille-tbody");
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="5" class="table-loading"><span class="spinner"></span></td></tr>';
  const res = await fetchWithAuth("/corbeille");
  if (!res || !res.ok) {
    tbody.innerHTML = '<tr><td colspan="5" class="table-empty">Impossible de charger la corbeille.</td></tr>';
    return;
  }
  _corbeilleCache = await res.json();
  applyCbFilters();
}

async function restaurerCorbeille(id) {
  if (!confirm("Restaurer cet élément ?")) return;
  const res = await apiPost(`/corbeille/${id}/restaurer`, {});
  if (res && res.ok) loadCorbeille();
}

async function supprimerDefinitif(id) {
  if (!confirm("Supprimer définitivement ? Cette action est irréversible.")) return;
  const res = await apiDelete(`/corbeille/${id}`);
  if (res && (res.ok || res.status === 204)) loadCorbeille();
}

// ─── Justificatifs modal ──────────────────────────────────────────────────────

let _justTxId = null;

async function openJustificatifsModal(txId, txDesc) {
  _justTxId = txId;
  setStat("modal-just-title", `Justificatifs — ${txDesc}`);
  const status = document.getElementById("just-upload-status");
  if (status) { status.className = "upload-status"; status.textContent = ""; }
  const fileInput = document.getElementById("tx-just-file");
  if (fileInput) fileInput.value = "";
  openModal("modal-justificatifs");
  await loadJustificatifs();
}

async function loadJustificatifs() {
  const ul = document.getElementById("justificatif-list");
  if (!ul || !_justTxId) return;
  ul.innerHTML = '<li class="justificatif-empty"><span class="spinner"></span></li>';
  const res = await fetchWithAuth(`/transactions/${_justTxId}/justificatifs`);
  if (!res || !res.ok) {
    ul.innerHTML = '<li class="justificatif-empty">Impossible de charger les fichiers.</li>';
    return;
  }
  renderJustificatifList(await res.json());
}

function renderJustificatifList(items) {
  const ul = document.getElementById("justificatif-list");
  if (!ul) return;
  if (!items.length) {
    ul.innerHTML = '<li class="justificatif-empty">Aucun fichier joint.</li>';
    return;
  }
  ul.innerHTML = items.map(j => `
    <li class="justificatif-item" data-id="${escHtml(j.id)}">
      <span class="just-icon">${j.content_type === "application/pdf" ? "📄" : "🖼"}</span>
      <span class="just-name" title="${escHtml(j.filename)}">${escHtml(j.filename)}</span>
      <div class="just-actions">
        <button class="btn-view-file" data-url="${escHtml(j.url)}" title="Voir">👁 Voir</button>
        <button class="btn-icon btn-delete btn-just-delete" data-id="${escHtml(j.id)}" title="Supprimer">🗑</button>
      </div>
    </li>`).join("");

  ul.querySelectorAll(".btn-view-file").forEach(btn =>
    btn.addEventListener("click", () => window.api?.openExternal(btn.dataset.url)));
  ul.querySelectorAll(".btn-just-delete").forEach(btn =>
    btn.addEventListener("click", () => deleteJustificatif(btn.dataset.id)));
}

async function deleteJustificatif(justId) {
  if (!confirm("Supprimer définitivement ce fichier ?")) return;
  const res = await apiDelete(`/transactions/${_justTxId}/justificatifs/${justId}`);
  if (res && (res.ok || res.status === 204)) {
    await loadJustificatifs();
    loadTransactions();
  }
}

function initJustificatifsModal() {
  bindModalClose("modal-justificatifs", "modal-just-close", "modal-just-done");

  document.getElementById("tx-just-file")?.addEventListener("change", async (e) => {
    const files = Array.from(e.target.files);
    if (!files.length || !_justTxId) return;

    const status = document.getElementById("just-upload-status");
    status.className = "upload-status";
    status.textContent = `Envoi de ${files.length} fichier${files.length > 1 ? "s" : ""}…`;

    let ok = 0;
    let fail = 0;
    for (const file of files) {
      const form = new FormData();
      form.append("file", file);
      const res = await fetchWithAuth(
        `/transactions/${_justTxId}/justificatifs`,
        { method: "POST", body: form },
      );
      if (res && res.ok) ok++;
      else fail++;
      status.textContent = `Envoi en cours… (${ok + fail}/${files.length})`;
    }

    e.target.value = "";
    if (fail === 0) {
      status.className = "upload-status success";
      status.textContent = `${ok} fichier${ok > 1 ? "s" : ""} ajouté${ok > 1 ? "s" : ""}.`;
    } else {
      status.className = "upload-status error";
      status.textContent = `${ok} ajouté(s), ${fail} en erreur.`;
    }

    await loadJustificatifs();
    loadTransactions();
  });
}

// ─── Projection ───────────────────────────────────────────────────────────────

function initProjectionPanel() {
  document.getElementById("btn-projection")?.addEventListener("click", () => {
    const panel = document.getElementById("projection-panel");
    if (!panel) return;
    panel.classList.toggle("hidden");
    if (!panel.classList.contains("hidden")) {
      const input = document.getElementById("proj-date");
      if (input && !input.value) {
        const d = new Date();
        d.setMonth(d.getMonth() + 3);
        input.value = d.toISOString().split("T")[0];
      }
    }
  });

  document.getElementById("btn-proj-calculer")?.addEventListener("click", async () => {
    const dateCible = document.getElementById("proj-date")?.value;
    if (!dateCible) return;
    await loadProjection(dateCible);
  });

  document.getElementById("btn-proj-fermer")?.addEventListener("click", () => {
    document.getElementById("projection-panel")?.classList.add("hidden");
  });
}

async function loadProjection(dateCible) {
  const resultEl = document.getElementById("proj-results");
  if (!resultEl) return;
  resultEl.innerHTML = '<span class="spinner"></span>';

  const res = await fetchWithAuth(`/projections?date_cible=${dateCible}`);
  if (!res || !res.ok) {
    resultEl.innerHTML = '<p class="table-empty" style="padding:16px 0">Erreur lors du calcul de la projection.</p>';
    return;
  }

  const data = await res.json();
  const isPos = data.solde_projete >= 0;

  const evHtml = data.evenements_prevus.length ? `
    <div class="projection-liste-title" style="margin-top:20px">Événements planifiés dans la période</div>
    <ul class="projection-liste">
      ${data.evenements_prevus.map(ev => `
        <li>
          <span>${escHtml(ev.nom)} <span class="badge badge-ev-${ev.statut}">${ev.statut.replace("_", " ")}</span></span>
          <span>${formatDate(ev.date_debut)} — ${formatEur(ev.budget_prevu)}</span>
        </li>`).join("")}
    </ul>` : "";

  const svHtml = data.subventions_en_attente.length ? `
    <div class="projection-liste-title" style="margin-top:16px">Subventions en attente de versement</div>
    <ul class="projection-liste">
      ${data.subventions_en_attente.map(sv => `
        <li>
          <span>${escHtml(sv.financeur)} — ${escHtml(sv.objet)}</span>
          <span>${formatEur(sv.montant_accorde)}</span>
        </li>`).join("")}
    </ul>` : "";

  resultEl.innerHTML = `
    <div class="projection-results">
      <div class="projection-stat">
        <div class="projection-stat-label">Solde actuel</div>
        <div class="projection-stat-value">${formatEur(data.solde_actuel)}</div>
      </div>
      <div class="projection-stat">
        <div class="projection-stat-label">+ Recettes prévues</div>
        <div class="projection-stat-value" style="color:var(--success)">${formatEur(data.recettes_prevues)}</div>
      </div>
      <div class="projection-stat">
        <div class="projection-stat-label">− Dépenses prévues</div>
        <div class="projection-stat-value" style="color:var(--danger)">${formatEur(data.depenses_prevues)}</div>
      </div>
      <div class="projection-stat projection-stat-total">
        <div class="projection-stat-label">= Solde projeté</div>
        <div class="solde-projete ${isPos ? "positif" : "negatif"}">${formatEur(data.solde_projete)}</div>
      </div>
    </div>
    <p class="projection-note">Cette projection est basée sur les données déjà saisies.</p>
    ${evHtml}${svHtml}
  `;
}

// ─── Exports ──────────────────────────────────────────────────────────────────

async function downloadExport(endpoint, filename, btnId, statusId) {
  const btn      = document.getElementById(btnId);
  const statusEl = document.getElementById(statusId);
  const origText = btn?.textContent ?? "Télécharger";

  if (btn)      { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>'; }
  if (statusEl) { statusEl.className = "upload-status"; statusEl.textContent = "Génération en cours…"; }

  try {
    const res = await fetchWithAuth(endpoint);
    if (!res || !res.ok) {
      if (statusEl) { statusEl.className = "upload-status error"; statusEl.textContent = "Erreur lors de la génération."; }
      return;
    }

    const blob    = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a       = document.createElement("a");
    a.href        = blobUrl;
    a.download    = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(blobUrl);

    if (statusEl) {
      statusEl.className  = "upload-status success";
      statusEl.textContent = "Téléchargement démarré.";
      setTimeout(() => { statusEl.textContent = ""; }, 4000);
    }
  } catch {
    if (statusEl) { statusEl.className = "upload-status error"; statusEl.textContent = "Erreur réseau."; }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = origText; }
  }
}

function initExports() {
  const exercice = new Date().getFullYear();

  document.getElementById("btn-export-bilan")?.addEventListener("click", () => {
    const { dateDebut, dateFin } = window.periodeFiltree;
    const p = new URLSearchParams();
    if (dateDebut) p.set("date_debut", dateDebut);
    if (dateFin)   p.set("date_fin", dateFin);
    if (!dateDebut && !dateFin) p.set("exercice", exercice);
    downloadExport(
      `/exports/bilan?${p.toString()}`,
      `bilan_${exercice}.pdf`,
      "btn-export-bilan",
      "export-bilan-status",
    );
  });

  document.getElementById("btn-export-tx")?.addEventListener("click", () =>
    downloadExport(
      "/exports/transactions" + _periodeParams(),
      "transactions.xlsx",
      "btn-export-tx",
      "export-tx-status",
    ));

  document.getElementById("btn-export-mb")?.addEventListener("click", () =>
    downloadExport(
      "/exports/membres",
      "membres.xlsx",
      "btn-export-mb",
      "export-mb-status",
    ));
}

// ─── Virements ────────────────────────────────────────────────────────────────

function _syncVirementCompteSelects() {
  const actifs = _comptesCache.filter(c => c.actif);
  ["vir-source", "vir-destination"].forEach(selId => {
    const sel = document.getElementById(selId);
    if (!sel) return;
    const current = sel.value;
    sel.innerHTML = '<option value="">— Choisir —</option>';
    actifs.forEach(c => {
      const opt = document.createElement("option");
      opt.value = c.id; opt.textContent = `${c.nom} (${formatEur(c.solde_reel ?? 0)})`;
      sel.appendChild(opt);
    });
    if (current && [...sel.options].some(o => o.value === current)) sel.value = current;
  });
}

function initVirementModal() {
  bindModalClose("modal-virement", "modal-virement-close", "modal-virement-cancel");

  document.getElementById("btn-new-virement")?.addEventListener("click", () => {
    document.getElementById("form-virement").reset();
    document.getElementById("vir-date").value = new Date().toISOString().split("T")[0];
    _syncVirementCompteSelects();
    hideError("modal-virement-error");
    openModal("modal-virement");
  });

  document.getElementById("form-virement")?.addEventListener("submit", async e => {
    e.preventDefault();
    const btn = document.getElementById("modal-virement-submit");
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    hideError("modal-virement-error");

    const body = {
      compte_source_id:      document.getElementById("vir-source").value,
      compte_destination_id: document.getElementById("vir-destination").value,
      montant:               parseFloat(document.getElementById("vir-montant").value),
      date:                  document.getElementById("vir-date").value,
      description:           document.getElementById("vir-description").value,
    };

    try {
      const res = await apiPost("/virements", body);
      if (!res || !res.ok) {
        showError("modal-virement-error", apiErrMsg(await res?.json().catch(() => ({}))));
      } else {
        closeModal("modal-virement");
        loadTransactions();
        loadComptes();
      }
    } finally {
      btn.disabled = false;
      btn.textContent = "Effectuer le virement";
    }
  });
}

// ─── Comptes bancaires ────────────────────────────────────────────────────────

async function loadComptes() {
  const tbody = document.getElementById("comptes-tbody");
  if (tbody) tbody.innerHTML = '<tr><td colspan="5" class="table-loading"><span class="spinner"></span></td></tr>';
  const res = await fetchWithAuth("/comptes-bancaires");
  if (!res || !res.ok) {
    if (tbody) tbody.innerHTML = '<tr><td colspan="5" class="table-empty">Impossible de charger les comptes.</td></tr>';
    return;
  }
  _comptesCache = await res.json();
  renderCompteRows(_comptesCache);
  _syncTxCompteSelect();
  _syncVirementCompteSelects();
}

function renderCompteRows(data) {
  const tbody = document.getElementById("comptes-tbody");
  if (!tbody) return;
  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="table-empty">Aucun compte enregistré.</td></tr>';
    return;
  }
  tbody.innerHTML = data.map(c => `
    <tr>
      <td>${escHtml(c.nom)}</td>
      <td>${escHtml(c.type)}</td>
      <td>${formatEur(c.solde_initial)}</td>
      <td class="${(c.solde_reel ?? 0) >= 0 ? "solde-positif" : "solde-negatif"}">${formatEur(c.solde_reel ?? 0)}</td>
      <td>${c.nb_transactions ?? 0}</td>
      <td><span class="badge badge-${c.actif ? "actif" : "inactif"}">${c.actif ? "Actif" : "Inactif"}</span></td>
      <td class="td-actions td-actions-3">
        <button class="btn-icon btn-edit" data-id="${escHtml(c.id)}" title="Modifier">✎</button>
        <button class="btn-icon btn-deactivate" data-id="${escHtml(c.id)}" title="Désactiver">⊘</button>
        <button class="btn-icon btn-hard-delete" data-id="${escHtml(c.id)}" title="Supprimer définitivement" style="color:var(--danger)">✕</button>
      </td>
    </tr>`).join("");

  tbody.querySelectorAll(".btn-edit").forEach(btn =>
    btn.addEventListener("click", () => {
      const c = _comptesCache.find(x => x.id === btn.dataset.id);
      if (c) openCompteEditModal(c);
    }));
  tbody.querySelectorAll(".btn-deactivate").forEach(btn =>
    btn.addEventListener("click", () => desactiverCompte(btn.dataset.id)));
  tbody.querySelectorAll(".btn-hard-delete").forEach(btn =>
    btn.addEventListener("click", () => supprimerCompte(btn.dataset.id)));
}

function openCompteEditModal(c) {
  const form = document.getElementById("form-compte");
  form.dataset.id = c.id;
  setStat("modal-compte-title", "Modifier le compte");
  document.getElementById("cp-nom").value   = c.nom ?? "";
  document.getElementById("cp-type").value  = c.type ?? "courant";
  document.getElementById("cp-solde").value = c.solde_initial ?? 0;
  document.getElementById("modal-compte-submit").textContent = "Mettre à jour";
  hideError("modal-compte-error");
  openModal("modal-compte");
}

async function desactiverCompte(id) {
  if (!confirm("Désactiver ce compte ?")) return;
  const res = await apiDelete(`/comptes-bancaires/${id}`);
  if (res && (res.ok || res.status === 204)) loadComptes();
}

async function supprimerCompte(id) {
  if (!confirm("Supprimer définitivement ce compte ? Cette action est irréversible.")) return;
  const res = await apiDelete(`/comptes-bancaires/${id}/supprimer`);
  if (res && (res.ok || res.status === 204)) {
    loadComptes();
  } else if (res?.status === 409) {
    const err = await res.json().catch(() => ({}));
    alert(typeof err.detail === "string" ? err.detail : "Impossible de supprimer : désactivez plutôt ce compte.");
  }
}

function initCompteModal() {
  bindModalClose("modal-compte", "modal-compte-close", "modal-compte-cancel");

  document.getElementById("btn-new-compte")?.addEventListener("click", () => {
    const form = document.getElementById("form-compte");
    form.reset();
    delete form.dataset.id;
    setStat("modal-compte-title", "Nouveau compte");
    document.getElementById("modal-compte-submit").textContent = "Enregistrer";
    hideError("modal-compte-error");
    openModal("modal-compte");
  });

  document.getElementById("form-compte")?.addEventListener("submit", async e => {
    e.preventDefault();
    const form = e.target;
    const editId = form.dataset.id;
    const btn = document.getElementById("modal-compte-submit");
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    hideError("modal-compte-error");

    const body = {
      nom:           document.getElementById("cp-nom").value,
      type:          document.getElementById("cp-type").value,
      solde_initial: parseFloat(document.getElementById("cp-solde").value) || 0,
    };

    try {
      const res = editId
        ? await apiPut(`/comptes-bancaires/${editId}`, body)
        : await apiPost("/comptes-bancaires", body);
      if (!res || !res.ok) {
        showError("modal-compte-error", apiErrMsg(await res?.json().catch(() => ({}))));
      } else {
        closeModal("modal-compte");
        loadComptes();
      }
    } finally {
      btn.disabled = false;
      btn.textContent = editId ? "Mettre à jour" : "Enregistrer";
    }
  });
}

// ─── Catégories ───────────────────────────────────────────────────────────────

async function loadCategories() {
  const res = await fetchWithAuth("/categories");
  if (!res || !res.ok) return;
  _categoriesCache = await res.json();
  renderCategoryLists(_categoriesCache);
  _syncTxCategorieSelect(document.getElementById("tx-type")?.value);
}

function renderCategoryLists(data) {
  const ulR = document.getElementById("categories-recettes");
  const ulD = document.getElementById("categories-depenses");
  if (!ulR || !ulD) return;

  function renderList(ul, items) {
    if (!items.length) {
      ul.innerHTML = '<li class="category-item-empty">Aucune catégorie.</li>';
      return;
    }
    ul.innerHTML = items.map(c => `
      <li class="category-item ${c.actif ? "" : "inactif"}" data-id="${escHtml(c.id)}">
        <span class="color-preview" data-color="${escHtml(c.couleur)}"></span>
        <span class="category-nom">${escHtml(c.nom)}</span>
        <div class="category-actions">
          <button class="btn-icon btn-edit" data-id="${escHtml(c.id)}" title="Modifier">✎</button>
          <button class="btn-icon btn-delete" data-id="${escHtml(c.id)}" title="Désactiver">✕</button>
        </div>
      </li>`).join("");

    ul.querySelectorAll(".btn-edit").forEach(btn =>
      btn.addEventListener("click", () => {
        const cat = _categoriesCache.find(x => x.id === btn.dataset.id);
        if (cat) openCategorieEditModal(cat);
      }));
    ul.querySelectorAll(".btn-delete").forEach(btn =>
      btn.addEventListener("click", () => desactiverCategorie(btn.dataset.id)));
    ul.querySelectorAll(".color-preview[data-color]").forEach(el =>
      el.style.setProperty("--cat-color", el.dataset.color));
  }

  renderList(ulR, data.filter(c => c.type === "recette"));
  renderList(ulD, data.filter(c => c.type === "depense"));
}

function openCategorieEditModal(cat) {
  const form = document.getElementById("form-categorie");
  form.dataset.id = cat.id;
  setStat("modal-categorie-title", "Modifier la catégorie");
  document.getElementById("cat-nom").value     = cat.nom ?? "";
  document.getElementById("cat-type").value    = cat.type ?? "recette";
  document.getElementById("cat-couleur").value = cat.couleur ?? "#c9a84c";
  const preview = document.getElementById("cat-couleur-preview");
  const hex     = document.getElementById("cat-couleur-hex");
  if (preview) preview.style.background = cat.couleur ?? "#c9a84c";
  if (hex)     hex.textContent          = cat.couleur ?? "#c9a84c";
  document.getElementById("modal-categorie-submit").textContent = "Mettre à jour";
  hideError("modal-categorie-error");
  openModal("modal-categorie");
}

async function desactiverCategorie(id) {
  if (!confirm("Désactiver cette catégorie ?")) return;
  const res = await apiDelete(`/categories/${id}`);
  if (res && (res.ok || res.status === 204)) loadCategories();
}

function initCategorieModal() {
  bindModalClose("modal-categorie", "modal-categorie-close", "modal-categorie-cancel");

  document.getElementById("cat-couleur")?.addEventListener("input", e => {
    const val = e.target.value;
    const preview = document.getElementById("cat-couleur-preview");
    const hex     = document.getElementById("cat-couleur-hex");
    if (preview) preview.style.background = val;
    if (hex)     hex.textContent          = val;
  });

  document.getElementById("btn-new-categorie")?.addEventListener("click", () => {
    const form = document.getElementById("form-categorie");
    form.reset();
    delete form.dataset.id;
    setStat("modal-categorie-title", "Nouvelle catégorie");
    document.getElementById("cat-couleur").value = "#c9a84c";
    const preview = document.getElementById("cat-couleur-preview");
    const hex     = document.getElementById("cat-couleur-hex");
    if (preview) preview.style.background = "#c9a84c";
    if (hex)     hex.textContent          = "#c9a84c";
    document.getElementById("modal-categorie-submit").textContent = "Enregistrer";
    hideError("modal-categorie-error");
    openModal("modal-categorie");
  });

  document.getElementById("form-categorie")?.addEventListener("submit", async e => {
    e.preventDefault();
    const form = e.target;
    const editId = form.dataset.id;
    const btn = document.getElementById("modal-categorie-submit");
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    hideError("modal-categorie-error");

    const body = {
      nom:     document.getElementById("cat-nom").value,
      type:    document.getElementById("cat-type").value,
      couleur: document.getElementById("cat-couleur").value,
    };

    try {
      const res = editId
        ? await apiPut(`/categories/${editId}`, body)
        : await apiPost("/categories", body);
      if (!res || !res.ok) {
        showError("modal-categorie-error", apiErrMsg(await res?.json().catch(() => ({}))));
      } else {
        closeModal("modal-categorie");
        loadCategories();
      }
    } finally {
      btn.disabled = false;
      btn.textContent = editId ? "Mettre à jour" : "Enregistrer";
    }
  });
}

// ─── Utilisateurs ─────────────────────────────────────────────────────────────

async function loadUtilisateurs() {
  const tbody = document.getElementById("utilisateurs-tbody");
  if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="table-loading"><span class="spinner"></span></td></tr>';
  const res = await fetchWithAuth("/utilisateurs");
  if (!res) return;
  if (res.status === 403) {
    if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="table-empty">Accès réservé aux administrateurs.</td></tr>';
    return;
  }
  if (!res.ok) {
    if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="table-empty">Impossible de charger les utilisateurs.</td></tr>';
    return;
  }
  _utilisateursCache = await res.json();
  renderUtilisateurRows(_utilisateursCache);
}

const _ROLES = ["admin", "tresorier", "lecteur"];

function renderUtilisateurRows(data) {
  const tbody = document.getElementById("utilisateurs-tbody");
  if (!tbody) return;
  const me = getUser();
  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="table-empty">Aucun utilisateur.</td></tr>';
    return;
  }
  tbody.innerHTML = data.map(u => `
    <tr>
      <td>${escHtml(u.nom)}</td>
      <td>${escHtml(u.prenom)}</td>
      <td>${escHtml(u.email)}</td>
      <td>
        <select class="role-select" data-id="${escHtml(u.id)}" ${u.id === me?.id ? "disabled" : ""}>
          ${_ROLES.map(r => `<option value="${r}" ${u.role === r ? "selected" : ""}>${r}</option>`).join("")}
        </select>
      </td>
      <td><span class="badge badge-${u.actif ? "actif" : "inactif"}">${u.actif ? "Actif" : "Inactif"}</span></td>
      <td class="td-actions">
        <button class="btn-icon btn-delete" data-id="${escHtml(u.id)}"
          title="Désactiver" ${u.id === me?.id ? "disabled" : ""}>✕</button>
      </td>
    </tr>`).join("");

  tbody.querySelectorAll(".role-select").forEach(sel =>
    sel.addEventListener("change", async () => {
      const res = await apiPut(`/utilisateurs/${sel.dataset.id}`, { role: sel.value });
      if (!res || !res.ok) {
        alert("Impossible de modifier le rôle.");
        await loadUtilisateurs();
      }
    }));
  tbody.querySelectorAll(".btn-delete").forEach(btn =>
    btn.addEventListener("click", async () => {
      if (!confirm("Désactiver cet utilisateur ? Il ne pourra plus se connecter.")) return;
      const res = await apiDelete(`/utilisateurs/${btn.dataset.id}`);
      if (res && (res.ok || res.status === 204)) loadUtilisateurs();
    }));
}

// ─── Paramètres ───────────────────────────────────────────────────────────────

function initParametresTabs() {
  document.querySelectorAll(".settings-tabs .tab-btn").forEach(btn =>
    btn.addEventListener("click", () => {
      document.querySelectorAll(".settings-tabs .tab-btn").forEach(b => b.classList.remove("active"));
      document.querySelectorAll(".settings-tabs .tab-panel").forEach(p => p.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(btn.dataset.tab)?.classList.add("active");
      if (btn.dataset.tab === "settings-utilisateurs") loadUtilisateurs();
      if (btn.dataset.tab === "settings-exercices")    loadExercices();
      if (btn.dataset.tab === "settings-journal")      loadJournal();
    }));
  document.getElementById("filter-journal-table")?.addEventListener("change", loadJournal);
}

// ─── Exercices ────────────────────────────────────────────────────────────────

let _exercicesCache = [];

async function loadExercices() {
  const tbody = document.getElementById("exercices-tbody");
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="6" class="table-loading"><span class="spinner"></span></td></tr>';
  const res = await fetchWithAuth("/exercices");
  if (!res || !res.ok) {
    tbody.innerHTML = '<tr><td colspan="6" class="table-empty">Impossible de charger les exercices.</td></tr>';
    return;
  }
  _exercicesCache = await res.json();
  renderExercicesRows(_exercicesCache);
}

function renderExercicesRows(data) {
  const tbody = document.getElementById("exercices-tbody");
  if (!tbody) return;
  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="table-empty">Aucun exercice enregistré.</td></tr>';
    return;
  }
  tbody.innerHTML = data.map(ex => `
    <tr>
      <td>${ex.annee}</td>
      <td>${formatDate(ex.date_debut)}</td>
      <td>${formatDate(ex.date_fin)}</td>
      <td><span class="badge badge-exercice-${ex.statut}">${ex.statut}</span></td>
      <td>${ex.solde_cloture != null ? formatEur(ex.solde_cloture) : "—"}</td>
      <td class="td-actions">
        <button class="btn-icon btn-bilan" data-id="${escHtml(ex.id)}" title="Voir bilan">📋</button>
        ${ex.statut === "ouvert" ? `<button class="btn-icon btn-cloturer btn-delete" data-id="${escHtml(ex.id)}" title="Clôturer">🔒</button>` : ""}
      </td>
    </tr>
  `).join("");

  tbody.querySelectorAll(".btn-bilan").forEach(btn =>
    btn.addEventListener("click", () => loadBilanExercice(btn.dataset.id)));
  tbody.querySelectorAll(".btn-cloturer").forEach(btn =>
    btn.addEventListener("click", () => cloturerExercice(btn.dataset.id)));
}

async function cloturerExercice(id) {
  if (!confirm("Clôturer cet exercice ?\n\nCette action est irréversible. Le solde sera figé.")) return;
  const res = await fetchWithAuth(`/exercices/${id}/cloturer`, { method: "POST" });
  if (res && res.ok) {
    loadExercices();
  } else {
    const err = await res?.json().catch(() => ({}));
    alert(err.detail || "Erreur lors de la clôture.");
  }
}

async function loadBilanExercice(id) {
  const overlay = document.getElementById("modal-bilan");
  const body    = document.getElementById("modal-bilan-body");
  const title   = document.getElementById("modal-bilan-title");
  if (!overlay) return;
  body.innerHTML = '<p class="table-loading"><span class="spinner"></span></p>';
  overlay.classList.remove("hidden");
  const res = await fetchWithAuth(`/exercices/${id}/bilan`);
  if (!res || !res.ok) {
    body.innerHTML = '<p class="table-empty">Impossible de charger le bilan.</p>';
    return;
  }
  const d  = await res.json();
  const ex = d.exercice;
  if (title) title.textContent = `Bilan ${ex.annee}`;
  const soldeClass = d.solde >= 0 ? "solde-positif" : "solde-negatif";
  body.innerHTML = `
    <div class="bilan-grid">
      <div class="bilan-stat">
        <div class="bilan-label">Recettes totales</div>
        <div class="bilan-value solde-positif">${formatEur(d.total_recettes)}</div>
      </div>
      <div class="bilan-stat">
        <div class="bilan-label">Dépenses totales</div>
        <div class="bilan-value solde-negatif">${formatEur(d.total_depenses)}</div>
      </div>
      <div class="bilan-stat">
        <div class="bilan-label">Solde net</div>
        <div class="bilan-value ${soldeClass}">${formatEur(d.solde)}</div>
      </div>
      <div class="bilan-stat">
        <div class="bilan-label">Transactions</div>
        <div class="bilan-value">${d.nb_transactions}</div>
      </div>
      <div class="bilan-stat">
        <div class="bilan-label">Membres cotisants</div>
        <div class="bilan-value">${d.nb_cotisants}</div>
      </div>
    </div>
  `;
}

function initExerciceModal() {
  bindModalClose("modal-exercice", "modal-exercice-close", "modal-exercice-cancel");
  document.getElementById("btn-new-exercice")?.addEventListener("click", () => openModal("modal-exercice"));

  document.getElementById("form-exercice")?.addEventListener("submit", async e => {
    e.preventDefault();
    const btn = document.getElementById("modal-exercice-submit");
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    hideError("modal-exercice-error");
    const body = {
      annee:      parseInt(document.getElementById("ex-annee").value),
      date_debut: document.getElementById("ex-date-debut").value,
      date_fin:   document.getElementById("ex-date-fin").value,
    };
    try {
      const res = await fetchWithAuth("/exercices", { method: "POST", body: JSON.stringify(body) });
      if (!res || !res.ok) {
        const err = await res?.json().catch(() => ({}));
        showError("modal-exercice-error", err.detail || "Erreur.");
      } else {
        closeModal("modal-exercice");
        loadExercices();
      }
    } finally {
      btn.disabled = false;
      btn.textContent = "Créer";
    }
  });

  const bilanOverlay = document.getElementById("modal-bilan");
  const closeBilan = () => bilanOverlay?.classList.add("hidden");
  document.getElementById("modal-bilan-close")?.addEventListener("click", closeBilan);
  document.getElementById("modal-bilan-fermer")?.addEventListener("click", closeBilan);
  bilanOverlay?.addEventListener("click", e => { if (e.target === bilanOverlay) closeBilan(); });
}

// ─── Journal ──────────────────────────────────────────────────────────────────

async function loadJournal() {
  console.log('Loading journal...');
  const tbody = document.getElementById("journal-tbody");
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="5" class="table-loading"><span class="spinner"></span></td></tr>';
  const table = document.getElementById("filter-journal-table")?.value || "";
  const url = "/audit-log" + (table ? `?table_name=${encodeURIComponent(table)}` : "");
  const res = await fetchWithAuth(url);
  if (!res || !res.ok) {
    tbody.innerHTML = '<tr><td colspan="5" class="table-empty">Impossible de charger le journal.</td></tr>';
    return;
  }
  const data = await res.json();
  console.log('Journal data:', data);
  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="table-empty">Aucune entrée dans le journal.</td></tr>';
    return;
  }
  const labels = { CREATE: "Création", UPDATE: "Modification", DELETE: "Suppression" };
  tbody.innerHTML = data.map(e => `
    <tr>
      <td>${e.created_at ? new Date(e.created_at).toLocaleString("fr-FR") : "—"}</td>
      <td>${escHtml(e.user_email || "—")}</td>
      <td><span class="badge badge-action-${(e.action || "").toLowerCase()}">${labels[e.action] || escHtml(e.action)}</span></td>
      <td>${escHtml(e.table_name)}</td>
      <td class="td-journal-details">${e.details ? escHtml(JSON.stringify(e.details)) : "—"}</td>
    </tr>
  `).join("");
}

async function loadParametres() {
  await Promise.all([loadComptes(), loadCategories()]);
}

// ─── Tarifs ───────────────────────────────────────────────────────────────────

let _tarifsCache = [];
let _currentTarifVente = null;

function _debounce(fn, delay) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), delay); };
}

async function loadTarifs() {
  const tbody = document.getElementById("tarifs-tbody");
  if (tbody) tbody.innerHTML = '<tr><td colspan="8" class="table-loading"><span class="spinner"></span></td></tr>';
  const res = await fetchWithAuth("/tarifs?actif=true");
  if (!res || !res.ok) {
    if (tbody) tbody.innerHTML = '<tr><td colspan="8" class="table-empty">Impossible de charger les tarifs.</td></tr>';
    return;
  }
  _tarifsCache = await res.json();
  renderTarifRows(_tarifsCache);
}

function _syncTarifCategorieSelect() {
  const sel = document.getElementById("tarif-categorie");
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = '<option value="">— Sans catégorie —</option>';
  _categoriesCache.filter(c => c.actif && c.type === "recette").forEach(c => {
    const opt = document.createElement("option");
    opt.value = c.id; opt.textContent = c.nom;
    sel.appendChild(opt);
  });
  if (current && [...sel.options].some(o => o.value === current)) sel.value = current;
}

function _syncTarifEvenementSelect() {
  const sel = document.getElementById("tarif-evenement");
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = '<option value="">— Aucun événement —</option>';
  _evenementsCache.forEach(ev => {
    const opt = document.createElement("option");
    opt.value = ev.id; opt.textContent = ev.nom;
    sel.appendChild(opt);
  });
  if (current && [...sel.options].some(o => o.value === current)) sel.value = current;
}

function renderTarifRows(data) {
  const tbody = document.getElementById("tarifs-tbody");
  if (!tbody) return;
  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="table-empty">Aucun tarif actif.</td></tr>';
    return;
  }
  tbody.innerHTML = data.map(t => {
    const hasLimit = t.places_max != null;
    const pct      = hasLimit ? Math.min(100, Math.round((t.places_vendues / t.places_max) * 100)) : null;
    const complet  = hasLimit && t.places_vendues >= t.places_max;
    const progressHtml = hasLimit
      ? `<div class="tarif-progress-wrap">
           <div class="tarif-progress-bar">
             <div class="tarif-progress-fill ${complet ? "complet" : ""}" style="width:${pct}%"></div>
           </div>
           <span class="tarif-progress-label">${pct}%</span>
         </div>`
      : '<span class="tarif-progress-label">—</span>';

    return `<tr>
      <td>${escHtml(t.nom)} ${complet ? '<span class="badge-complet">Complet</span>' : ""}</td>
      <td>${escHtml(t.description ?? "—")}</td>
      <td>${formatEur(t.prix)}</td>
      <td>${t.places_max != null ? t.places_max : "∞"}</td>
      <td>${t.places_vendues}</td>
      <td>${progressHtml}</td>
      <td>${t.evenement_id ? escHtml(_evenementsCache.find(e => e.id === t.evenement_id)?.nom ?? "—") : "—"}</td>
      <td class="td-actions td-actions-3">
        <button class="btn-icon btn-edit"     data-id="${escHtml(t.id)}" title="Modifier">✎</button>
        <button class="btn-icon btn-sell"     data-id="${escHtml(t.id)}" title="Vendre" ${complet ? "disabled" : ""}>🛒</button>
        <button class="btn-icon btn-deactivate" data-id="${escHtml(t.id)}" title="Désactiver">✕</button>
      </td>
    </tr>`;
  }).join("");

  tbody.querySelectorAll(".btn-edit").forEach(btn =>
    btn.addEventListener("click", () => {
      const t = _tarifsCache.find(x => x.id === btn.dataset.id);
      if (t) openTarifEditModal(t);
    }));
  tbody.querySelectorAll(".btn-sell").forEach(btn =>
    btn.addEventListener("click", () => {
      const t = _tarifsCache.find(x => x.id === btn.dataset.id);
      if (t) openVenteModal(t);
    }));
  tbody.querySelectorAll(".btn-deactivate").forEach(btn =>
    btn.addEventListener("click", () => desactiverTarif(btn.dataset.id)));
}

function openTarifEditModal(tarif) {
  const form = document.getElementById("form-tarif");
  form.dataset.id = tarif.id;
  setStat("modal-tarif-title", "Modifier le tarif");
  document.getElementById("tarif-nom").value          = tarif.nom ?? "";
  document.getElementById("tarif-description").value  = tarif.description ?? "";
  document.getElementById("tarif-prix").value         = tarif.prix ?? "";
  document.getElementById("tarif-places-max").value   = tarif.places_max ?? "";
  _syncTarifCategorieSelect();
  _syncTarifEvenementSelect();
  document.getElementById("tarif-categorie").value    = tarif.categorie_id ?? "";
  document.getElementById("tarif-evenement").value    = tarif.evenement_id ?? "";
  document.getElementById("modal-tarif-submit").textContent = "Mettre à jour";
  hideError("modal-tarif-error");
  openModal("modal-tarif");
}

async function desactiverTarif(id) {
  if (!confirm("Désactiver ce tarif ?")) return;
  const res = await apiDelete(`/tarifs/${id}`);
  if (res && (res.ok || res.status === 204)) loadTarifs();
}

function initTarifModal() {
  bindModalClose("modal-tarif", "modal-tarif-close", "modal-tarif-cancel");

  document.getElementById("btn-new-tarif")?.addEventListener("click", () => {
    const form = document.getElementById("form-tarif");
    form.reset();
    delete form.dataset.id;
    setStat("modal-tarif-title", "Nouveau tarif");
    _syncTarifCategorieSelect();
    _syncTarifEvenementSelect();
    document.getElementById("modal-tarif-submit").textContent = "Enregistrer";
    hideError("modal-tarif-error");
    openModal("modal-tarif");
  });

  document.getElementById("form-tarif")?.addEventListener("submit", async e => {
    e.preventDefault();
    const form   = e.target;
    const editId = form.dataset.id;
    const btn    = document.getElementById("modal-tarif-submit");
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    hideError("modal-tarif-error");

    const placesMaxRaw = document.getElementById("tarif-places-max").value;
    const body = {
      nom:          document.getElementById("tarif-nom").value,
      description:  document.getElementById("tarif-description").value || null,
      prix:         parseFloat(document.getElementById("tarif-prix").value) || 0,
      places_max:   placesMaxRaw !== "" ? parseInt(placesMaxRaw, 10) : null,
      categorie_id: document.getElementById("tarif-categorie").value || null,
      evenement_id: document.getElementById("tarif-evenement").value || null,
    };

    try {
      const res = editId
        ? await apiPut(`/tarifs/${editId}`, body)
        : await apiPost("/tarifs", body);
      if (!res || !res.ok) {
        showError("modal-tarif-error", apiErrMsg(await res?.json().catch(() => ({}))));
      } else {
        closeModal("modal-tarif");
        loadTarifs();
      }
    } finally {
      btn.disabled = false;
      btn.textContent = editId ? "Mettre à jour" : "Enregistrer";
    }
  });
}

// ─── Vente tarif ──────────────────────────────────────────────────────────────

function _updateVenteTotal() {
  const qty   = parseInt(document.getElementById("vente-quantite")?.value, 10) || 0;
  const prix  = _currentTarifVente?.prix ?? 0;
  const total = document.getElementById("vente-total");
  if (total) total.textContent = `Total : ${formatEur(qty * prix)}`;
}

function openVenteModal(tarif) {
  _currentTarifVente = tarif;
  const hasLimit  = tarif.places_max != null;
  const restantes = hasLimit ? tarif.places_max - tarif.places_vendues : null;
  const info = document.getElementById("vente-tarif-info");
  if (info) {
    info.innerHTML = `<strong>${escHtml(tarif.nom)}</strong> — ${formatEur(tarif.prix)} / place`
      + (hasLimit ? `<br><small>${restantes} place${restantes !== 1 ? "s" : ""} disponible${restantes !== 1 ? "s" : ""}</small>` : "");
  }
  const qty = document.getElementById("vente-quantite");
  if (qty) { qty.value = 1; if (hasLimit) qty.max = restantes; else qty.removeAttribute("max"); }
  _updateVenteTotal();
  hideError("modal-vente-error");
  openModal("modal-vente");
}

function initVenteModal() {
  bindModalClose("modal-vente", "modal-vente-close", "modal-vente-cancel");

  document.getElementById("vente-quantite")?.addEventListener("input", _updateVenteTotal);

  document.getElementById("form-vente")?.addEventListener("submit", async e => {
    e.preventDefault();
    if (!_currentTarifVente) return;
    const btn = document.getElementById("modal-vente-submit");
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    hideError("modal-vente-error");

    const quantite = parseInt(document.getElementById("vente-quantite").value, 10) || 0;
    try {
      const res = await apiPost(`/tarifs/${_currentTarifVente.id}/vente`, { quantite });
      if (!res || !res.ok) {
        showError("modal-vente-error", apiErrMsg(await res?.json().catch(() => ({}))));
      } else {
        closeModal("modal-vente");
        loadTarifs();
        loadDashboardStats();
      }
    } finally {
      btn.disabled = false;
      btn.textContent = "🛒 Confirmer la vente";
    }
  });
}

// ─── Vérifications caisse ─────────────────────────────────────────────────────

let _verificationsCache  = [];
let _currentVcaId        = null;
let _vcaMontantTheorique = null;

async function loadVerifications() {
  const tbody = document.getElementById("verifications-tbody");
  if (tbody) tbody.innerHTML = '<tr><td colspan="9" class="table-loading"><span class="spinner"></span></td></tr>';
  const res = await fetchWithAuth("/verifications");
  if (!res || !res.ok) {
    if (tbody) tbody.innerHTML = '<tr><td colspan="9" class="table-empty">Impossible de charger les vérifications.</td></tr>';
    return;
  }
  _verificationsCache = await res.json();
  renderVerificationRows(_verificationsCache);
}

function renderVerificationRows(data) {
  const tbody = document.getElementById("verifications-tbody");
  if (!tbody) return;
  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="table-empty">Aucune vérification enregistrée.</td></tr>';
    return;
  }
  const statutBadge = s => `<span class="badge-${s}">${s}</span>`;
  tbody.innerHTML = data.map(v => {
    const ecartCls = v.ecart > 0 ? "positif" : v.ecart < 0 ? "negatif" : "";
    return `<tr>
      <td>${formatDate(v.date_verification)}</td>
      <td>${escHtml(v.compte_nom ?? "—")}</td>
      <td>${v.evenement_nom ? escHtml(v.evenement_nom) : "—"}</td>
      <td>${formatEur(v.montant_theorique)}</td>
      <td>${formatEur(v.montant_reel)}</td>
      <td class="verification-ecart ${ecartCls}">${v.ecart >= 0 ? "+" : ""}${formatEur(v.ecart)}</td>
      <td>${statutBadge(v.statut)}</td>
      <td>${v.note ? escHtml(v.note) : "—"}</td>
      <td class="td-actions td-actions-2">
        <button class="btn-icon btn-edit"   data-id="${escHtml(v.id)}" title="Mettre à jour">✎</button>
        <button class="btn-icon btn-delete" data-id="${escHtml(v.id)}" title="Supprimer">🗑</button>
      </td>
    </tr>`;
  }).join("");

  tbody.querySelectorAll(".btn-edit").forEach(btn =>
    btn.addEventListener("click", () => openVcaUpdateModal(btn.dataset.id)));
  tbody.querySelectorAll(".btn-delete").forEach(btn =>
    btn.addEventListener("click", () => deleteVerification(btn.dataset.id)));
}

function _syncVcaCompteSelect() {
  const sel = document.getElementById("vca-compte");
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = '<option value="">— Choisir un compte —</option>';
  _comptesCache.filter(c => c.actif).forEach(c => {
    const opt = document.createElement("option");
    opt.value = c.id; opt.textContent = c.nom;
    sel.appendChild(opt);
  });
  if (current && [...sel.options].some(o => o.value === current)) sel.value = current;
}

function _syncVcaEvenementSelect() {
  const sel = document.getElementById("vca-evenement");
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = '<option value="">— Aucun événement —</option>';
  _evenementsCache.forEach(ev => {
    const opt = document.createElement("option");
    opt.value = ev.id; opt.textContent = ev.nom;
    sel.appendChild(opt);
  });
  if (current && [...sel.options].some(o => o.value === current)) sel.value = current;
}

async function _updateVcaPreview() {
  const compteId = document.getElementById("vca-compte")?.value;
  const date     = document.getElementById("vca-date")?.value;
  const montant  = parseFloat(document.getElementById("vca-montant-reel")?.value);
  const marge    = parseFloat(document.getElementById("vca-marge")?.value) || 5;
  const preview  = document.getElementById("vca-preview");
  if (!preview) return;

  if (!compteId || !date) { preview.innerHTML = ""; _vcaMontantTheorique = null; return; }

  preview.innerHTML = '<span class="table-loading"><span class="spinner"></span></span>';
  const res = await fetchWithAuth(`/verifications/preview?compte_id=${encodeURIComponent(compteId)}&date_verification=${encodeURIComponent(date)}`);
  if (!res || !res.ok) { preview.innerHTML = '<span style="color:var(--danger)">Erreur lors du calcul.</span>'; return; }

  const { montant_theorique } = await res.json();
  _vcaMontantTheorique = montant_theorique;

  const ecart    = isNaN(montant) ? null : montant - montant_theorique;
  const ecartOk  = ecart != null && Math.abs(ecart) <= marge;
  const ecartCls = ecart == null ? "" : ecartOk ? "ok" : "alerte";

  preview.innerHTML = `
    <div class="vca-preview-grid">
      <div class="vca-preview-item">
        <span class="vca-preview-label">Montant théorique</span>
        <span class="vca-preview-value">${formatEur(montant_theorique)}</span>
      </div>
      ${ecart != null ? `
      <div class="vca-preview-item">
        <span class="vca-preview-label">Écart</span>
        <span class="vca-preview-value vca-preview-ecart ${ecartCls}">${ecart >= 0 ? "+" : ""}${formatEur(ecart)}</span>
      </div>` : ""}
    </div>`;
}

const _debouncedVcaPreview = _debounce(_updateVcaPreview, 600);

function initVerificationModal() {
  bindModalClose("modal-verification", "modal-verification-close", "modal-verification-cancel");

  document.getElementById("btn-new-verification")?.addEventListener("click", () => {
    const form = document.getElementById("form-verification");
    form.reset();
    _syncVcaCompteSelect();
    _syncVcaEvenementSelect();
    const preview = document.getElementById("vca-preview");
    if (preview) preview.innerHTML = "";
    _vcaMontantTheorique = null;
    document.getElementById("vca-marge").value = "5";
    hideError("modal-verification-error");
    openModal("modal-verification");
  });

  ["vca-compte", "vca-date"].forEach(id =>
    document.getElementById(id)?.addEventListener("change", _debouncedVcaPreview));
  document.getElementById("vca-montant-reel")?.addEventListener("input", _debouncedVcaPreview);
  document.getElementById("vca-marge")?.addEventListener("input", _debouncedVcaPreview);

  document.getElementById("form-verification")?.addEventListener("submit", async e => {
    e.preventDefault();
    const btn = document.getElementById("modal-verification-submit");
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    hideError("modal-verification-error");

    const body = {
      compte_id:         document.getElementById("vca-compte").value,
      evenement_id:      document.getElementById("vca-evenement").value || null,
      date_verification: document.getElementById("vca-date").value,
      montant_reel:      parseFloat(document.getElementById("vca-montant-reel").value) || 0,
      marge_erreur:      parseFloat(document.getElementById("vca-marge").value) || 5,
    };

    try {
      const res = await apiPost("/verifications", body);
      if (!res || !res.ok) {
        showError("modal-verification-error", apiErrMsg(await res?.json().catch(() => ({}))));
      } else {
        closeModal("modal-verification");
        loadVerifications();
        loadAlerteBanner();
      }
    } finally {
      btn.disabled = false;
      btn.textContent = "Créer la vérification";
    }
  });
}

function openVcaUpdateModal(id) {
  _currentVcaId = id;
  const v = _verificationsCache.find(x => x.id === id);
  setStat("modal-vca-update-title", v ? `Mise à jour — ${formatDate(v.date_verification)}` : "Mettre à jour");
  document.getElementById("vca-update-statut").value = "valide";
  document.getElementById("vca-update-note").value   = v?.note ?? "";
  hideError("modal-vca-update-error");
  openModal("modal-vca-update");
}

function initVcaUpdateModal() {
  bindModalClose("modal-vca-update", "modal-vca-update-close", "modal-vca-update-cancel");

  document.getElementById("form-vca-update")?.addEventListener("submit", async e => {
    e.preventDefault();
    if (!_currentVcaId) return;
    const btn = document.getElementById("modal-vca-update-submit");
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    hideError("modal-vca-update-error");

    const body = {
      statut: document.getElementById("vca-update-statut").value,
      note:   document.getElementById("vca-update-note").value || null,
    };

    try {
      const res = await apiPut(`/verifications/${_currentVcaId}`, body);
      if (!res || !res.ok) {
        showError("modal-vca-update-error", apiErrMsg(await res?.json().catch(() => ({}))));
      } else {
        closeModal("modal-vca-update");
        loadVerifications();
        loadAlerteBanner();
      }
    } finally {
      btn.disabled = false;
      btn.textContent = "Enregistrer";
    }
  });
}

async function deleteVerification(id) {
  if (!confirm("Supprimer cette vérification ?")) return;
  const res = await apiDelete(`/verifications/${id}`);
  if (res && (res.ok || res.status === 204)) {
    loadVerifications();
    loadAlerteBanner();
  }
}

// ─── Profil panel ─────────────────────────────────────────────────────────────

async function loadProfil() {
  const res = await fetchWithAuth("/utilisateurs/me");
  if (!res || !res.ok) return;
  const u = await res.json();
  setStat("profil-nom",    u.nom    ?? "—");
  setStat("profil-prenom", u.prenom ?? "—");
  setStat("profil-email",  u.email  ?? "—");
  const roleEl = document.getElementById("profil-role");
  if (roleEl) roleEl.innerHTML = `<span class="badge badge-${escHtml(u.role ?? "")}">${escHtml(u.role ?? "—")}</span>`;
  const nomEl    = document.getElementById("profil-edit-nom");
  const prenomEl = document.getElementById("profil-edit-prenom");
  if (nomEl)    nomEl.value    = u.nom    ?? "";
  if (prenomEl) prenomEl.value = u.prenom ?? "";
}

function openProfilPanel() {
  document.getElementById("profil-overlay")?.classList.remove("hidden");
  document.getElementById("profil-panel")?.classList.add("open");
  loadProfil();
}

function closeProfilPanel() {
  document.getElementById("profil-overlay")?.classList.add("hidden");
  document.getElementById("profil-panel")?.classList.remove("open");
}

function initProfilPanel() {
  document.getElementById("btn-profil")?.addEventListener("click", openProfilPanel);
  document.getElementById("profil-close")?.addEventListener("click", closeProfilPanel);
  document.getElementById("profil-overlay")?.addEventListener("click", closeProfilPanel);

  document.getElementById("form-profil")?.addEventListener("submit", async e => {
    e.preventDefault();
    const btn = document.getElementById("profil-submit");
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    hideError("profil-edit-error");

    const body = {
      nom:    document.getElementById("profil-edit-nom").value.trim()    || null,
      prenom: document.getElementById("profil-edit-prenom").value.trim() || null,
    };

    try {
      const res = await apiPut("/utilisateurs/me", body);
      if (!res || !res.ok) {
        showError("profil-edit-error", apiErrMsg(await res?.json().catch(() => ({}))));
      } else {
        const u = await res.json();
        setStat("profil-nom",    u.nom    ?? "—");
        setStat("profil-prenom", u.prenom ?? "—");
        // update header display
        setStat("user-name", u.email || "");
      }
    } finally {
      btn.disabled = false;
      btn.textContent = "Enregistrer";
    }
  });

  document.getElementById("form-password")?.addEventListener("submit", async e => {
    e.preventDefault();
    hideError("pwd-error");
    const errEl   = document.getElementById("pwd-error");
    const ancien  = document.getElementById("pwd-ancien").value;
    const nouveau = document.getElementById("pwd-nouveau").value;
    const confirm = document.getElementById("pwd-confirmer").value;

    if (nouveau.length < 8) {
      showError("pwd-error", "Le nouveau mot de passe doit contenir au moins 8 caractères.");
      return;
    }
    if (nouveau !== confirm) {
      showError("pwd-error", "Les deux mots de passe ne correspondent pas.");
      return;
    }

    const btn = document.getElementById("pwd-submit");
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';

    try {
      const res = await fetchWithAuth("/utilisateurs/me/password", {
        method: "PUT",
        body: JSON.stringify({ ancien_password: ancien, nouveau_password: nouveau }),
      });
      if (!res || !res.ok) {
        showError("pwd-error", apiErrMsg(await res?.json().catch(() => ({}))));
      } else {
        document.getElementById("form-password").reset();
        if (errEl) {
          errEl.textContent = "Mot de passe mis à jour.";
          errEl.classList.add("show", "pwd-success");
          setTimeout(() => { errEl.classList.remove("show", "pwd-success"); }, 3000);
        }
      }
    } finally {
      btn.disabled = false;
      btn.textContent = "Changer le mot de passe";
    }
  });
}

// ─── Inviter utilisateur ──────────────────────────────────────────────────────

function initInviterModal() {
  bindModalClose("modal-inviter", "modal-inviter-close", "modal-inviter-cancel");

  document.getElementById("btn-inviter")?.addEventListener("click", () => {
    document.getElementById("form-inviter").reset();
    document.getElementById("invite-temp-password").classList.add("hidden");
    hideError("modal-inviter-error");
    document.getElementById("modal-inviter-submit").textContent = "✉️ Inviter";
    openModal("modal-inviter");
  });

  document.getElementById("form-inviter")?.addEventListener("submit", async e => {
    e.preventDefault();
    const btn = document.getElementById("modal-inviter-submit");
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';
    hideError("modal-inviter-error");
    document.getElementById("invite-temp-password").classList.add("hidden");

    const body = {
      nom:    document.getElementById("invite-nom").value.trim(),
      prenom: document.getElementById("invite-prenom").value.trim(),
      email:  document.getElementById("invite-email").value.trim(),
      role:   document.getElementById("invite-role").value,
    };

    try {
      const res = await apiPost("/utilisateurs/inviter", body);
      if (!res || !res.ok) {
        showError("modal-inviter-error", apiErrMsg(await res?.json().catch(() => ({}))));
      } else {
        const data = await res.json();
        const alertEl = document.getElementById("invite-temp-password");
        alertEl.innerHTML = `Communiquez ce mot de passe à l'utilisateur :
          <span class="temp-password-value">${escHtml(data.temp_password)}</span>
          <button type="button" class="btn-copy" id="btn-copy-pwd">Copier</button>`;
        alertEl.classList.remove("hidden");
        document.getElementById("btn-copy-pwd")?.addEventListener("click", () => {
          navigator.clipboard.writeText(data.temp_password).then(() => {
            const copyBtn = document.getElementById("btn-copy-pwd");
            if (copyBtn) { copyBtn.textContent = "✓ Copié"; setTimeout(() => { copyBtn.textContent = "Copier"; }, 2000); }
          });
        });
        document.getElementById("modal-inviter-submit").textContent = "✉️ Inviter un autre";
        document.getElementById("form-inviter").reset();
        loadUtilisateurs();
      }
    } finally {
      btn.disabled = false;
    }
  });
}

// ─── Alerte banner ────────────────────────────────────────────────────────────

async function loadAlerteBanner() {
  const banner = document.getElementById("alerte-banner");
  const text   = document.getElementById("alerte-banner-text");
  if (!banner) return;
  const res = await fetchWithAuth("/verifications?statut=alerte");
  if (!res || !res.ok) return;
  const alertes = await res.json();
  if (!alertes.length) {
    banner.classList.add("hidden");
    return;
  }
  banner.classList.remove("hidden");
  if (text) {
    text.textContent = `${alertes.length} vérification${alertes.length > 1 ? "s" : ""} en alerte`;
  }
}

// ─── Budget ───────────────────────────────────────────────────────────────────

async function loadBudget() {
  const section = document.getElementById('section-budget');
  if (!section?.classList.contains('active')) return;
  const exercice = document.getElementById('budget-exercice')?.value || 2026;
  const res = await fetchWithAuth(`/budgets?exercice=${exercice}`);
  if (!res || !res.ok) return;
  const data = await res.json();
  renderBudgetTables(data);
}

function renderBudgetTables(data) {
  console.log('Budget data:', data);
  console.log('tbody recettes:', document.getElementById('budget-recettes-tbody'));
  console.log('tbody depenses:', document.getElementById('budget-depenses-tbody'));
  const recettes = data.filter(d => d.categorie_type === 'recette');
  const depenses = data.filter(d => d.categorie_type === 'depense');

  const sum = (items, key) => items.reduce((acc, d) => acc + d[key], 0);

  const renderRows = (items, tbodyId, prefix) => {
    const el = document.getElementById(tbodyId);
    if (!el) return;
    if (!items.length) {
      el.innerHTML = '<tr><td colspan="6" class="table-empty">Aucun budget défini</td></tr>';
    } else {
      el.innerHTML = items.map(d => `
        <tr>
          <td>${escHtml(d.categorie_nom)}</td>
          <td class="col-num">${d.montant_prevu.toFixed(2)} €</td>
          <td class="col-num">${d.montant_reel.toFixed(2)} €</td>
          <td class="col-num ${d.ecart >= 0 ? 'solde-positif' : 'solde-negatif'}">${d.ecart.toFixed(2)} €</td>
          <td class="col-pct">
            <div class="budget-progress-wrap">
              <div class="budget-progress-bar">
                <div class="budget-progress-fill ${d.pct > 90 ? 'danger' : ''}" data-pct="${Math.min(d.pct, 100)}"></div>
              </div>
              <span class="budget-progress-label">${d.pct}%</span>
            </div>
          </td>
          <td><button class="btn-delete" data-id="${d.id}">✕</button></td>
        </tr>
      `).join('');

      el.querySelectorAll('.budget-progress-fill[data-pct]').forEach(fill =>
        fill.style.setProperty('--fill-width', fill.dataset.pct + '%'));
      el.querySelectorAll('.btn-delete').forEach(btn =>
        btn.addEventListener('click', () => deleteBudget(btn.dataset.id)));
    }

    const totalPrevu = sum(items, 'montant_prevu');
    const totalReel  = sum(items, 'montant_reel');
    const totalEcart = totalPrevu - totalReel;
    const ecartCls   = totalEcart >= 0 ? 'solde-positif' : 'solde-negatif';
    const set = id => document.getElementById(id);
    if (set(`${prefix}-total-prevu`)) set(`${prefix}-total-prevu`).textContent = totalPrevu.toFixed(2) + ' €';
    if (set(`${prefix}-total-reel`))  set(`${prefix}-total-reel`).textContent  = totalReel.toFixed(2)  + ' €';
    if (set(`${prefix}-total-ecart`)) {
      const el2 = set(`${prefix}-total-ecart`);
      el2.textContent = totalEcart.toFixed(2) + ' €';
      el2.className = 'col-num ' + ecartCls;
    }
  };

  renderRows(recettes, 'budget-recettes-tbody', 'budget-recettes');
  renderRows(depenses, 'budget-depenses-tbody', 'budget-depenses');
}

async function deleteBudget(id) {
  if (!confirm('Supprimer ce poste budgétaire ?')) return;
  const res = await fetchWithAuth(`/budgets/${id}`, { method: 'DELETE' });
  if (res !== null) loadBudget();
}

function initBudgetModal() {
  const overlay      = document.getElementById('modal-budget-overlay');
  const form         = document.getElementById('form-budget');
  const btnNew       = document.getElementById('btn-new-budget');
  const btnCancel    = document.getElementById('btn-cancel-budget');
  const btnClose     = document.getElementById('btn-budget-close');
  const exercicePage = document.getElementById('budget-exercice');

  const close = () => overlay.classList.add('hidden');

  if (btnNew) btnNew.addEventListener('click', async () => {
    if (!_categoriesCache.length) await loadCategories();
    const sel = document.getElementById('budget-categorie');
    sel.innerHTML = _categoriesCache.map(c =>
      `<option value="${c.id}">${escHtml(c.nom)} (${c.type === 'recette' ? 'Recette' : 'Dépense'})</option>`
    ).join('');
    const exerciceModal = document.getElementById('budget-exercice-modal');
    if (exerciceModal && exercicePage) exerciceModal.value = exercicePage.value;
    overlay.classList.remove('hidden');
  });

  if (btnCancel) btnCancel.addEventListener('click', close);
  if (btnClose)  btnClose.addEventListener('click', close);
  if (overlay)   overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
  if (exercicePage) exercicePage.addEventListener('change', loadBudget);

  if (form) form.addEventListener('submit', async e => {
    e.preventDefault();
    const body = {
      categorie_id:  document.getElementById('budget-categorie').value,
      exercice:      parseInt(document.getElementById('budget-exercice-modal').value),
      montant_prevu: parseFloat(document.getElementById('budget-montant').value),
    };
    const res = await fetchWithAuth('/budgets', { method: 'POST', body: JSON.stringify(body) });
    if (res) { close(); loadBudget(); }
  });
}

// ─── Cotisations stats ────────────────────────────────────────────────────────

async function loadCotisationStats() {
  const res = await fetchWithAuth('/membres/stats-cotisations?exercice=2026');
  if (!res || !res.ok) return;
  const data = await res.json();
  const banner = document.getElementById('cotisation-stats-banner');
  if (!banner) return;
  banner.classList.remove('hidden');
  document.getElementById('cot-ont-paye').textContent = data.ont_paye;
  document.getElementById('cot-total').textContent = data.total_membres_actifs;
  document.getElementById('cot-montant').textContent = data.montant_encaisse.toFixed(2) + ' €';
  const pct = data.total_membres_actifs ? Math.round(data.ont_paye / data.total_membres_actifs * 100) : 0;
  document.getElementById('cot-progress-fill').style.setProperty('--fill-width', pct + '%');
  document.getElementById('btn-voir-retardataires').onclick = () => {
    window._membresRetardataires = data.retardataires.map(r => r.id);
    loadMembres();
  };
}

// ─── Theme toggle ─────────────────────────────────────────────────────────────
function initThemeToggle() {
  const btn = document.getElementById('btn-theme-toggle');
  if (!btn) return;
  const saved = localStorage.getItem('theme') || 'dark';
  document.documentElement.setAttribute('data-theme', saved === 'light' ? 'light' : '');
  btn.textContent = saved === 'light' ? '🌙' : '☀️';
  btn.addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme');
    const next = current === 'light' ? '' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('theme', next === 'light' ? 'light' : 'dark');
    btn.textContent = next === 'light' ? '🌙' : '☀️';
  });
}

// ─── Navigation ───────────────────────────────────────────────────────────────

function initNavigation() {
  const titles = {
    accueil: "Dashboard", transactions: "Transactions",
    membres: "Membres", evenements: "Événements",
    subventions: "Subventions", corbeille: "Corbeille",
    tarifs: "Tarifs", verifications: "Vérification caisse",
    exports: "Exports", budget: "Budget prévisionnel", parametres: "Paramètres",
  };
  const sectionLoaders = {
    accueil: loadDashboardStats, transactions: loadTransactions,
    membres: loadMembres, evenements: loadEvenements,
    subventions: loadSubventions, corbeille: loadCorbeille,
    tarifs: loadTarifs, verifications: loadVerifications,
    budget: loadBudget, parametres: loadParametres,
  };

  document.querySelectorAll(".nav-item").forEach(item => {
    item.addEventListener("click", () => {
      const section = item.dataset.section;
      document.querySelectorAll(".nav-item").forEach(n => n.classList.remove("active"));
      document.querySelectorAll(".page-section").forEach(s => s.classList.remove("active"));
      item.classList.add("active");
      document.getElementById(`section-${section}`)?.classList.add("active");
      const titleEl = document.getElementById("header-title");
      if (titleEl) titleEl.textContent = titles[section] || "";
      const loader = sectionLoaders[section];
      if (loader) loader();
      startRefresh(loader);
    });
  });
}

// ─── Page initialisation ──────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", () => {
  const page = document.body.dataset.page;

  if (page === "login") {
    if (getToken()) { window.location.href = "dashboard.html"; return; }
    const form = document.getElementById("login-form");
    const btn  = document.getElementById("login-btn");
    form.addEventListener("submit", async e => {
      e.preventDefault();
      hideError("login-error");
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span>';
      try {
        await login(document.getElementById("email").value.trim(),
                    document.getElementById("password").value);
        window.location.href = "dashboard.html";
      } catch (err) {
        showError("login-error", err.message);
        btn.disabled = false;
        btn.textContent = "Se connecter";
      }
    });
  }

  if (page === "dashboard") {
    if (!getToken()) { window.location.href = "index.html"; return; }

    const user = getUser();
    if (user) {
      setStat("user-name",   user.email || "");
      setStat("user-avatar", (user.email || "?").charAt(0).toUpperCase());
    }
    document.getElementById("logout-btn")?.addEventListener("click", logout);

    // Période globale
    initPeriodeBar();

    // Modals
    initTransactionModal();
    initJustificatifsModal();
    initMembreModal();
    initCotisationModal();
    initEvenementModal();
    initSubventionModal();
    initLierSubventionModal();
    initVirementModal();
    initCompteModal();
    initCategorieModal();
    initProfilPanel();
    initInviterModal();
    initTarifModal();
    initVenteModal();
    initVerificationModal();
    initVcaUpdateModal();
    initBudgetModal();
    initExerciceModal();
    initThemeToggle();

    // Exports
    initExports();

    // Projection
    initProjectionPanel();

    // Filters
    initTxFilters();
    initMbFilters();
    initEvFilters();
    initSvFilters();
    initCbFilters();

    // Navigation
    initNavigation();

    // Sort headers — update sort state then re-apply filters
    initSortHeaders("tx-table",          (key, dir) => { _txSort = { key, dir }; applyTxFilters(); });
    initSortHeaders("membres-table",     (key, dir) => { _mbSort = { key, dir }; applyMbFilters(); });
    initSortHeaders("evenements-table",  (key, dir) => { _evSort = { key, dir }; applyEvFilters(); });
    initSortHeaders("subventions-table", (key, dir) => { _svSort = { key, dir }; applySvFilters(); });
    initSortHeaders("corbeille-table",   (key, dir) => { _cbSort = { key, dir }; applyCbFilters(); });

    // Alert banner link → navigate to verifications
    document.getElementById("alerte-banner-link")?.addEventListener("click", e => {
      e.preventDefault();
      document.querySelector('.nav-item[data-section="verifications"]')?.click();
    });

    // Initial load + auto-refresh
    loadDashboardStats();
    loadAlerteBanner();
    startRefresh(loadDashboardStats);
    initParametresTabs();
    loadComptes();
    loadCategories();

    // Pre-load evenements for tarif/vca selects
    fetchWithAuth("/evenements").then(async res => {
      if (res?.ok) _evenementsCache = await res.json();
    });
  }
});
