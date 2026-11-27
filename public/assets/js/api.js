'use strict';

const QUEUE_KEY = 'mm_offline_queue_v1';
const CACHE_KEY = 'mm_snapshot_cache_v1';

function readQueue() {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
  } catch (_) {
    return [];
  }
}

function writeQueue(queue) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch (_) {}
}

export function getPendingSyncCount() {
  return readQueue().length;
}

export function saveSnapshotCache(snapshot) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), ...snapshot }));
  } catch (_) {}
}

export function loadSnapshotCache() {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
  } catch (_) {
    return null;
  }
}

async function rawFetch(url, options = {}) {
  const res = await fetch(url, options);
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    const msg = data && data.error ? data.error : `Request failed (${res.status})`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return data;
}

/**
 * Send a mutation request. If offline or network unreachable, queue it in localStorage
 * for automatic replay when connection is restored.
 */
async function mutate(url, options = {}) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const queue = readQueue();
    queue.push({ url, options, queuedAt: Date.now() });
    writeQueue(queue);
    return { _queued: true };
  }

  try {
    return await rawFetch(url, options);
  } catch (err) {
    // Network failure (not HTTP 4xx/5xx validation error)
    if (!err.status) {
      const queue = readQueue();
      queue.push({ url, options, queuedAt: Date.now() });
      writeQueue(queue);
      return { _queued: true };
    }
    throw err;
  }
}

/**
 * Flush all queued offline mutations in FIFO order.
 * Returns { flushed, remaining }.
 */
export async function flushOfflineQueue() {
  const queue = readQueue();
  if (queue.length === 0) return { flushed: 0, remaining: 0 };

  let flushed = 0;
  const remaining = [];

  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    try {
      await rawFetch(item.url, item.options);
      flushed++;
    } catch (err) {
      if (!err.status) {
        // Still offline — keep this and subsequent items in order
        remaining.push(...queue.slice(i));
        break;
      }
      // Validation error on replay: drop invalid item so it doesn't block queue
    }
  }

  writeQueue(remaining);
  return { flushed, remaining: remaining.length };
}

export const api = {
  getSummary: () => rawFetch('/api/summary'),
  getTransactions: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') qs.set(k, v);
    });
    return rawFetch(`/api/transactions?${qs.toString()}`);
  },
  createTransaction: (payload) =>
    mutate('/api/transactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
  updateTransaction: (id, payload) =>
    mutate(`/api/transactions/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
  deleteTransaction: (id) =>
    mutate(`/api/transactions/${id}`, { method: 'DELETE' }),

  getWallets: () => rawFetch('/api/wallets'),
  createWallet: (payload) =>
    mutate('/api/wallets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),

  getCategories: () => rawFetch('/api/categories'),

  getBudgets: () => rawFetch('/api/budgets'),
  saveBudget: (payload) =>
    mutate('/api/budgets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),

  getGoals: () => rawFetch('/api/goals'),
  createGoal: (payload) =>
    mutate('/api/goals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
  addGoalFunds: (id, amount) =>
    mutate(`/api/goals/${id}/add-funds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount })
    }),

  getDebts: () => rawFetch('/api/debts'),
  createDebt: (payload) =>
    mutate('/api/debts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
  payDebt: (id, amount) =>
    mutate(`/api/debts/${id}/pay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount })
    }),

  getRecurring: () => rawFetch('/api/recurring'),
  createRecurring: (payload) =>
    mutate('/api/recurring', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
  executeRecurring: (id) =>
    mutate(`/api/recurring/${id}/execute`, { method: 'POST' }),

  getTemplates: () => rawFetch('/api/templates'),
  createTemplate: (payload) =>
    mutate('/api/templates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),

  importCsv: (csvText) =>
    rawFetch('/api/import/csv', {
      method: 'POST',
      headers: { 'Content-Type': 'text/csv' },
      body: csvText
    }),

  // Devices, Pairing, Sync, Conflicts & Backups
  getCurrentDevice: () => rawFetch('/api/devices/self'),
  renameCurrentDevice: (device_name) =>
    rawFetch('/api/devices/self', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_name })
    }),
  listDevices: () => rawFetch('/api/devices'),
  renameDevice: (id, device_name) =>
    rawFetch(`/api/devices/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_name })
    }),
  deleteDevice: (id) => rawFetch(`/api/devices/${id}`, { method: 'DELETE' }),
  createPairing: (payload = {}) =>
    rawFetch('/api/pairing/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
  approvePairing: (sessionId) =>
    rawFetch(`/api/pairing/${sessionId}/approve`, { method: 'POST' }),
  rejectPairing: (sessionId) =>
    rawFetch(`/api/pairing/${sessionId}/reject`, { method: 'POST' }),
  revokeDevice: (id) => rawFetch(`/api/devices/${id}/revoke`, { method: 'POST' }),
  pauseDevice: (id) => rawFetch(`/api/devices/${id}/pause`, { method: 'POST' }),
  resumeDevice: (id) => rawFetch(`/api/devices/${id}/resume`, { method: 'POST' }),
  syncPeer: (id) => rawFetch(`/api/sync/peer/${id}`, { method: 'POST' }),
  listConflicts: () => rawFetch('/api/conflicts?status=Open'),
  resolveConflict: (id, payload) =>
    rawFetch(`/api/conflicts/${id}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
  listBackups: () => rawFetch('/api/backups'),
  createBackup: (passphrase) =>
    rawFetch('/api/backups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passphrase })
    }),
  previewBackup: (encrypted_data, passphrase) =>
    rawFetch('/api/backups/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ encrypted_data, passphrase })
    }),
  getDiagnostics: () => rawFetch('/api/devices/diagnostics'),
  joinRemotePairing: (qr_payload, my_host, my_port) =>
    rawFetch('/api/pairing/join-remote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ qr_payload, my_host, my_port })
    }),
  listSyncSessions: () => rawFetch('/api/sync/sessions'),
  listTags: () => rawFetch('/api/tags'),
  createTag: (name, color) =>
    rawFetch('/api/tags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, color })
    }),
  getSettings: () => rawFetch('/api/settings'),
  updateSettings: (settings) =>
    rawFetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings)
    })
};
