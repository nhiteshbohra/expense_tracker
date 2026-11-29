'use strict';

import { localStore } from './localStore.js';

const QUEUE_KEY = 'mm_offline_queue_v1';
const CACHE_KEY = 'mm_snapshot_cache_v1';
let _remoteDownUntil = 0;

export function resetRemoteCircuitBreaker() {
  _remoteDownUntil = 0;
}

function isCapacitorStandalone() {
  return typeof window !== 'undefined' && Boolean(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
}

function getApiBase() {
  try {
    const custom = localStorage.getItem('mm_server_url');
    if (custom) return custom.replace(/\/+$/, '');
  } catch (_) {}
  return '';
}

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
  const base = url.startsWith('/') ? getApiBase() : '';
  const timeoutMs = options.timeoutMs || (isCapacitorStandalone() && base ? 2000 : 8000);
  const ctrl = !options.signal && typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetch(`${base}${url}`, ctrl ? { ...options, signal: ctrl.signal } : options);
    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await res.json() : await res.text();
    if (!res.ok) {
      const msg = data && data.error ? data.error : `Request failed (${res.status})`;
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    return data;
  } finally {
    if (timer) clearTimeout(timer);
  }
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
      // Retain rejected item in failed queue for inspection/recovery rather than silent data loss
      try {
        const failed = JSON.parse(localStorage.getItem('mm_failed_queue') || '[]');
        failed.push({ ...item, error: err.message || `HTTP ${err.status}`, failedAt: Date.now() });
        localStorage.setItem('mm_failed_queue', JSON.stringify(failed));
      } catch {}
    }
  }

  writeQueue(remaining);
  return { flushed, remaining: remaining.length };
}

async function withNativeFallback(fnName, remoteFn, ...args) {
  if (isCapacitorStandalone() && (!getApiBase() || Date.now() < _remoteDownUntil)) {
    return localStore[fnName](...args);
  }
  try {
    const res = await remoteFn(...args);
    _remoteDownUntil = 0;
    return res;
  } catch (err) {
    if (isCapacitorStandalone() && !err.status && typeof localStore[fnName] === 'function') {
      _remoteDownUntil = Date.now() + 15000;
      return localStore[fnName](...args);
    }
    throw err;
  }
}

export const api = {
  getSummary: (params = {}) =>
    withNativeFallback('getSummary', (p) => {
      const qs = new URLSearchParams();
      Object.entries(p || {}).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') qs.set(k, v);
      });
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return rawFetch(`/api/summary${suffix}`);
    }, params),
  getTransactions: (params = {}) =>
    withNativeFallback('getTransactions', (p) => {
      const qs = new URLSearchParams();
      Object.entries(p).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') qs.set(k, v);
      });
      return rawFetch(`/api/transactions?${qs.toString()}`);
    }, params),
  createTransaction: (payload) =>
    withNativeFallback('createTransaction', (p) =>
      mutate('/api/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p)
      }), payload),
  createSplitExpense: (payload) =>
    withNativeFallback('createSplitExpense', (p) =>
      mutate('/api/transactions/split', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p)
      }), payload),
  bulkTransactions: (payload) =>
    withNativeFallback('bulkTransactions', (p) =>
      mutate('/api/transactions/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p)
      }), payload),
  updateTransaction: (id, payload) =>
    withNativeFallback('updateTransaction', (i, p) =>
      mutate(`/api/transactions/${i}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p)
      }), id, payload),
  deleteTransaction: (id) =>
    withNativeFallback('deleteTransaction', (i) =>
      mutate(`/api/transactions/${i}`, { method: 'DELETE' }), id),

  getWallets: () => withNativeFallback('getWallets', () => rawFetch('/api/wallets')),
  createWallet: (payload) =>
    withNativeFallback('createWallet', (p) =>
      mutate('/api/wallets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p)
      }), payload),
  updateWallet: (id, payload) =>
    withNativeFallback('updateWallet', (i, p) =>
      mutate(`/api/wallets/${i}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p)
      }), id, payload),
  adjustWalletBalance: (id, target_balance) =>
    withNativeFallback('adjustWalletBalance', (i, tb) =>
      mutate(`/api/wallets/${i}/adjust`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target_balance: tb })
      }), id, target_balance),

  deleteWallet: (id) => withNativeFallback('deleteWallet', (i) => mutate(`/api/wallets/${i}`, { method: 'DELETE' }), id),
  getCategories: () => withNativeFallback('getCategories', () => rawFetch('/api/categories')),
  createCategory: (payload) =>
    withNativeFallback('createCategory', (p) =>
      mutate('/api/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p)
      }), payload),
  updateCategory: (id, payload) =>
    withNativeFallback('updateCategory', (i, p) =>
      mutate(`/api/categories/${i}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p)
      }), id, payload),
  deleteCategory: (id) =>
    withNativeFallback('deleteCategory', (i) => mutate(`/api/categories/${i}`, { method: 'DELETE' }), id),

  getBudgets: () => withNativeFallback('getBudgets', () => rawFetch('/api/budgets')),
  saveBudget: (payload) =>
    withNativeFallback('saveBudget', (p) =>
      mutate('/api/budgets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p)
      }), payload),
  deleteBudget: (id) => withNativeFallback('deleteBudget', (i) => mutate(`/api/budgets/${i}`, { method: 'DELETE' }), id),

  getGoals: () => withNativeFallback('getGoals', () => rawFetch('/api/goals')),
  createGoal: (payload) =>
    withNativeFallback('createGoal', (p) =>
      mutate('/api/goals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p)
      }), payload),
  addGoalFunds: (id, amount) =>
    withNativeFallback('addGoalFunds', (i, a) =>
      mutate(`/api/goals/${i}/add-funds`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: a })
      }), id, amount),
  deleteGoal: (id) => withNativeFallback('deleteGoal', (i) => mutate(`/api/goals/${i}`, { method: 'DELETE' }), id),

  getDebts: () => withNativeFallback('getDebts', () => rawFetch('/api/debts')),
  createDebt: (payload) =>
    withNativeFallback('createDebt', (p) =>
      mutate('/api/debts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p)
      }), payload),
  payDebt: (id, amount) =>
    withNativeFallback('payDebt', (i, a) =>
      mutate(`/api/debts/${i}/pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: a })
      }), id, amount),
  deleteDebt: (id) => withNativeFallback('deleteDebt', (i) => mutate(`/api/debts/${i}`, { method: 'DELETE' }), id),

  getRecurring: () => withNativeFallback('getRecurring', () => rawFetch('/api/recurring')),
  getUpcomingRecurring: (days = 3) =>
    withNativeFallback('getUpcomingRecurring', (d) => rawFetch(`/api/recurring/upcoming?days=${encodeURIComponent(d)}`), days),
  processDueRecurring: () =>
    withNativeFallback('processDueRecurring', () => rawFetch('/api/recurring/process-due', { method: 'POST' })),
  createRecurring: (payload) =>
    withNativeFallback('createRecurring', (p) =>
      mutate('/api/recurring', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p)
      }), payload),
  executeRecurring: (id) =>
    withNativeFallback('executeRecurring', (i) =>
      mutate(`/api/recurring/${i}/execute`, { method: 'POST' }), id),
  toggleRecurring: (id, active, auto_post) =>
    withNativeFallback('toggleRecurring', (i, a, ap) =>
      mutate(`/api/recurring/${i}/toggle`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ap !== undefined ? { active: a, auto_post: ap } : { active: a })
      }), id, active, auto_post),
  deleteRecurring: (id) => withNativeFallback('deleteRecurring', (i) => mutate(`/api/recurring/${i}`, { method: 'DELETE' }), id),

  getTemplates: () => withNativeFallback('getTemplates', () => rawFetch('/api/templates')),
  createTemplate: (payload) =>
    withNativeFallback('createTemplate', (p) =>
      mutate('/api/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p)
      }), payload),
  updateTemplate: (id, payload) =>
    withNativeFallback('updateTemplate', (i, p) =>
      mutate(`/api/templates/${i}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p)
      }), id, payload),
  deleteTemplate: (id) => withNativeFallback('deleteTemplate', (i) => mutate(`/api/templates/${i}`, { method: 'DELETE' }), id),

  importCsv: (csvText) =>
    rawFetch('/api/import/csv', {
      method: 'POST',
      headers: { 'Content-Type': 'text/csv' },
      body: csvText
    }),

  // Devices, Pairing, Sync, Conflicts & Backups
  // On Capacitor APK (client), device identity, pairing & syncPeer always execute on localStore
  // so the Phone never impersonates the Laptop or loops syncs to the Laptop itself.
  getCurrentDevice: () =>
    isCapacitorStandalone() ? Promise.resolve(localStore.getCurrentDevice()) : rawFetch('/api/devices/self'),
  renameCurrentDevice: (device_name) =>
    isCapacitorStandalone()
      ? Promise.resolve(localStore.renameCurrentDevice(device_name))
      : rawFetch('/api/devices/self', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ device_name })
        }),
  listDevices: () =>
    isCapacitorStandalone() ? Promise.resolve(localStore.listDevices()) : rawFetch('/api/devices'),
  renameDevice: (id, device_name) =>
    isCapacitorStandalone()
      ? Promise.resolve(localStore.renameDevice(id, device_name))
      : rawFetch(`/api/devices/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ device_name })
        }),
  deleteDevice: (id) =>
    isCapacitorStandalone() ? localStore.deleteDevice(id) : rawFetch(`/api/devices/${id}`, { method: 'DELETE' }),
  createPairing: (payload = {}) =>
    isCapacitorStandalone()
      ? Promise.resolve(localStore.createPairing(payload))
      : rawFetch('/api/pairing/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }),
  approvePairing: (sessionId) =>
    isCapacitorStandalone()
      ? Promise.resolve(localStore.approvePairing(sessionId))
      : rawFetch(`/api/pairing/${sessionId}/approve`, { method: 'POST' }),
  rejectPairing: (sessionId) =>
    isCapacitorStandalone()
      ? Promise.resolve(localStore.rejectPairing(sessionId))
      : rawFetch(`/api/pairing/${sessionId}/reject`, { method: 'POST' }),
  revokeDevice: (id) =>
    isCapacitorStandalone() ? localStore.revokeDevice(id) : rawFetch(`/api/devices/${id}/revoke`, { method: 'POST' }),
  pauseDevice: (id) =>
    isCapacitorStandalone() ? Promise.resolve(localStore.pauseDevice(id)) : rawFetch(`/api/devices/${id}/pause`, { method: 'POST' }),
  resumeDevice: (id) =>
    isCapacitorStandalone() ? Promise.resolve(localStore.resumeDevice(id)) : rawFetch(`/api/devices/${id}/resume`, { method: 'POST' }),
  syncPeer: (id) =>
    isCapacitorStandalone() ? localStore.syncPeer(id) : rawFetch(`/api/sync/peer/${id}`, { method: 'POST' }),
  listConflicts: () => withNativeFallback('listConflicts', () => rawFetch('/api/conflicts?status=Open')),
  resolveConflict: (id, payload) =>
    withNativeFallback('resolveConflict', (i, p) =>
      rawFetch(`/api/conflicts/${i}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p)
      }), id, payload),
  listBackups: () => withNativeFallback('listBackups', () => rawFetch('/api/backups')),
  createBackup: (passphrase) =>
    withNativeFallback('createBackup', (p) =>
      rawFetch('/api/backups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passphrase: p })
      }), passphrase),
  previewBackup: (encrypted_data, passphrase) =>
    withNativeFallback('previewBackup', (e, p) =>
      rawFetch('/api/backups/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ encrypted_data: e, passphrase: p })
      }), encrypted_data, passphrase),
  restoreBackup: (encrypted_data, passphrase) =>
    withNativeFallback('restoreBackup', (e, p) =>
      rawFetch('/api/backups/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ encrypted_data: e, passphrase: p })
      }), encrypted_data, passphrase),
  getDiagnostics: () =>
    isCapacitorStandalone() ? Promise.resolve(localStore.getDiagnostics()) : rawFetch('/api/devices/diagnostics'),
  discoverNearby: (onProgress) =>
    isCapacitorStandalone()
      ? localStore.discoverNearby(onProgress)
      : rawFetch('/api/devices/nearby', { timeoutMs: 12000 }).then((res) => {
          const peers = Array.isArray(res) ? res : (res.peers || []);
          if (onProgress && peers.length > 0) onProgress(peers);
          return peers;
        }),
  pairWithNearbyHost: (host, port = 18473) =>
    isCapacitorStandalone()
      ? localStore.pairWithNearbyHost(host, port)
      : rawFetch('/api/pairing/pair-nearby', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ host, port }),
          timeoutMs: 12000
        }),
  initiatePairing: (peer) =>
    isCapacitorStandalone()
      ? localStore.initiatePairing(peer)
      : rawFetch('/api/pairing/initiate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(peer),
          timeoutMs: 12000
        }),
  pollOutgoingPairing: (sessionId) =>
    isCapacitorStandalone()
      ? localStore.pollOutgoingPairing(sessionId)
      : rawFetch(`/api/pairing/outgoing/${encodeURIComponent(sessionId)}/poll`, { timeoutMs: 8000 }),
  listPendingPairingRequests: () =>
    isCapacitorStandalone()
      ? Promise.resolve([])
      : rawFetch('/api/pairing/pending'),
  acceptIncomingPairing: (req) =>
    isCapacitorStandalone()
      ? localStore.acceptIncomingPairing(req)
      : rawFetch(`/api/pairing/${encodeURIComponent(req.session_id)}/approve`, { method: 'POST' }),
  declineIncomingPairing: (req) =>
    isCapacitorStandalone()
      ? localStore.declineIncomingPairing(req)
      : rawFetch(`/api/pairing/${encodeURIComponent(req.session_id)}/reject`, { method: 'POST' }),
  joinRemotePairing: (qr_payload, my_host, my_port) =>
    isCapacitorStandalone()
      ? localStore.joinRemotePairing(qr_payload)
      : rawFetch('/api/pairing/join-remote', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ qr_payload, my_host, my_port })
        }),
  listSyncSessions: () =>
    isCapacitorStandalone() ? Promise.resolve(localStore.listSyncSessions()) : rawFetch('/api/sync/sessions'),
  listTags: () => withNativeFallback('listTags', () => rawFetch('/api/tags')),
  createTag: (name, color) =>
    withNativeFallback('createTag', (n, c) =>
      rawFetch('/api/tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: n, color: c })
      }), name, color),
  deleteTag: (id) => withNativeFallback('deleteTag', (i) => rawFetch(`/api/tags/${i}`, { method: 'DELETE' }), id),
  getSettings: () => withNativeFallback('getSettings', () => rawFetch('/api/settings')),
  updateSettings: (settings) =>
    withNativeFallback('updateSettings', (s) =>
      rawFetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(s)
      }), settings),

  listYears: (mode = 'calendar') =>
    withNativeFallback('listYears', (m) => rawFetch(`/api/years?mode=${encodeURIComponent(m)}`), mode),
  getYearTransactions: (periodKey, mode = 'calendar') =>
    withNativeFallback('getYearTransactions', (pk, m) => rawFetch(`/api/years/${encodeURIComponent(pk)}/transactions?mode=${encodeURIComponent(m)}`), periodKey, mode),
  backupYear: (periodKey, payload = {}) =>
    withNativeFallback('backupYear', (pk, p) =>
      rawFetch(`/api/years/${encodeURIComponent(pk)}/backup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p)
      }), periodKey, payload),
  closeYear: (periodKey, payload = {}) =>
    withNativeFallback('closeYear', (pk, p) =>
      rawFetch(`/api/years/${encodeURIComponent(pk)}/close`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p)
      }), periodKey, payload),
  restoreYear: (periodKey) =>
    withNativeFallback('restoreYear', (pk) =>
      rawFetch(`/api/years/${encodeURIComponent(pk)}/restore`, { method: 'POST' }), periodKey)
};
