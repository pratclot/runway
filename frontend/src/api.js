const JSON_HEADERS = { 'Content-Type': 'application/json' };

let apiBasePromise = null;

async function getApiBase() {
  if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__?.invoke) {
    if (!apiBasePromise) {
      apiBasePromise = window.__TAURI_INTERNALS__.invoke('get_api_base');
    }
    return apiBasePromise;
  }
  return '';
}

async function request(url, options = {}) {
  const base = await getApiBase();
  const res = await fetch(`${base}${url}`, options);
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body.detail) detail = body.detail;
    } catch {
      // ignore non-JSON error
    }
    throw new Error(detail);
  }
  if (res.status === 204) return null;
  return res.json();
}

export const api = {
  // Projection
  getProjection: (horizonDays = 30) => request(`/api/projection?horizon_days=${horizonDays}`),

  // Accounts
  listAccounts: () => request('/api/accounts'),
  createAccount: (data) => request('/api/accounts', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(data) }),
  updateAccount: (id, data) => request(`/api/accounts/${id}`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(data) }),
  patchAccountBalance: (id, balance) => request(`/api/accounts/${id}/balance`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ balance }) }),
  deleteAccount: (id) => request(`/api/accounts/${id}`, { method: 'DELETE' }),

  // Credit Cards
  listCards: () => request('/api/cards'),
  createCard: (data) => request('/api/cards', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(data) }),
  updateCard: (id, data) => request(`/api/cards/${id}`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(data) }),
  patchCardBalance: (id, payload) => request(`/api/cards/${id}/balance`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(payload) }),
  markCardPaid: (id) => request(`/api/cards/${id}/mark-paid`, { method: 'POST' }),
  deleteCard: (id) => request(`/api/cards/${id}`, { method: 'DELETE' }),

  // Cashflows
  listCashflows: () => request('/api/cashflows'),
  createCashflow: (data) => request('/api/cashflows', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(data) }),
  updateCashflow: (id, data) => request(`/api/cashflows/${id}`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(data) }),
  deleteCashflow: (id) => request(`/api/cashflows/${id}`, { method: 'DELETE' }),

  // Settings & FX
  getSettings: () => request('/api/settings'),
  updateSettings: (data) => request('/api/settings', { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(data) }),
  getDoltBackend: () => request('/api/settings/dolt-backend'),
  updateDoltBackend: (data) => request('/api/settings/dolt-backend', { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(data) }),
  upsertFxRate: (currency, rate_to_base) => request('/api/settings/fx', { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ currency, rate_to_base }) }),
  deleteFxRate: (currency) => request(`/api/settings/fx/${encodeURIComponent(currency)}`, { method: 'DELETE' }),

  // Branches (Dolt Git What-If)
  listBranches: () => request('/api/branches'),
  createBranch: (name, from_branch = null, checkout = true) =>
    request('/api/branches', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ name, from_branch, checkout }) }),
  checkoutBranch: (name) =>
    request('/api/branches/checkout', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ name }) }),
  deleteBranch: (name) =>
    request(`/api/branches/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  mergeBranch: (source_branch, target_branch = 'main') =>
    request('/api/branches/merge', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ source_branch, target_branch }) }),
  resetBranch: (commit_hash, branch = null) =>
    request('/api/branches/reset', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ commit_hash, branch }) }),
  compareBranches: (base = 'main', target = null, horizonDays = 30) =>
    request(`/api/branches/compare?base=${encodeURIComponent(base)}${target ? `&target=${encodeURIComponent(target)}` : ''}&horizon_days=${horizonDays}`),

  // Backup / Restore
  downloadBackupUrl: '/api/backup/download',
  downloadBackup: async () => {
    const base = await getApiBase();
    const res = await fetch(`${base}/api/backup/download`);
    if (!res.ok) throw new Error(`Backup download failed (${res.status})`);
    const blob = await res.blob();
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const filename = match ? match[1] : `expenses-backup-${new Date().toISOString().slice(0, 10)}.db`;
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
  },
  restoreBackup: async (file) => {
    const form = new FormData();
    form.append('file', file);
    return request('/api/backup/restore', { method: 'POST', body: form });
  },
};

export function fmtMoney(amount, currency = 'EUR') {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount ?? 0);
  } catch {
    return `${(amount ?? 0).toFixed(2)} ${currency}`;
  }
}
