'use strict';

import { state, escapeHtml, formatINR, formatDate, showToast, renderIconBadge, renderIconGrid, CURRENCY_META, getCurrencySymbol } from './state.js';
import { api, flushOfflineQueue, getPendingSyncCount, saveSnapshotCache, loadSnapshotCache, resetRemoteCircuitBreaker } from './api.js';
import { handleCalcPress } from './calculator.js';
import { renderCharts } from './charts.js';
import {
  openModal,
  closeModal,
  setTxnType,
  openTxnModal,
  openTxnDetailModal,
  openTemplateModal,
  openGoalFundsModal,
  openDebtPayModal,
  bindModalHandlers,
  getOrderedCategories,
  syncTxnCategoryUI,
  syncTxnWalletUI
} from './modals.js';

const VIEW_TITLES = {
  dashboard: 'Statistic',
  transactions: 'Transactions',
  calendar: 'Calendar',
  wallets: 'Wallet',
  'budgets-goals': 'Budgets & Goals',
  'debts-recurring': 'Debts & Recurring',
  devices: 'Settings'
};

const SVG_ICONS = {
  Expense: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/></svg>',
  Income: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>',
  Transfer: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>',
  Recurring: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>',
  Edit: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>',
  Trash: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>'
};

function updateSyncBadge() {
  const pill = document.getElementById('btn-sync-pill');
  const label = document.getElementById('sync-status');
  if (!pill || !label) return;

  const pending = getPendingSyncCount();
  state.pendingSyncCount = pending;

  if (!navigator.onLine) {
    pill.className = 'sync-pill offline';
    label.textContent = pending > 0 ? `Offline (${pending} pending)` : 'Offline';
  } else if (state.isSyncing) {
    pill.className = 'sync-pill online';
    label.textContent = 'Synchronizing...';
  } else if (state.openConflictsCount > 0) {
    pill.className = 'sync-pill offline';
    label.textContent = `Conflict (${state.openConflictsCount})`;
  } else if (pending > 0) {
    pill.className = 'sync-pill offline';
    label.textContent = `${pending} waiting`;
  } else {
    pill.className = 'sync-pill online';
    label.textContent = 'Up to date';
  }
}

function switchView(viewName) {
  state.currentView = viewName;
  document.querySelectorAll('.view-panel').forEach((p) => {
    p.style.display = 'none';
  });
  const target = document.getElementById(`view-${viewName}`);
  if (target) target.style.display = 'block';

  document.querySelectorAll('.nav-tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.view === viewName);
  });
  document.querySelectorAll('.nav-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === viewName);
  });

  const titleEl = document.getElementById('topbar-view-title');
  if (titleEl) titleEl.textContent = VIEW_TITLES[viewName] || 'Overview';
  const mobTitleEl = document.getElementById('mobile-topbar-title');
  if (mobTitleEl) mobTitleEl.textContent = VIEW_TITLES[viewName] || 'Money Manager';

  if (viewName === 'dashboard') renderCharts();
  if (viewName === 'calendar') renderCalendar();
  if (viewName === 'devices') loadDevicesAndSyncView();
}

function openOptionPicker({ title, options, selected, onSelect }) {
  const titleEl = document.getElementById('option-picker-title');
  const listEl = document.getElementById('option-picker-list');
  if (!listEl) return;
  if (titleEl) titleEl.textContent = title;
  listEl.innerHTML = options.map((opt) => `
    <button type="button" class="settings-row cat-pick-row${opt.value === selected ? ' active' : ''}" data-opt-val="${escapeHtml(opt.value)}">
      <span class="settings-row-title">${escapeHtml(opt.label)}</span>
      ${opt.value === selected ? '<span class="cat-pick-check">✓</span>' : '<span class="settings-chevron">›</span>'}
    </button>
  `).join('');
  listEl.querySelectorAll('[data-opt-val]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      closeModal('modal-option-picker');
      await onSelect(btn.dataset.optVal);
    });
  });
  openModal('modal-option-picker');
}

async function loadDevicesAndSyncView() {
  try {
    const [self, devices, conflicts, backups, diag, sessions] = await Promise.all([
      api.getCurrentDevice(),
      api.listDevices(),
      api.listConflicts(),
      api.listBackups(),
      api.getDiagnostics().catch(() => null),
      api.listSyncSessions().catch(() => [])
    ]);

    const urlInput = document.getElementById('apk-server-url-input');
    if (urlInput) {
      urlInput.value = localStorage.getItem('mm_server_url') || '';
    }

    const sessList = document.getElementById('sync-sessions-list');
    if (sessList) {
      sessList.innerHTML = !sessions || sessions.length === 0
        ? '<span style="color:var(--text-dim); font-size:13px;">No sync sessions recorded yet.</span>'
        : sessions.slice(0, 15).map((s) => `
          <div class="txn-item">
            <div class="txn-info">
              <div class="txn-memo">${escapeHtml(s.status)} · Pulled ${s.pulled_count} / Pushed ${s.pushed_count}</div>
              <div class="txn-meta">${formatDate(s.started_at)}${s.error_message ? ` · ${escapeHtml(s.error_message)}` : ''}</div>
            </div>
            <span class="txn-badge">${s.conflicts_count} conflicts</span>
          </div>
        `).join('');
    }

    const selfCard = document.getElementById('current-device-card');
    if (selfCard) {
      selfCard.className = 'settings-list';
      selfCard.style.marginBottom = '0';
      selfCard.innerHTML = `
        <div class="settings-row" style="cursor:default;">
          <div style="display:flex; align-items:center; gap:10px;">
            ${renderIconBadge(self.platform === 'Android' ? 'smartphone' : 'landmark', '#3b92ff', 30)}
            <div class="settings-row-text">
              <span class="settings-row-title">${escapeHtml(self.device_name)}</span>
              <span class="settings-row-sub">${escapeHtml(self.platform)} · This device</span>
            </div>
          </div>
          <button class="btn btn-secondary btn-sm" id="btn-rename-self">Rename</button>
        </div>
      `;
      document.getElementById('btn-rename-self').addEventListener('click', () => {
        state.renameTarget = { kind: 'self' };
        document.getElementById('rename-device-input').value = self.device_name || '';
        openModal('modal-rename-device');
      });
    }

    const devList = document.getElementById('paired-devices-list');
    if (devList) {
      devList.className = 'settings-list';
      devList.style.marginBottom = '0';
      devList.innerHTML = devices.length === 0
        ? '<div class="settings-row" style="cursor:default;"><span class="settings-row-sub">No paired devices yet. Tap Find Nearby or Scan QR.</span></div>'
        : devices.map((d) => `
          <div class="device-accordion-item">
            <button type="button" class="settings-row btn-dev-toggle" data-id="${escapeHtml(d.device_id)}">
              <div style="display:flex; align-items:center; gap:10px; min-width:0; flex:1;">
                ${renderIconBadge(d.platform === 'Android' ? 'smartphone' : 'landmark', d.status === 'Paired' ? '#10b981' : '#64748b', 30)}
                <div class="settings-row-text" style="min-width:0;">
                  <span class="settings-row-title">${escapeHtml(d.device_name)}</span>
                  <span class="settings-row-sub">Paired via ${escapeHtml(d.platform)} · ${escapeHtml(d.status)}</span>
                </div>
              </div>
              <span class="settings-chevron">›</span>
            </button>
            <div class="device-actions-drawer" data-drawer="${escapeHtml(d.device_id)}">
              ${d.status === 'Paired' ? `<button type="button" class="btn btn-primary btn-sm btn-dev-sync" data-id="${escapeHtml(d.device_id)}">Sync Now</button>` : ''}
              <button type="button" class="btn btn-secondary btn-sm btn-dev-rename" data-id="${escapeHtml(d.device_id)}" data-name="${escapeHtml(d.device_name)}">Rename</button>
              ${d.status === 'Paired' ? `<button type="button" class="btn btn-secondary btn-sm btn-dev-pause" data-id="${escapeHtml(d.device_id)}">Pause Sync</button>` : ''}
              ${d.status === 'Paused' ? `<button type="button" class="btn btn-secondary btn-sm btn-dev-resume" data-id="${escapeHtml(d.device_id)}">Resume Sync</button>` : ''}
              ${d.status !== 'Revoked' ? `<button type="button" class="btn btn-secondary btn-sm btn-dev-revoke" data-id="${escapeHtml(d.device_id)}" style="color:var(--expense);">Disconnect / Revoke</button>` : ''}
              <button type="button" class="btn btn-secondary btn-sm btn-dev-delete" data-id="${escapeHtml(d.device_id)}" style="color:var(--expense);">Remove</button>
            </div>
          </div>
        `).join('');

      devList.querySelectorAll('.btn-dev-toggle').forEach((btn) => {
        btn.addEventListener('click', () => {
          const drawer = devList.querySelector(`.device-actions-drawer[data-drawer="${CSS.escape(btn.dataset.id)}"]`);
          if (drawer) drawer.classList.toggle('open');
        });
      });
      devList.querySelectorAll('.btn-dev-sync').forEach((b) => b.addEventListener('click', async () => {
        try {
          resetRemoteCircuitBreaker();
          await api.syncPeer(b.dataset.id);
          loadAllData();
          loadDevicesAndSyncView();
        } catch (err) { showToast('!', err.message); }
      }));
      devList.querySelectorAll('.btn-dev-rename').forEach((b) => b.addEventListener('click', () => {
        state.renameTarget = { kind: 'peer', id: b.dataset.id };
        document.getElementById('rename-device-input').value = b.dataset.name || '';
        openModal('modal-rename-device');
      }));
      devList.querySelectorAll('.btn-dev-pause').forEach((b) => b.addEventListener('click', async () => {
        await api.pauseDevice(b.dataset.id);
        loadDevicesAndSyncView();
      }));
      devList.querySelectorAll('.btn-dev-resume').forEach((b) => b.addEventListener('click', async () => {
        await api.resumeDevice(b.dataset.id);
        loadDevicesAndSyncView();
      }));
      devList.querySelectorAll('.btn-dev-revoke').forEach((b) => b.addEventListener('click', async () => {
        await api.revokeDevice(b.dataset.id);
        loadDevicesAndSyncView();
      }));
      devList.querySelectorAll('.btn-dev-delete').forEach((b) => b.addEventListener('click', async () => {
        await api.deleteDevice(b.dataset.id);
        loadDevicesAndSyncView();
      }));
    }

    const confPanel = document.getElementById('conflicts-panel');
    if (confPanel) confPanel.style.display = conflicts.length > 0 ? 'block' : 'none';
    const confList = document.getElementById('conflicts-list');
    if (confList) {
      confList.innerHTML = conflicts.length === 0
        ? '<span style="color:var(--text-dim); font-size:13px;">No open sync conflicts.</span>'
        : conflicts.map((c) => `
          <div class="txn-item">
            <div class="txn-info">
              <div class="txn-memo">${escapeHtml(c.conflict_type)} on ${escapeHtml(c.field_name)}</div>
              <div class="txn-meta">Local: ${escapeHtml(c.local_value)} | Remote: ${escapeHtml(c.remote_value)}</div>
            </div>
            <div style="display:flex; gap:6px;">
              <button class="btn btn-secondary btn-sm btn-conf-res" data-id="${escapeHtml(c.conflict_id)}" data-choice="local">Keep Local</button>
              <button class="btn btn-primary btn-sm btn-conf-res" data-id="${escapeHtml(c.conflict_id)}" data-choice="remote">Keep Remote</button>
            </div>
          </div>
        `).join('');

      confList.querySelectorAll('.btn-conf-res').forEach((b) => b.addEventListener('click', async () => {
        await api.resolveConflict(b.dataset.id, { choice: b.dataset.choice });
        loadAllData();
        loadDevicesAndSyncView();
      }));
    }

    const bkpList = document.getElementById('backups-list');
    if (bkpList) {
      bkpList.innerHTML = backups.length === 0
        ? '<span style="color:var(--text-dim); font-size:13px;">No backups created yet.</span>'
        : backups.map((bk) => `
          <div class="txn-item">
            <div class="txn-info">
              <div class="txn-memo">${escapeHtml(bk.file_path.split('/').pop())}</div>
              <div class="txn-meta">${bk.record_count} records · ${formatDate(bk.created_at)}</div>
            </div>
            <span class="txn-badge">AES-256-GCM</span>
          </div>
        `).join('');
    }
  } catch (err) {
    showToast('!', err.message);
  }
}

function renderSummary() {
  if (!state.summary) return;
  document.getElementById('stat-net').textContent = formatINR(state.summary.netBalance);
  document.getElementById('stat-income').textContent = '+' + formatINR(state.summary.totalIncome);
  document.getElementById('stat-expense').textContent = '-' + formatINR(state.summary.totalExpense);

  const strip = document.getElementById('insight-strip');
  if (strip) {
    const inc = Number(state.summary.totalIncome || 0);
    const exp = Number(state.summary.totalExpense || 0);
    const savingsRate = inc > 0 ? Math.round(((inc - exp) / inc) * 100) : 0;
    const topCat = (state.summary.byCategory || [])[0];
    strip.innerHTML = `
      <span>Savings Rate: <strong class="tabular">${savingsRate}%</strong></span>
      ${topCat ? `<span>Top Category: <strong>${escapeHtml(topCat.category)}</strong> (${formatINR(topCat.total)})</span>` : ''}
    `;
  }
}

function renderWallets() {
  const mask = (v) => (state.hideBalances ? '₹ ••••••' : formatINR(v));
  const activeWallets = state.wallets.filter((w) => !w.archived);
  const totalWalletBal = activeWallets.filter((w) => !w.exclude_from_total).reduce((sum, w) => sum + Number(w.current_balance || 0), 0);
  const heroEl = document.getElementById('wallet-hero-balance');
  if (heroEl) heroEl.textContent = mask(totalWalletBal);

  const html = activeWallets
    .map((w) => `
      <div class="wallet-card" data-wallet-id="${w.id}" style="cursor:pointer;">
        <div class="wallet-top">
          <span class="wallet-name">${escapeHtml(w.name)}</span>
          ${renderIconBadge(w.icon || 'wallet', w.color || '#059669', 26)}
        </div>
        <div class="wallet-balance">${mask(w.current_balance)}</div>
        <div class="wallet-meta">
          <span>+${mask(w.total_income)}</span>
          <span>-${mask(w.total_expense)}</span>
        </div>
      </div>
    `)
    .join('');

  const dashWalletsEl = document.getElementById('dashboard-wallets');
  const fullWalletsEl = document.getElementById('full-wallets-grid');
  dashWalletsEl.innerHTML = html;
  fullWalletsEl.innerHTML = html;
  [dashWalletsEl, fullWalletsEl].forEach((container) => {
    container?.querySelectorAll('.wallet-card[data-wallet-id]').forEach((card) => {
      card.addEventListener('click', () => openWalletDetailModal(Number(card.dataset.walletId)));
    });
  });

  const archived = state.wallets.filter((w) => w.archived);
  const archSec = document.getElementById('archived-wallets-section');
  const archList = document.getElementById('archived-wallets-list');
  if (archSec && archList) {
    archSec.style.display = archived.length ? 'block' : 'none';
    archList.innerHTML = archived.map((w) => `
      <div class="settings-row" style="cursor:default;">
        <div style="display:flex; align-items:center; gap:10px;">
          ${renderIconBadge(w.icon || 'wallet', w.color || '#64748b', 26)}
          <div class="settings-row-text">
            <span class="settings-row-title">${escapeHtml(w.name)}</span>
            <span class="settings-row-sub">${mask(w.current_balance)}</span>
          </div>
        </div>
        <button type="button" class="btn btn-secondary btn-sm btn-unarchive-wallet" data-id="${w.id}">Restore</button>
      </div>
    `).join('');
    archList.querySelectorAll('.btn-unarchive-wallet').forEach((b) => b.addEventListener('click', async () => {
      try {
        await api.updateWallet(Number(b.dataset.id), { archived: 0 });
        await loadAllData();
      } catch (err) { showToast('!', err.message); }
    }));
  }
}

function openWalletDetailModal(walletId) {
  const w = state.wallets.find((item) => item.id === Number(walletId));
  if (!w) return;
  state.activeWalletId = w.id;
  document.getElementById('wd-title').textContent = w.name;
  document.getElementById('wd-balance').textContent = formatINR(w.current_balance);
  document.getElementById('wd-income').textContent = `+${formatINR(w.total_income)}`;
  document.getElementById('wd-expense').textContent = `-${formatINR(w.total_expense)}`;

  const archBtn = document.getElementById('btn-wd-archive');
  if (archBtn) {
    archBtn.textContent = w.archived ? 'Restore' : 'Archive';
    archBtn.onclick = async () => {
      try {
        await api.updateWallet(w.id, { archived: w.archived ? 0 : 1 });
        closeModal('modal-wallet-detail');
        await loadAllData();
      } catch (err) { showToast('!', err.message); }
    };
  }

  document.getElementById('btn-wd-adjust').onclick = () => {
    document.getElementById('adj-current-label').textContent = formatINR(w.current_balance);
    document.getElementById('adj-target-balance').value = String(w.current_balance);
    openModal('modal-adjust-balance');
  };

  const wTxns = state.transactions.filter((t) => t.wallet === w.name || t.transfer_wallet === w.name);
  const listEl = document.getElementById('wd-txn-list');
  listEl.innerHTML = renderTransactionList(wTxns, true);
  bindTxnRowActions(listEl);
  openModal('modal-wallet-detail');
}

function renderQuickChips() {
  const container = document.getElementById('txn-quick-chips-container');
  if (!container) return;

  container.innerHTML = state.templates.length === 0
    ? '<span style="font-size:12.5px; color:var(--text-dim);">No quick presets yet.</span>'
    : state.templates
        .map((tpl) => `
          <button class="quick-chip" data-tpl-id="${tpl.id}">
            <span>${escapeHtml(tpl.name)}</span>
            <span class="chip-price">${getCurrencySymbol()}${Number(tpl.amount)}</span>
          </button>
        `)
        .join('');

  container.querySelectorAll('.quick-chip').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const tpl = state.templates.find((t) => t.id === Number(btn.dataset.tplId));
      if (!tpl) return;
      try {
        await api.createTransaction({
          date: new Date().toISOString(),
          type: tpl.type,
          category: tpl.category,
          amount: tpl.amount,
          wallet: tpl.wallet,
          memo: tpl.memo || tpl.name
        });
        await loadAllData();
      } catch (err) {
        showToast('!', err.message);
      }
    });
  });
}

function renderTxnRow(t) {
  const sign = t.type === 'Expense' ? '-' : t.type === 'Income' ? '+' : '';
  const icon = SVG_ICONS[t.type] || SVG_ICONS.Expense;
  const subText =
    t.type === 'Transfer'
      ? `${escapeHtml(t.wallet)} → ${escapeHtml(t.transfer_wallet || 'Target')}`
      : `${escapeHtml(t.wallet)} · ${escapeHtml(t.category)}`;

  return `
    <div class="txn-item" data-txn-id="${t.id}">
      <div class="txn-left">
        <div class="txn-icon ${escapeHtml(t.type)}">${icon}</div>
        <div class="txn-info">
          <div class="txn-memo">${escapeHtml(t.memo || t.category || 'Transaction')}</div>
          <div class="txn-meta">
            <span class="txn-badge">${subText}</span>
            <span>${formatDate(t.date)}</span>
          </div>
        </div>
      </div>
      <div class="txn-right">
        <div class="txn-amount ${escapeHtml(t.type)}">${sign}${formatINR(t.amount)}</div>
        <div class="txn-actions">
          <button class="btn-icon-sm btn-edit-txn" title="Edit" data-id="${t.id}">${SVG_ICONS.Edit}</button>
          <button class="btn-icon-sm btn-del-txn" title="Delete" data-id="${t.id}">${SVG_ICONS.Trash}</button>
        </div>
      </div>
    </div>
  `;
}

function renderTransactionList(txns, grouped = false) {
  if (!txns || txns.length === 0) {
    return '<div style="text-align:center; padding:32px 16px; color:var(--text-dim); font-size:13.5px;"><strong>No Record</strong><br/>Tap the + button to add your first record.</div>';
  }
  if (!grouped) {
    return txns.map(renderTxnRow).join('');
  }
  const groups = new Map();
  txns.forEach((t) => {
    const dayKey = String(t.date || '').slice(0, 10) || 'Unknown';
    if (!groups.has(dayKey)) groups.set(dayKey, []);
    groups.get(dayKey).push(t);
  });
  return Array.from(groups.entries())
    .map(([dayKey, items]) => {
      const dayInc = items.filter((i) => i.type === 'Income').reduce((s, i) => s + Number(i.amount || 0), 0);
      const dayExp = items.filter((i) => i.type === 'Expense').reduce((s, i) => s + Number(i.amount || 0), 0);
      const net = dayInc - dayExp;
      const label = dayKey === 'Unknown'
        ? 'Unknown Date'
        : new Date(`${dayKey}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
      return `
        <div class="txn-day-group">
          <div class="txn-day-header">
            <span>${escapeHtml(label)}</span>
            <span class="tabular" style="color:${net >= 0 ? 'var(--income)' : 'var(--expense)'};">${net >= 0 ? '+' : '-'}${formatINR(Math.abs(net))}</span>
          </div>
          ${items.map(renderTxnRow).join('')}
        </div>
      `;
    })
    .join('');
}

function bindTxnRowActions(container) {
  container.querySelectorAll('.txn-item[data-txn-id]').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('.btn-edit-txn, .btn-del-txn')) return;
      const txn = state.transactions.find((t) => t.id === Number(row.dataset.txnId));
      if (txn) openTxnDetailModal(txn, loadAllData);
    });
  });
  container.querySelectorAll('.btn-edit-txn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const txn = state.transactions.find((t) => t.id === Number(btn.dataset.id));
      if (txn) openTxnModal(txn.type, txn);
    });
  });
  container.querySelectorAll('.btn-del-txn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api.deleteTransaction(Number(btn.dataset.id));
        await loadAllData();
      } catch (err) {
        showToast('!', err.message);
      }
    });
  });
}

function renderTransactions() {
  const recentEl = document.getElementById('recent-txn-list');
  const allEl = document.getElementById('all-txn-list');
  recentEl.innerHTML = renderTransactionList(state.transactions.slice(0, 6), false);
  allEl.innerHTML = renderTransactionList(state.transactions, true);
  bindTxnRowActions(recentEl);
  bindTxnRowActions(allEl);

  const inc = state.transactions.filter((t) => t.type === 'Income').reduce((s, t) => s + Number(t.amount || 0), 0);
  const exp = state.transactions.filter((t) => t.type === 'Expense').reduce((s, t) => s + Number(t.amount || 0), 0);
  const incEl = document.getElementById('ledger-income');
  const expEl = document.getElementById('ledger-expense');
  const totEl = document.getElementById('ledger-total');
  if (incEl) incEl.textContent = formatINR(inc);
  if (expEl) expEl.textContent = formatINR(exp);
  if (totEl) totEl.textContent = formatINR(inc - exp);

  const pagBar = document.getElementById('txn-pagination-bar');
  if (pagBar) {
    pagBar.style.display = state.transactions.length < (state.totalTransactions || 0) ? 'block' : 'none';
  }
}

function renderCalendar() {
  const grid = document.getElementById('calendar-grid');
  if (!grid) return;
  const now = new Date();
  if (state.calYear === undefined) {
    state.calYear = now.getFullYear();
    state.calMonth = now.getMonth();
  }
  const y = state.calYear;
  const m = state.calMonth;
  const labelEl = document.getElementById('cal-month-label');
  if (labelEl) labelEl.textContent = new Date(y, m, 1).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });

  const monthPrefix = `${y}-${String(m + 1).padStart(2, '0')}`;
  const monthTxns = (state.transactions || []).filter((t) => String(t.date || '').startsWith(monthPrefix));
  const mInc = monthTxns.filter((t) => t.type === 'Income').reduce((s, t) => s + Number(t.amount || 0), 0);
  const mExp = monthTxns.filter((t) => t.type === 'Expense').reduce((s, t) => s + Number(t.amount || 0), 0);
  const cInc = document.getElementById('cal-income');
  const cExp = document.getElementById('cal-expense');
  const cTot = document.getElementById('cal-total');
  if (cInc) cInc.textContent = formatINR(mInc);
  if (cExp) cExp.textContent = formatINR(mExp);
  if (cTot) cTot.textContent = formatINR(mInc - mExp);

  const byDay = new Map();
  monthTxns.forEach((t) => {
    const dKey = String(t.date || '').slice(0, 10);
    if (!byDay.has(dKey)) byDay.set(dKey, { inc: 0, exp: 0, items: [] });
    const entry = byDay.get(dKey);
    if (t.type === 'Income') entry.inc += Number(t.amount || 0);
    if (t.type === 'Expense') entry.exp += Number(t.amount || 0);
    entry.items.push(t);
  });

  const firstDay = new Date(y, m, 1).getDay();
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  const cells = [];
  for (let i = 0; i < firstDay; i += 1) {
    cells.push('<div class="cal-cell other-month"></div>');
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    const dStr = `${monthPrefix}-${String(d).padStart(2, '0')}`;
    const info = byDay.get(dStr);
    const cls = ['cal-cell', dStr === todayStr ? 'today' : '', state.calSelectedDay === dStr ? 'selected' : ''].filter(Boolean).join(' ');
    cells.push(`
      <button type="button" class="${cls}" data-day="${dStr}">
        <span class="cal-day-num">${d}</span>
        <div>
          ${info && info.inc > 0 ? `<div class="cal-day-inc">+${Math.round(info.inc)}</div>` : ''}
          ${info && info.exp > 0 ? `<div class="cal-day-exp">-${Math.round(info.exp)}</div>` : ''}
        </div>
      </button>
    `);
  }
  grid.innerHTML = cells.join('');

  grid.querySelectorAll('.cal-cell[data-day]').forEach((cell) => {
    cell.addEventListener('click', () => {
      state.calSelectedDay = cell.dataset.day;
      renderCalendar();
      const dayPanel = document.getElementById('calendar-day-panel');
      const dayTitle = document.getElementById('calendar-day-title');
      const dayList = document.getElementById('calendar-day-txns');
      const dayInfo = byDay.get(state.calSelectedDay);
      if (dayPanel && dayList && dayTitle) {
        dayPanel.style.display = 'block';
        dayTitle.textContent = new Date(`${state.calSelectedDay}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
        dayList.innerHTML = renderTransactionList(dayInfo ? dayInfo.items : [], false);
        bindTxnRowActions(dayList);
      }
    });
  });
}

function renderWeeklyStats() {
  const list = document.getElementById('weekly-stats-list');
  if (!list) return;
  const monthPrefix = new Date().toISOString().slice(0, 7);
  const weeks = [
    { label: 'Week 1 (1–7)', inc: 0, exp: 0 },
    { label: 'Week 2 (8–14)', inc: 0, exp: 0 },
    { label: 'Week 3 (15–21)', inc: 0, exp: 0 },
    { label: 'Week 4 (22–31)', inc: 0, exp: 0 }
  ];
  state.transactions.forEach((t) => {
    if (!String(t.date || '').startsWith(monthPrefix)) return;
    const day = Number(String(t.date).slice(8, 10)) || 1;
    const idx = Math.min(3, Math.floor((day - 1) / 7));
    if (t.type === 'Income') weeks[idx].inc += Number(t.amount || 0);
    if (t.type === 'Expense') weeks[idx].exp += Number(t.amount || 0);
  });
  list.innerHTML = weeks.map((w) => `
    <div class="settings-row" style="cursor:default;">
      <span class="settings-row-title">${w.label}</span>
      <div class="tabular" style="display:flex; gap:12px; font-size:13px; font-weight:700;">
        <span style="color:var(--income);">+${formatINR(w.inc)}</span>
        <span style="color:var(--expense);">-${formatINR(w.exp)}</span>
      </div>
    </div>
  `).join('');
}

function renderBudgets() {
  const container = document.getElementById('budgets-container');
  if (state.budgets.length === 0) {
    container.innerHTML = '<span style="color:var(--text-dim); font-size:13px;">No budgets set yet.</span>';
    return;
  }
  const now = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysLeft = Math.max(1, daysInMonth - now.getDate() + 1);
  container.innerHTML = state.budgets
    .map((b) => {
      const statusClass = b.percentage > 100 ? 'danger' : b.percentage > 80 ? 'warning' : '';
      const remaining = Math.max(0, Number(b.monthly_limit || 0) - Number(b.spent || 0));
      const dailyAllowance = remaining / daysLeft;
      return `
        <div class="budget-card" data-budget-cat="${escapeHtml(b.category)}" style="cursor:pointer;">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span style="font-size:14.5px; font-weight:700;">${escapeHtml(b.category)}</span>
            <div style="display:flex; align-items:center; gap:6px;">
              <span class="tabular" style="font-size:12px; font-weight:700; color:${b.percentage > 100 ? 'var(--expense)' : 'var(--text-muted)'};">${b.percentage}%</span>
              <button class="btn-icon-sm btn-del-budget" data-id="${b.id}" title="Delete Budget">${SVG_ICONS.Trash}</button>
            </div>
          </div>
          <div class="progress-bar-bg">
            <div class="progress-bar-fill ${statusClass}" style="width:${Math.min(100, b.percentage)}%;"></div>
          </div>
          <div class="tabular" style="display:flex; justify-content:space-between; font-size:12px; color:var(--text-dim);">
            <span>Spent: ${formatINR(b.spent)}</span>
            <span>Limit: ${formatINR(b.monthly_limit)}</span>
          </div>
          <div class="tabular" style="font-size:11.5px; color:var(--text-dim); margin-top:2px;">
            ${b.spent > b.monthly_limit ? `Over by ${formatINR(b.spent - b.monthly_limit)}` : `${formatINR(dailyAllowance)}/day left (${daysLeft}d)`}
          </div>
        </div>
      `;
    })
    .join('');

  container.querySelectorAll('.budget-card[data-budget-cat]').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('.btn-del-budget')) return;
      const cat = card.dataset.budgetCat;
      const monthPrefix = new Date().toISOString().slice(0, 7);
      const txns = state.transactions.filter((t) =>
        t.type === 'Expense' &&
        String(t.date || '').startsWith(monthPrefix) &&
        (cat === 'Overall' || t.category === cat)
      );
      document.getElementById('mod-detail-title').textContent = `${cat} Budget (${monthPrefix})`;
      document.getElementById('mod-detail-summary').innerHTML = `<div style="font-size:13px; color:var(--text-dim);">${txns.length} expense(s) this month</div>`;
      const listEl = document.getElementById('mod-detail-txns');
      listEl.innerHTML = renderTransactionList(txns, true);
      bindTxnRowActions(listEl);
      openModal('modal-module-detail');
    });
  });

  container.querySelectorAll('.btn-del-budget').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api.deleteBudget(Number(btn.dataset.id));
      await loadAllData();
    });
  });
}

function renderGoals() {
  const container = document.getElementById('goals-container');
  const tab = state.goalTab || 'ongoing';
  document.querySelectorAll('[data-goal-tab]').forEach((b) => {
    b.classList.toggle('active', b.dataset.goalTab === tab);
  });
  const filtered = state.goals.filter((g) => tab === 'reached' ? Number(g.percentage || 0) >= 100 : Number(g.percentage || 0) < 100);
  if (filtered.length === 0) {
    container.innerHTML = `<span style="color:var(--text-dim); font-size:13px;">${tab === 'reached' ? 'No completed goals yet.' : 'No ongoing savings goals yet.'}</span>`;
    return;
  }
  container.innerHTML = filtered
    .map((g) => `
      <div class="goal-card">
        ${g.image_url ? `<img src="${escapeHtml(g.image_url)}" class="goal-img" alt="${escapeHtml(g.name)}" />` : ''}
        <div class="goal-body">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span style="font-size:14.5px; font-weight:700;">${escapeHtml(g.name)}</span>
            <span class="tabular" style="font-size:12px; font-weight:700; color:var(--income);">${g.percentage}%</span>
          </div>
          <div class="progress-bar-bg">
            <div class="progress-bar-fill" style="width:${Math.min(100, g.percentage)}%;"></div>
          </div>
          <div class="tabular" style="display:flex; justify-content:space-between; font-size:12px; color:var(--text-dim);">
            <span>Saved: ${formatINR(g.saved_amount)}</span>
            <span>Target: ${formatINR(g.target_amount)}</span>
          </div>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-secondary btn-sm btn-goal-funds" data-id="${g.id}" data-name="${escapeHtml(g.name)}" style="flex:1;">+ Add Savings</button>
            <button class="btn-icon-sm btn-del-goal" data-id="${g.id}" title="Delete Goal">${SVG_ICONS.Trash}</button>
          </div>
        </div>
      </div>
    `)
    .join('');

  container.querySelectorAll('.btn-goal-funds').forEach((btn) => {
    btn.addEventListener('click', () => openGoalFundsModal(Number(btn.dataset.id), btn.dataset.name));
  });
  container.querySelectorAll('.btn-del-goal').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api.deleteGoal(Number(btn.dataset.id));
      await loadAllData();
    });
  });
}

function renderDebts() {
  const container = document.getElementById('debts-container');
  const tab = state.debtTab || 'all';
  document.querySelectorAll('[data-debt-tab]').forEach((b) => {
    b.classList.toggle('active', b.dataset.debtTab === tab);
  });
  const filtered = tab === 'all' ? state.debts : state.debts.filter((d) => d.type === tab);
  if (filtered.length === 0) {
    container.innerHTML = `<span style="color:var(--text-dim); font-size:13px;">No ${tab === 'all' ? 'loans or debts' : tab.toLowerCase()} records.</span>`;
    return;
  }
  container.innerHTML = filtered
    .map((d) => {
      const pending = Math.max(0, d.amount - d.paid_amount);
      return `
        <div class="debt-card">
          <div class="debt-header">
            <span class="debt-person">${escapeHtml(d.person)}</span>
            <span class="debt-badge ${escapeHtml(d.type)}">${escapeHtml(d.type)}</span>
          </div>
          <div class="tabular" style="font-size:19px; font-weight:800;">${formatINR(pending)} <span style="font-size:12px; color:var(--text-dim); font-weight:500;">pending</span></div>
          <div class="tabular" style="font-size:12px; color:var(--text-dim);">
            <span>Total: ${formatINR(d.amount)} · Paid: ${formatINR(d.paid_amount)}</span>
            ${d.due_date ? `<div>Due: ${escapeHtml(d.due_date)}</div>` : ''}
          </div>
          <div style="display:flex; gap:6px; align-items:center;">
            ${
              d.status !== 'Settled'
                ? `<button class="btn btn-secondary btn-sm btn-debt-pay" data-id="${d.id}" data-person="${escapeHtml(d.person)}" style="flex:1;">Record Payment</button>`
                : '<span style="color:var(--income); font-weight:700; font-size:12.5px; flex:1;">Settled</span>'
            }
            <button class="btn-icon-sm btn-del-debt" data-id="${d.id}" title="Delete Debt">${SVG_ICONS.Trash}</button>
          </div>
        </div>
      `;
    })
    .join('');

  container.querySelectorAll('.btn-debt-pay').forEach((btn) => {
    btn.addEventListener('click', () => openDebtPayModal(Number(btn.dataset.id), btn.dataset.person));
  });
  container.querySelectorAll('.btn-del-debt').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api.deleteDebt(Number(btn.dataset.id));
      await loadAllData();
    });
  });
}

function renderRecurring() {
  const container = document.getElementById('recurring-container');
  if (state.recurring.length === 0) {
    container.innerHTML = '<span style="color:var(--text-dim); font-size:13px;">No recurring bills scheduled.</span>';
    return;
  }
  container.innerHTML = state.recurring
    .map((r) => `
      <div class="txn-item">
        <div class="txn-left">
          <div class="txn-icon ${escapeHtml(r.type)}">${SVG_ICONS.Recurring}</div>
          <div class="txn-info">
            <div class="txn-memo">${escapeHtml(r.name)}</div>
            <div class="txn-meta">
              <span class="txn-badge">${escapeHtml(r.frequency)}</span>
              <span>Next: ${escapeHtml(r.next_run_date)}</span>
              <span>${escapeHtml(r.wallet)}</span>
            </div>
          </div>
        </div>
        <div class="txn-right">
          <div class="txn-amount ${escapeHtml(r.type)}">${r.type === 'Expense' ? '-' : '+'}${formatINR(r.amount)}</div>
          <div style="display:flex; gap:4px; align-items:center;">
            <button class="btn btn-secondary btn-sm btn-toggle-rec" data-id="${r.id}" data-active="${r.active ? 1 : 0}">${r.active ? 'Pause' : 'Resume'}</button>
            <button class="btn btn-primary btn-sm btn-exec-rec" data-id="${r.id}">Execute</button>
            <button class="btn-icon-sm btn-del-rec" data-id="${r.id}" title="Delete">${SVG_ICONS.Trash}</button>
          </div>
        </div>
      </div>
    `)
    .join('');

  container.querySelectorAll('.btn-exec-rec').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api.executeRecurring(Number(btn.dataset.id));
        await loadAllData();
      } catch (err) {
        showToast('!', err.message);
      }
    });
  });
  container.querySelectorAll('.btn-toggle-rec').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const nextActive = btn.dataset.active !== '1';
      await api.toggleRecurring(Number(btn.dataset.id), nextActive);
      await loadAllData();
    });
  });
  container.querySelectorAll('.btn-del-rec').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api.deleteRecurring(Number(btn.dataset.id));
      await loadAllData();
    });
  });
}

function populateDropdowns() {
  const walletOptsPlain = state.wallets.map((w) => `<option value="${escapeHtml(w.name)}">${escapeHtml(w.name)}</option>`).join('');
  const walletOptsBal = state.wallets.map((w) => `<option value="${escapeHtml(w.name)}">${escapeHtml(w.name)} · ${formatINR(w.current_balance)}</option>`).join('');
  ['txn-wallet', 'txn-transfer-wallet'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = walletOptsBal;
  });
  ['rec-wallet', 'tpl-wallet'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = walletOptsPlain;
  });
  document.getElementById('filter-wallet').innerHTML = '<option value="">All Wallets</option>' + walletOptsPlain;

  const orderedCats = getOrderedCategories();
  const catOpts = orderedCats.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.label)}</option>`).join('');
  ['rec-category', 'tpl-category'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = catOpts;
  });
  syncTxnCategoryUI();
  syncTxnWalletUI();
  const expCatOpts = orderedCats
    .filter((c) => c.type === 'Expense')
    .map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.label)}</option>`)
    .join('');
  document.getElementById('budget-category').innerHTML = '<option value="Overall">Overall</option>' + expCatOpts;
  document.getElementById('filter-cat').innerHTML = '<option value="">All Categories</option>' + catOpts;
}

function renderTags() {
  const container = document.getElementById('tags-container');
  if (!container) return;
  const tags = state.tags || [];
  container.innerHTML = tags.length === 0
    ? '<span style="color:var(--text-dim); font-size:13px;">No tags yet.</span>'
    : tags.map((t) => `
      <span class="quick-chip">
        <span>#${escapeHtml(t.name)}</span>
        <button class="btn-icon-sm btn-del-tag" data-id="${t.id}" title="Delete Tag">&times;</button>
      </span>
    `).join('');

  container.querySelectorAll('.btn-del-tag').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api.deleteTag(Number(btn.dataset.id));
      await loadAllData();
    });
  });
}

function renderAllViews() {
  renderSummary();
  renderWallets();
  renderQuickChips();
  if (document.getElementById('modal-manage-presets')?.classList.contains('open')) {
    document.getElementById('btn-txn-manage-presets')?.click();
  }
  renderTransactions();
  renderCalendar();
  renderBudgets();
  renderGoals();
  renderDebts();
  renderRecurring();
  renderTags();
  renderWeeklyStats();
  populateDropdowns();
  updateSyncBadge();
  if (state.currentView === 'dashboard') renderCharts();
}

async function applyFilters() {
  try {
    const res = await api.getTransactions({
      search: document.getElementById('search-input').value.trim(),
      type: document.getElementById('filter-type').value,
      wallet: document.getElementById('filter-wallet').value,
      category: document.getElementById('filter-cat').value,
      from: document.getElementById('filter-from').value,
      to: document.getElementById('filter-to').value,
      limit: 200
    });
    state.transactions = res.transactions || [];
    state.totalTransactions = res.total || state.transactions.length;
    renderTransactions();
  } catch (err) {
    showToast('!', err.message);
  }
}

async function syncAndLoad() {
  if (navigator.onLine && getPendingSyncCount() > 0) {
    state.isSyncing = true;
    updateSyncBadge();
    const { flushed } = await flushOfflineQueue();
    state.isSyncing = false;
  }
  await loadAllData();
}

async function loadAllData() {
  try {
    const [summary, txnRes, wallets, categories, budgets, goals, debts, recurring, templates, openConflicts, tags] = await Promise.all([
      api.getSummary(),
      api.getTransactions({ limit: 200 }),
      api.getWallets(),
      api.getCategories(),
      api.getBudgets(),
      api.getGoals(),
      api.getDebts(),
      api.getRecurring(),
      api.getTemplates(),
      api.listConflicts().catch(() => []),
      api.listTags().catch(() => [])
    ]);

    state.openConflictsCount = Array.isArray(openConflicts) ? openConflicts.length : 0;
    state.tags = Array.isArray(tags) ? tags : [];

    state.summary = summary;
    state.transactions = txnRes.transactions || [];
    state.totalTransactions = txnRes.total || state.transactions.length;
    document.getElementById('total-count').textContent = state.totalTransactions;
    state.wallets = wallets;
    state.categories = categories;
    state.budgets = budgets;
    state.goals = goals;
    state.debts = debts;
    state.recurring = recurring;
    state.templates = templates;

    saveSnapshotCache({
      summary,
      transactions: state.transactions,
      totalTransactions: state.totalTransactions,
      wallets,
      categories,
      budgets,
      goals,
      debts,
      recurring,
      templates
    });

    renderAllViews();
  } catch (err) {
    const cached = loadSnapshotCache();
    if (cached) {
      Object.assign(state, cached);
      document.getElementById('total-count').textContent = state.totalTransactions || 0;
      renderAllViews();
    }
    updateSyncBadge();
  }
}

function connectSSE() {
  const evtSource = new EventSource('/api/events');
  evtSource.addEventListener('update', () => {
    loadAllData();
  });
  evtSource.onopen = () => {
    syncAndLoad();
  };
  evtSource.onerror = () => {
    updateSyncBadge();
  };
}

function initTheme() {
  const saved = localStorage.getItem('mm_theme') || localStorage.getItem('theme') || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.setAttribute('data-theme', saved);

  document.getElementById('btn-theme-toggle').addEventListener('click', () => {
    document.getElementById('btn-settings-theme')?.click();
  });
}

window.addEventListener('online', () => {
  updateSyncBadge();
  syncAndLoad();
});
window.addEventListener('offline', updateSyncBadge);

window.addEventListener('DOMContentLoaded', () => {
  initTheme();
  bindModalHandlers(loadAllData);

  document.querySelectorAll('.calc-btn').forEach((btn) => {
    btn.addEventListener('click', () => handleCalcPress(btn.dataset.calc));
  });

  document.querySelectorAll('.modal-close').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });

  document.querySelectorAll('.nav-tab').forEach((tab) => {
    tab.addEventListener('click', () => switchView(tab.dataset.view));
  });
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    if (btn.dataset.view) btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  document.getElementById('btn-view-all-txns').addEventListener('click', () => switchView('transactions'));
  document.getElementById('btn-sync-pill').addEventListener('click', () => {
    if (state.currentView !== 'devices') switchView('devices');
    else syncAndLoad();
  });
  document.getElementById('btn-mobile-devices')?.addEventListener('click', () => switchView('devices'));

  const mobileSearchBtn = document.getElementById('btn-mobile-search');
  if (mobileSearchBtn) {
    mobileSearchBtn.addEventListener('click', () => {
      switchView('transactions');
      const fb = document.getElementById('ledger-filter-bar');
      if (fb) fb.classList.add('open');
      const si = document.getElementById('search-input');
      if (si) si.focus();
    });
  }

  const toggleFiltersBtn = document.getElementById('btn-toggle-filters');
  if (toggleFiltersBtn) {
    toggleFiltersBtn.addEventListener('click', () => {
      const fb = document.getElementById('ledger-filter-bar');
      if (fb) fb.classList.toggle('open');
    });
  }

  const shiftLedgerMonth = (delta) => {
    const now = new Date();
    if (state.ledgerYear === undefined) {
      state.ledgerYear = now.getFullYear();
      state.ledgerMonth = now.getMonth();
    } else {
      state.ledgerMonth += delta;
      if (state.ledgerMonth < 0) { state.ledgerMonth = 11; state.ledgerYear -= 1; }
      if (state.ledgerMonth > 11) { state.ledgerMonth = 0; state.ledgerYear += 1; }
    }
    const y = state.ledgerYear;
    const m = state.ledgerMonth;
    const from = `${y}-${String(m + 1).padStart(2, '0')}-01`;
    const lastDay = new Date(y, m + 1, 0).getDate();
    const to = `${y}-${String(m + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    const lbl = document.getElementById('ledger-month-label');
    if (lbl) lbl.textContent = new Date(y, m, 1).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
    document.getElementById('filter-from').value = from;
    document.getElementById('filter-to').value = to;
    applyFilters();
  };
  document.getElementById('ledger-month-prev')?.addEventListener('click', () => shiftLedgerMonth(-1));
  document.getElementById('ledger-month-next')?.addEventListener('click', () => shiftLedgerMonth(1));
  document.getElementById('ledger-month-label')?.addEventListener('click', () => {
    state.ledgerYear = undefined;
    state.ledgerMonth = undefined;
    document.getElementById('ledger-month-label').textContent = 'All Months';
    document.getElementById('filter-from').value = '';
    document.getElementById('filter-to').value = '';
    applyFilters();
  });

  const shiftCalMonth = (delta) => {
    const now = new Date();
    if (state.calYear === undefined) { state.calYear = now.getFullYear(); state.calMonth = now.getMonth(); }
    state.calMonth += delta;
    if (state.calMonth < 0) { state.calMonth = 11; state.calYear -= 1; }
    if (state.calMonth > 11) { state.calMonth = 0; state.calYear += 1; }
    renderCalendar();
  };
  document.getElementById('cal-month-prev')?.addEventListener('click', () => shiftCalMonth(-1));
  document.getElementById('cal-month-next')?.addEventListener('click', () => shiftCalMonth(1));

  document.getElementById('btn-toggle-hide-balance')?.addEventListener('click', () => {
    state.hideBalances = !state.hideBalances;
    renderWallets();
  });

  document.querySelectorAll('.wallet-shortcut-card[data-jump]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.jump));
  });
  document.getElementById('btn-wallet-csv-export')?.addEventListener('click', () => {
    document.getElementById('btn-export-csv').click();
  });

  const updateSettingsLabels = () => {
    const themeSub = document.getElementById('settings-theme-sub');
    if (themeSub) {
      const cur = document.documentElement.getAttribute('data-theme') || 'light';
      themeSub.textContent = cur === 'dark' ? 'Dark' : 'Light';
    }
    const hideSub = document.getElementById('settings-hide-sub');
    if (hideSub) hideSub.textContent = state.hideBalances ? 'Hidden' : 'Shown';
    const startSub = document.getElementById('settings-startup-sub');
    if (startSub) {
      const savedStart = localStorage.getItem('mm_startup_view') || 'dashboard';
      startSub.textContent = VIEW_TITLES[savedStart] || 'Statistic';
    }
  };
  updateSettingsLabels();

  document.querySelectorAll('[data-settings-jump]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.settingsJump));
  });
  document.getElementById('btn-settings-add-category')?.addEventListener('click', () => {
    renderManageCategories(state.manageCatTab || 'Expense');
    openModal('modal-manage-categories');
  });

  document.getElementById('btn-settings-theme')?.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    openOptionPicker({
      title: 'Theme',
      selected: cur,
      options: [
        { value: 'light', label: 'Light Mode' },
        { value: 'dark', label: 'Dark Mode' }
      ],
      onSelect: (val) => {
        document.documentElement.setAttribute('data-theme', val);
        localStorage.setItem('mm_theme', val);
        updateSettingsLabels();
        renderCharts();
      }
    });
  });
  document.getElementById('btn-settings-hide-bal')?.addEventListener('click', () => {
    openOptionPicker({
      title: 'Hide Balances',
      selected: state.hideBalances ? 'hide' : 'show',
      options: [
        { value: 'show', label: 'Show Balances' },
        { value: 'hide', label: 'Hide Balances (••••••)' }
      ],
      onSelect: (val) => {
        state.hideBalances = val === 'hide';
        renderWallets();
        updateSettingsLabels();
      }
    });
  });
  document.getElementById('btn-settings-startup')?.addEventListener('click', () => {
    const cur = localStorage.getItem('mm_startup_view') || 'dashboard';
    openOptionPicker({
      title: 'Startup Screen',
      selected: cur,
      options: [
        { value: 'dashboard', label: 'Statistic' },
        { value: 'transactions', label: 'Transactions' },
        { value: 'calendar', label: 'Calendar' },
        { value: 'wallets', label: 'Wallet' }
      ],
      onSelect: (val) => {
        localStorage.setItem('mm_startup_view', val);
        updateSettingsLabels();
      }
    });
  });
  document.getElementById('btn-settings-csv-in')?.addEventListener('click', () => {
    document.getElementById('btn-import-csv')?.click();
  });
  document.getElementById('btn-settings-csv-out')?.addEventListener('click', () => {
    document.getElementById('btn-export-csv')?.click();
  });

  const savedStartView = localStorage.getItem('mm_startup_view');
  if (savedStartView && VIEW_TITLES[savedStartView] && savedStartView !== 'dashboard') {
    switchView(savedStartView);
  }

  document.getElementById('btn-save-txn-top')?.addEventListener('click', () => {
    document.getElementById('btn-save-txn')?.click();
  });

  document.getElementById('btn-sidebar-add').addEventListener('click', () => openTxnModal('Expense'));
  document.getElementById('btn-add-txn').addEventListener('click', () => openTxnModal('Expense'));
  document.getElementById('fab-add-btn').addEventListener('click', () => openTxnModal('Expense'));
  document.getElementById('btn-open-transfer').addEventListener('click', () => openTxnModal('Transfer'));
  document.getElementById('btn-tab-transfer').addEventListener('click', () => openTxnModal('Transfer'));
  document.getElementById('btn-add-wallet').addEventListener('click', () => {
    renderIconGrid('wallet-icon-grid', 'wallet-icon', 'wallet');
    openModal('modal-wallet');
  });
  document.getElementById('btn-confirm-adjust-balance')?.addEventListener('click', async () => {
    const target = parseFloat(document.getElementById('adj-target-balance')?.value);
    if (!Number.isFinite(target) || !state.activeWalletId) {
      showToast('!', 'Enter a valid balance');
      return;
    }
    try {
      await api.adjustWalletBalance(state.activeWalletId, target);
      closeModal('modal-adjust-balance');
      await loadAllData();
      openWalletDetailModal(state.activeWalletId);
    } catch (err) {
      showToast('!', err.message);
    }
  });
  document.getElementById('btn-add-budget').addEventListener('click', () => openModal('modal-budget'));
  document.getElementById('btn-add-goal').addEventListener('click', () => openModal('modal-goal'));
  document.getElementById('btn-add-debt').addEventListener('click', () => openModal('modal-debt'));
  document.getElementById('btn-add-recurring').addEventListener('click', () => openModal('modal-recurring'));
  document.querySelectorAll('[data-stats-tab]').forEach((b) => {
    b.addEventListener('click', () => {
      const tab = b.dataset.statsTab;
      document.querySelectorAll('[data-stats-tab]').forEach((x) => x.classList.toggle('active', x === b));
      const catPanel = document.getElementById('panel-chart-category');
      const trendPanel = document.getElementById('panel-chart-trend');
      const weekPanel = document.getElementById('panel-stats-weekly');
      if (catPanel) catPanel.style.display = tab === 'weekly' ? 'none' : 'block';
      if (trendPanel) trendPanel.style.display = tab === 'all' ? 'block' : 'none';
      if (weekPanel) weekPanel.style.display = tab === 'weekly' ? 'block' : 'none';
      if (tab === 'weekly') renderWeeklyStats();
    });
  });

  document.querySelectorAll('[data-goal-tab]').forEach((b) => {
    b.addEventListener('click', () => {
      state.goalTab = b.dataset.goalTab;
      renderGoals();
    });
  });
  document.querySelectorAll('[data-debt-tab]').forEach((b) => {
    b.addEventListener('click', () => {
      state.debtTab = b.dataset.debtTab;
      renderDebts();
    });
  });

  const curSub = document.getElementById('settings-currency-sub');
  if (curSub) curSub.textContent = (CURRENCY_META[state.currency] || CURRENCY_META.INR).label;
  document.getElementById('btn-settings-currency')?.addEventListener('click', () => {
    const list = document.getElementById('currency-picker-list');
    if (list) {
      list.innerHTML = Object.entries(CURRENCY_META).map(([code, meta]) => `
        <button type="button" class="settings-row cat-pick-row${state.currency === code ? ' active' : ''}" data-pick-curr="${code}">
          <span class="settings-row-title">${escapeHtml(meta.label)}</span>
          ${state.currency === code ? '<span class="cat-pick-check">✓</span>' : '<span class="settings-chevron">›</span>'}
        </button>
      `).join('');
      list.querySelectorAll('[data-pick-curr]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.currency = btn.dataset.pickCurr;
          localStorage.setItem('mm_currency', state.currency);
          if (curSub) curSub.textContent = CURRENCY_META[state.currency].label;
          closeModal('modal-currency');
          renderAllViews();
        });
      });
    }
    openModal('modal-currency');
  });

  const passSub = document.getElementById('settings-passcode-sub');
  const syncPassSub = () => {
    if (passSub) passSub.textContent = localStorage.getItem('mm_passcode') ? 'Enabled' : 'Off';
  };
  syncPassSub();
  document.getElementById('btn-settings-passcode')?.addEventListener('click', () => {
    const inp = document.getElementById('set-passcode-input');
    if (inp) inp.value = '';
    openModal('modal-set-passcode');
  });
  document.getElementById('btn-save-passcode')?.addEventListener('click', () => {
    const val = (document.getElementById('set-passcode-input')?.value || '').trim();
    if (val && !/^\d{4}$/.test(val)) {
      showToast('!', 'Enter a 4-digit PIN or leave blank to disable');
      return;
    }
    if (val) {
      localStorage.setItem('mm_passcode', val);
    } else {
      localStorage.removeItem('mm_passcode');
    }
    syncPassSub();
    closeModal('modal-set-passcode');
  });
  if (localStorage.getItem('mm_passcode')) {
    openModal('passcode-lock-overlay');
  }
  document.getElementById('btn-unlock-passcode')?.addEventListener('click', () => {
    const val = (document.getElementById('unlock-passcode-input')?.value || '').trim();
    if (val === localStorage.getItem('mm_passcode')) {
      document.getElementById('unlock-passcode-input').value = '';
      closeModal('passcode-lock-overlay');
    } else {
      showToast('!', 'Incorrect PIN');
    }
  });

  let updateInProgress = false;
  function setUpdateStatus(settingsText, sidebarText = null) {
    const sub = document.getElementById('settings-update-sub');
    const sideLbl = document.getElementById('sidebar-update-label');
    if (sub) sub.textContent = settingsText;
    if (sideLbl) sideLbl.textContent = sidebarText || settingsText;
  }

  function setUpdateButtonsDisabled(disabled) {
    const btnSettings = document.getElementById('btn-check-updates');
    const btnSidebar = document.getElementById('btn-sidebar-update');
    if (btnSettings) btnSettings.disabled = disabled;
    if (btnSidebar) btnSidebar.disabled = disabled;
  }

  window.__onAndroidUpdateStatus = (status, message) => {
    if (status === 'downloading') {
      setUpdateStatus(message || 'Downloading update...', 'Downloading...');
    } else if (status === 'installing') {
      updateInProgress = false;
      setUpdateButtonsDisabled(false);
      setUpdateStatus(message || 'Opening installer...', 'Installing...');
    } else if (status === 'error') {
      updateInProgress = false;
      setUpdateButtonsDisabled(false);
      setUpdateStatus('Version 1.0.1 — Tap to retry', 'Update App');
      showToast('!', message || 'Update download failed');
    }
  };

  async function runAutoUpdate() {
    if (updateInProgress) return;
    updateInProgress = true;
    setUpdateButtonsDisabled(true);

    setUpdateStatus('Checking for updates...', 'Checking...');
    try {
      let info;
      if (isCapacitorNative()) {
        const resp = await fetch('https://api.github.com/repos/nhiteshbohra/expense_tracker/releases/latest');
        if (!resp.ok) throw new Error(`Check failed (${resp.status})`);
        const rel = await resp.json();
        const apk = (rel.assets || []).find((a) => /\.apk$/i.test(a.name));
        const latest = rel.tag_name || 'v1.0.1';
        const cur = '1.0.1';
        const a = String(latest).replace(/^v/i, '').split('.').map(Number);
        const b = cur.split('.').map(Number);
        const newer = a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])));
        info = {
          currentVersion: `v${cur}`,
          latestVersion: latest,
          updateAvailable: newer,
          releaseUrl: rel.html_url,
          assetName: apk?.name || null,
          downloadUrl: apk?.browser_download_url || rel.html_url
        };
      } else {
        const resp = await fetch('/api/app/update-check');
        if (!resp.ok) throw new Error(`Check failed (${resp.status})`);
        info = await resp.json();
      }

      if (!info.updateAvailable) {
        setUpdateStatus(`Up to date (${info.currentVersion})`, `Up to date (${info.currentVersion})`);
        updateInProgress = false;
        return;
      }

      if (!info.downloadUrl) {
        throw new Error(`No installer found for ${info.latestVersion}`);
      }

      setUpdateStatus(`Downloading ${info.latestVersion}...`, `Updating ${info.latestVersion}...`);

      if (isCapacitorNative()) {
        if (window.RupeeTrackUpdater && typeof window.RupeeTrackUpdater.installApk === 'function') {
          window.RupeeTrackUpdater.installApk(info.downloadUrl);
          return;
        }
        window.open(info.downloadUrl || info.releaseUrl, '_blank');
        setUpdateStatus(`Opened download for ${info.latestVersion}`, 'Update App');
        updateInProgress = false;
        return;
      }

      const applyResp = await fetch('/api/app/apply-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ downloadUrl: info.downloadUrl, assetName: info.assetName })
      });
      const res = await applyResp.json();
      if (!applyResp.ok) throw new Error(res.error?.message || res.error || 'Update failed');

      if (res.status === 'installing_and_restarting' || res.status === 'restarting') {
        setUpdateStatus(`Installing ${info.latestVersion} & restarting...`, 'Installing...');
      } else {
        setUpdateStatus(`Downloaded to ${res.path}`, 'Update Ready');
        updateInProgress = false;
      }
    } catch (err) {
      setUpdateStatus('Version 1.0.1 — Tap to check & auto-install', 'Update App');
      showToast('!', err.message || 'Unable to update right now');
      updateInProgress = false;
    } finally {
      if (!updateInProgress) {
        setUpdateButtonsDisabled(false);
      }
    }
  }

  document.getElementById('btn-check-updates')?.addEventListener('click', runAutoUpdate);
  document.getElementById('btn-sidebar-update')?.addEventListener('click', runAutoUpdate);

  document.getElementById('btn-txn-add-preset')?.addEventListener('click', () => openTemplateModal());
  document.getElementById('btn-open-new-preset')?.addEventListener('click', () => openTemplateModal());

  function renderManagePresets() {
    const list = document.getElementById('manage-presets-list');
    if (!list) return;
    const presets = state.templates || [];
    if (!presets.length) {
      list.innerHTML = '<div class="settings-row"><div class="settings-row-text"><span class="settings-row-sub">No quick presets yet — tap + Add to create one.</span></div></div>';
      return;
    }
    list.innerHTML = presets.map((tpl) => `
      <div class="settings-row" style="cursor:default;">
        <div class="settings-row-text">
          <span class="settings-row-title">${escapeHtml(tpl.name)} · ${formatINR(tpl.amount)}</span>
          <span class="settings-row-sub">${escapeHtml(tpl.type)} · ${escapeHtml(tpl.category)} · ${escapeHtml(tpl.wallet)}${tpl.memo ? ' · ' + escapeHtml(tpl.memo) : ''}</span>
        </div>
        <div style="display:flex; gap:6px; align-items:center;">
          <button type="button" class="btn-icon-sm btn-preset-edit" data-id="${tpl.id}" title="Edit">${SVG_ICONS.Edit}</button>
          <button type="button" class="btn-icon-sm btn-preset-del" data-id="${tpl.id}" title="Delete">${SVG_ICONS.Trash}</button>
        </div>
      </div>
    `).join('');

    list.querySelectorAll('.btn-preset-edit').forEach((b) => b.addEventListener('click', () => {
      const tpl = (state.templates || []).find((t) => t.id === Number(b.dataset.id));
      if (tpl) openTemplateModal(tpl);
    }));
    list.querySelectorAll('.btn-preset-del').forEach((b) => b.addEventListener('click', async () => {
      try {
        await api.deleteTemplate(Number(b.dataset.id));
        await loadAllData();
        renderManagePresets();
      } catch (err) {
        showToast('!', err.message);
      }
    }));
  }

  document.getElementById('btn-txn-manage-presets')?.addEventListener('click', () => {
    renderManagePresets();
    openModal('modal-manage-presets');
  });

  window.__handleAndroidBack = () => {
    const openModals = Array.from(document.querySelectorAll('.modal-overlay.open'));
    if (openModals.length > 0) {
      const topModal = openModals[openModals.length - 1];
      if (topModal.id === 'passcode-lock-overlay') return true;
      closeModal(topModal.id);
      return true;
    }
    if (state.currentView !== 'dashboard') {
      switchView('dashboard');
      return true;
    }
    return false;
  };
  document.getElementById('btn-add-category').addEventListener('click', () => openModal('modal-category'));
  document.getElementById('btn-add-tag').addEventListener('click', () => openModal('modal-tag'));

  const populateCatParentSelect = (type, excludeId = null) => {
    const sel = document.getElementById('cat-parent');
    if (!sel) return;
    const tops = (state.categories || []).filter((c) => c.type === type && !c.parent_id && c.id !== excludeId);
    sel.innerHTML = '<option value="">None (Top-level Category)</option>' +
      tops.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
  };

  const openCategoryForm = ({ cat = null, type = 'Expense', parentId = '' } = {}) => {
    state.editingCategoryId = cat ? cat.id : null;
    document.getElementById('modal-category-title').textContent = cat ? 'Edit Category' : (parentId ? 'Add Subcategory' : 'Create Category');
    document.getElementById('cat-name').value = cat ? cat.name : '';
    const catType = cat ? cat.type : type;
    document.getElementById('cat-type').value = catType;
    document.getElementById('cat-type').disabled = Boolean(cat);
    document.getElementById('cat-color').value = (cat && cat.color) || '#059669';
    populateCatParentSelect(catType, cat ? cat.id : null);
    document.getElementById('cat-parent').value = cat ? (cat.parent_id || '') : (parentId || '');
    renderIconGrid('cat-icon-grid', 'cat-icon', (cat && cat.icon) || 'tag');
    openModal('modal-category');
  };

  function renderManageCategories(type = 'Expense') {
    state.manageCatTab = type;
    document.querySelectorAll('[data-cat-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.catTab === type);
    });
    const list = document.getElementById('manage-categories-list');
    if (!list) return;
    const all = (state.categories || []).filter((c) => c.type === type);
    const tops = all.filter((c) => !c.parent_id);
    if (tops.length === 0) {
      list.innerHTML = '<div style="padding:24px; text-align:center; color:var(--text-dim); font-size:13px;">No categories yet. Tap + Add to create one.</div>';
      return;
    }
    list.innerHTML = tops.map((c) => {
      const subs = all.filter((s) => s.parent_id === c.id);
      return `
        <div class="settings-row" style="cursor:default;">
          <div style="display:flex; align-items:center; gap:10px;">
            <span class="wallet-dot" style="width:12px; height:12px; background:${escapeHtml(c.color || '#059669')};"></span>
            <div class="settings-row-text">
              <span class="settings-row-title">${escapeHtml(c.name)}</span>
              <span class="settings-row-sub">${subs.length} subcategor${subs.length === 1 ? 'y' : 'ies'}</span>
            </div>
          </div>
          <div style="display:flex; gap:6px; align-items:center;">
            <button type="button" class="btn btn-secondary btn-sm btn-cat-addsub" data-id="${c.id}" data-type="${escapeHtml(c.type)}">+ Sub</button>
            <button type="button" class="btn-icon-sm btn-cat-edit" data-id="${c.id}" title="Edit">${SVG_ICONS.Edit}</button>
            <button type="button" class="btn-icon-sm btn-cat-del" data-id="${c.id}" title="Delete">${SVG_ICONS.Trash}</button>
          </div>
        </div>
        ${subs.map((s) => `
          <div class="settings-row" style="cursor:default; padding-left:34px; background:var(--surface-subtle);">
            <div style="display:flex; align-items:center; gap:8px;">
              <span style="color:var(--text-dim);">↳</span>
              <span class="settings-row-title" style="font-size:13.5px;">${escapeHtml(s.name)}</span>
            </div>
            <div style="display:flex; gap:6px; align-items:center;">
              <button type="button" class="btn-icon-sm btn-cat-edit" data-id="${s.id}" title="Edit">${SVG_ICONS.Edit}</button>
              <button type="button" class="btn-icon-sm btn-cat-del" data-id="${s.id}" title="Delete">${SVG_ICONS.Trash}</button>
            </div>
          </div>
        `).join('')}
      `;
    }).join('');

    list.querySelectorAll('.btn-cat-addsub').forEach((b) => b.addEventListener('click', () => {
      openCategoryForm({ type: b.dataset.type, parentId: Number(b.dataset.id) });
    }));
    list.querySelectorAll('.btn-cat-edit').forEach((b) => b.addEventListener('click', () => {
      const cat = (state.categories || []).find((c) => c.id === Number(b.dataset.id));
      if (cat) openCategoryForm({ cat });
    }));
    list.querySelectorAll('.btn-cat-del').forEach((b) => b.addEventListener('click', async () => {
      try {
        await api.deleteCategory(Number(b.dataset.id));
        await loadAllData();
        renderManageCategories(state.manageCatTab || 'Expense');
        if (document.getElementById('modal-pick-category')?.classList.contains('open')) {
          renderCategoryPicker(state.pickCatTab || 'Expense', document.getElementById('pick-cat-search')?.value || '');
        }
      } catch (err) { showToast('!', err.message); }
    }));
  }

  function renderCategoryPicker(type = 'Expense', query = '') {
    state.pickCatTab = type;
    document.querySelectorAll('[data-pick-cat-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.pickCatTab === type);
    });
    const list = document.getElementById('pick-categories-list');
    if (!list) return;
    const q = query.trim().toLowerCase();
    const currentSelected = document.getElementById('txn-category')?.value || '';
    const items = getOrderedCategories(type).filter((c) => !q || c.name.toLowerCase().includes(q));
    if (!items.length) {
      list.innerHTML = `<div class="settings-row"><div class="settings-row-text"><span class="settings-row-sub">${q ? 'No matching categories.' : `No ${type} categories yet — tap ⚙ Manage to add one.`}</span></div></div>`;
      return;
    }
    list.innerHTML = items.map((c) => {
      const isSelected = c.name === currentSelected && type === state.txnType;
      return `
        <button type="button" class="settings-row cat-pick-row${c.isSub ? ' sub' : ''}${isSelected ? ' active' : ''}" data-pick-cat="${escapeHtml(c.name)}">
          <div style="display:flex; align-items:center; gap:10px;">
            ${renderIconBadge(c.icon || 'tag', c.color || '#059669', 26)}
            <span class="settings-row-title">${escapeHtml(c.name)}</span>
          </div>
          ${isSelected ? '<span class="cat-pick-check">✓</span>' : '<span class="settings-chevron">›</span>'}
        </button>
      `;
    }).join('');

    list.querySelectorAll('[data-pick-cat]').forEach((row) => {
      row.addEventListener('click', () => {
        const chosen = row.dataset.pickCat;
        if (type !== state.txnType) setTxnType(type);
        syncTxnCategoryUI(chosen);
        closeModal('modal-pick-category');
      });
    });
  }

  document.getElementById('btn-pick-category')?.addEventListener('click', () => {
    const searchEl = document.getElementById('pick-cat-search');
    if (searchEl) searchEl.value = '';
    const activeType = state.txnType === 'Income' ? 'Income' : 'Expense';
    renderCategoryPicker(activeType, '');
    openModal('modal-pick-category');
  });
  document.getElementById('pick-cat-search')?.addEventListener('input', (e) => {
    renderCategoryPicker(state.pickCatTab || 'Expense', e.target.value);
  });
  document.querySelectorAll('[data-pick-cat-tab]').forEach((b) => {
    b.addEventListener('click', () => {
      renderCategoryPicker(b.dataset.pickCatTab, document.getElementById('pick-cat-search')?.value || '');
    });
  });
  document.getElementById('btn-pick-cat-manage')?.addEventListener('click', () => {
    const tab = state.pickCatTab || (state.txnType === 'Income' ? 'Income' : 'Expense');
    renderManageCategories(tab);
    openModal('modal-manage-categories');
  });

  document.querySelectorAll('[data-cat-tab]').forEach((b) => {
    b.addEventListener('click', () => renderManageCategories(b.dataset.catTab));
  });
  document.getElementById('btn-open-new-cat')?.addEventListener('click', () => {
    openCategoryForm({ type: state.manageCatTab || 'Expense' });
  });
  document.getElementById('cat-type')?.addEventListener('change', (e) => {
    populateCatParentSelect(e.target.value, state.editingCategoryId);
  });

  document.getElementById('btn-save-category').addEventListener('click', async () => {
    const name = document.getElementById('cat-name').value.trim();
    const type = document.getElementById('cat-type').value;
    const color = document.getElementById('cat-color').value || '#059669';
    const icon = document.getElementById('cat-icon')?.value || 'tag';
    const parentVal = document.getElementById('cat-parent')?.value;
    const parent_id = parentVal ? Number(parentVal) : null;
    if (!name) return;
    try {
      if (state.editingCategoryId) {
        await api.updateCategory(state.editingCategoryId, { name, color, icon, parent_id });
      } else {
        await api.createCategory({ name, type, color, icon, parent_id });
      }
      state.editingCategoryId = null;
      document.getElementById('cat-name').value = '';
      closeModal('modal-category');
      await loadAllData();
      renderManageCategories(type);
      if (document.getElementById('modal-pick-category')?.classList.contains('open')) {
        renderCategoryPicker(type, document.getElementById('pick-cat-search')?.value || '');
      }
    } catch (err) { showToast('!', err.message); }
  });

  document.getElementById('btn-save-tag').addEventListener('click', async () => {
    const name = document.getElementById('tag-name').value.trim();
    if (!name) return;
    try {
      await api.createTag(name, '#059669');
      document.getElementById('tag-name').value = '';
      closeModal('modal-tag');
      await loadAllData();
    } catch (err) { showToast('!', err.message); }
  });

  document.getElementById('btn-save-server-url').addEventListener('click', () => {
    const val = document.getElementById('apk-server-url-input').value.trim().replace(/\/+$/, '');
    if (val) localStorage.setItem('mm_server_url', val);
    else localStorage.removeItem('mm_server_url');
    resetRemoteCircuitBreaker();
    syncAndLoad();
  });

  document.querySelectorAll('.date-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const now = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      let from = '';
      let to = fmt(now);
      if (btn.dataset.preset === '7d') {
        const d = new Date(now);
        d.setDate(d.getDate() - 6);
        from = fmt(d);
      } else if (btn.dataset.preset === 'this-month') {
        from = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
      } else if (btn.dataset.preset === 'last-month') {
        const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
        const end = new Date(now.getFullYear(), now.getMonth(), 0);
        from = fmt(start);
        to = fmt(end);
      }
      document.getElementById('filter-from').value = from;
      document.getElementById('filter-to').value = to;
      applyFilters();
    });
  });

  document.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-overlay.open').forEach((m) => m.classList.remove('open'));
      return;
    }
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
    if (e.key === 'n' || e.key === 'N') {
      e.preventDefault();
      openTxnModal('Expense');
    } else if (e.key === '/') {
      e.preventDefault();
      switchView('transactions');
      document.getElementById('search-input').focus();
    }
  });

  let activePairingSessionId = null;
  document.getElementById('btn-pair-new').addEventListener('click', async () => {
    try {
      const h = window.location.hostname;
      const isLocal = !h || h === 'localhost' || h === '127.0.0.1' || h === '::1';
      const inv = await api.createPairing({
        ...(isLocal ? {} : { host: h }),
        port: Number(window.location.port) || 18473
      });
      activePairingSessionId = inv.session_id;
      const jsonStr = JSON.stringify(inv.qr_payload);
      document.getElementById('pairing-qr-json').value = JSON.stringify(inv.qr_payload, null, 2);
      document.getElementById('pairing-expires').textContent = formatDate(inv.expires_at);
      const qrBox = document.getElementById('pairing-qr-box');
      if (qrBox && typeof window.qrcode === 'function') {
        const qr = window.qrcode(0, 'L');
        qr.addData(jsonStr);
        qr.make();
        qrBox.innerHTML = qr.createSvgTag(3, 0);
      } else if (qrBox) {
        qrBox.innerHTML = '<span style="color:#0f172a; font-size:12px;">QR preview unavailable offline — share payload below.</span>';
      }
      openModal('modal-pairing');
    } catch (err) {
      showToast('!', err.message);
    }
  });
  document.getElementById('btn-approve-pairing').addEventListener('click', async () => {
    if (!activePairingSessionId) return;
    try {
      await api.approvePairing(activePairingSessionId);
      closeModal('modal-pairing');
      loadDevicesAndSyncView();
    } catch (err) {
      showToast('!', err.message);
    }
  });
  document.getElementById('btn-reject-pairing').addEventListener('click', async () => {
    if (activePairingSessionId) {
      await api.rejectPairing(activePairingSessionId).catch(() => {});
      activePairingSessionId = null;
    }
    closeModal('modal-pairing');
  });

  document.getElementById('btn-find-nearby')?.addEventListener('click', async () => {
    const panel = document.getElementById('nearby-devices-panel');
    const list = document.getElementById('nearby-devices-list');
    const status = document.getElementById('nearby-scan-status');
    if (!panel || !list) return;
    panel.style.display = 'block';
    if (status) status.textContent = 'Scanning Wi-Fi...';
    list.innerHTML = '<span style="color:var(--text-dim); font-size:13px;">Looking for Money Manager devices on your Wi-Fi...</span>';

    const renderNearby = (items) => {
      if (!items || items.length === 0) return;
      list.innerHTML = items.map((d) => `
        <div class="wallet-card">
          <div class="wallet-top">
            <span class="wallet-name">${escapeHtml(d.device_name || 'Money Manager')}</span>
            <span class="txn-badge">${escapeHtml(d.platform || 'PC')}</span>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center; margin-top:6px;">
            <span style="font-size:12px; color:var(--text-dim);">${escapeHtml(d.host)}</span>
            <button class="btn btn-primary btn-sm btn-pair-nearby" data-host="${escapeHtml(d.host)}" data-port="${Number(d.port) || 18473}">Pair</button>
          </div>
        </div>
      `).join('');
      list.querySelectorAll('.btn-pair-nearby').forEach((btn) => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          btn.textContent = 'Pairing...';
          try {
            const res = await api.pairWithNearbyHost(btn.dataset.host, Number(btn.dataset.port) || 18473);
            if (res.device?.device_id) {
              await api.syncPeer(res.device.device_id).catch(() => {});
            }
            panel.style.display = 'none';
            await loadAllData();
            loadDevicesAndSyncView();
          } catch (err) {
            showToast('!', err.message || 'Pairing failed');
            btn.disabled = false;
            btn.textContent = 'Pair';
          }
        });
      });
    };

    try {
      const found = await api.discoverNearby(renderNearby);
      if (status) status.textContent = found.length > 0 ? `Found ${found.length}` : 'Done';
      if (!found || found.length === 0) {
        list.innerHTML = '<span style="color:var(--text-dim); font-size:13px;">No nearby devices found on this Wi-Fi. Make sure the app is open on your other device, or use Scan QR.</span>';
      } else {
        renderNearby(found);
      }
    } catch (err) {
      if (status) status.textContent = 'Error';
      showToast('!', err.message || 'Wi-Fi scan failed');
    }
  });

  let qrStream = null;
  let qrRafId = null;

  function stopQrScanner() {
    if (qrRafId) { cancelAnimationFrame(qrRafId); qrRafId = null; }
    if (qrStream) {
      qrStream.getTracks().forEach((t) => t.stop());
      qrStream = null;
    }
    const video = document.getElementById('qr-scanner-video');
    if (video) video.srcObject = null;
    const box = document.getElementById('qr-scanner-box');
    const startBtn = document.getElementById('btn-start-qr-scan');
    const stopBtn = document.getElementById('btn-stop-qr-scan');
    if (box) box.style.display = 'none';
    if (startBtn) startBtn.style.display = 'inline-flex';
    if (stopBtn) stopBtn.style.display = 'none';
  }

  async function startQrScanner() {
    const box = document.getElementById('qr-scanner-box');
    const video = document.getElementById('qr-scanner-video');
    const statusEl = document.getElementById('qr-scan-status');
    const startBtn = document.getElementById('btn-start-qr-scan');
    const stopBtn = document.getElementById('btn-stop-qr-scan');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast('!', 'Camera unavailable on this browser — paste QR JSON below.');
      return;
    }
    try {
      stopQrScanner();
      qrStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      video.srcObject = qrStream;
      await video.play();
      if (box) box.style.display = 'block';
      if (startBtn) startBtn.style.display = 'none';
      if (stopBtn) stopBtn.style.display = 'inline-flex';
      if (statusEl) statusEl.textContent = 'Point camera at Laptop QR code...';

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const detector = ('BarcodeDetector' in window) ? new window.BarcodeDetector({ formats: ['qr_code'] }) : null;

      const scanFrame = async () => {
        if (!qrStream) return;
        if (video.readyState >= 2 && video.videoWidth > 0) {
          try {
            let decoded = null;
            if (detector) {
              const codes = await detector.detect(video);
              if (codes && codes.length > 0) decoded = codes[0].rawValue;
            }
            if (!decoded && typeof window.jsQR === 'function') {
              canvas.width = video.videoWidth;
              canvas.height = video.videoHeight;
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const res = window.jsQR(imgData.data, imgData.width, imgData.height, { inversionAttempts: 'dontInvert' });
              if (res && res.data) decoded = res.data;
            }
            if (decoded) {
              document.getElementById('join-qr-input').value = decoded;
              stopQrScanner();
              document.getElementById('btn-confirm-join-qr').click();
              return;
            }
          } catch {}
        }
        qrRafId = requestAnimationFrame(scanFrame);
      };
      qrRafId = requestAnimationFrame(scanFrame);
    } catch (err) {
      stopQrScanner();
      showToast('!', `Camera error: ${err.message || 'Permission denied'}`);
    }
  }

  document.getElementById('btn-start-qr-scan')?.addEventListener('click', startQrScanner);
  document.getElementById('btn-stop-qr-scan')?.addEventListener('click', stopQrScanner);
  document.querySelector('[data-close="modal-join-pairing"]')?.addEventListener('click', stopQrScanner);

  document.getElementById('btn-join-qr').addEventListener('click', () => {
    document.getElementById('join-qr-input').value = '';
    openModal('modal-join-pairing');
    startQrScanner();
  });
  document.getElementById('btn-confirm-join-qr').addEventListener('click', async () => {
    try {
      stopQrScanner();
      const qr = JSON.parse(document.getElementById('join-qr-input').value.trim());
      await api.joinRemotePairing(qr, window.location.hostname, Number(window.location.port) || 18473);
      closeModal('modal-join-pairing');
      loadDevicesAndSyncView();
    } catch (err) {
      showToast('!', err.message || 'Invalid QR payload');
    }
  });

  document.getElementById('btn-confirm-rename-device').addEventListener('click', async () => {
    const newName = document.getElementById('rename-device-input').value.trim();
    if (!newName || !state.renameTarget) return;
    try {
      if (state.renameTarget.kind === 'self') {
        await api.renameCurrentDevice(newName);
      } else {
        await api.renameDevice(state.renameTarget.id, newName);
      }
      closeModal('modal-rename-device');
      loadDevicesAndSyncView();
    } catch (err) {
      showToast('!', err.message);
    }
  });

  document.getElementById('btn-open-restore').addEventListener('click', () => {
    document.getElementById('restore-preview-box').style.display = 'none';
    document.getElementById('btn-confirm-restore').disabled = true;
    openModal('modal-restore-backup');
  });
  document.getElementById('btn-preview-restore').addEventListener('click', async () => {
    const file = document.getElementById('restore-file-input').files[0];
    const pass = document.getElementById('restore-passphrase').value;
    if (!file || !pass) {
      showToast('!', 'Select a backup file and enter passphrase');
      return;
    }
    try {
      const content = await file.text();
      const prev = await api.previewBackup(content, pass);
      state.pendingRestoreContent = content;
      const box = document.getElementById('restore-preview-box');
      box.style.display = 'block';
      box.innerHTML = `<strong>Verified Backup</strong> (${escapeHtml(formatDate(prev.exported_at))})<br/>Transactions: ${prev.counts.transactions} · Wallets: ${prev.counts.wallets} · Budgets: ${prev.counts.budgets}`;
      document.getElementById('btn-confirm-restore').disabled = false;
    } catch (err) {
      showToast('!', err.message);
    }
  });
  document.getElementById('btn-confirm-restore').addEventListener('click', async () => {
    const pass = document.getElementById('restore-passphrase').value;
    if (!state.pendingRestoreContent || !pass) return;
    try {
      await api.restoreBackup(state.pendingRestoreContent, pass);
      closeModal('modal-restore-backup');
      await loadAllData();
      loadDevicesAndSyncView();
    } catch (err) {
      showToast('!', err.message);
    }
  });
  document.getElementById('btn-create-backup').addEventListener('click', () => openModal('modal-backup'));
  document.getElementById('btn-confirm-backup').addEventListener('click', async () => {
    const pass = document.getElementById('backup-passphrase').value;
    if (!pass || pass.length < 4) {
      showToast('!', 'Passphrase must be at least 4 characters');
      return;
    }
    try {
      await api.createBackup(pass);
      document.getElementById('backup-passphrase').value = '';
      closeModal('modal-backup');
      loadDevicesAndSyncView();
    } catch (err) {
      showToast('!', err.message);
    }
  });

  document.getElementById('btn-export-csv').addEventListener('click', () => {
    window.location.href = '/api/export/csv';
  });

  const csvFileInput = document.getElementById('csv-import-file');
  document.getElementById('btn-import-csv').addEventListener('click', () => csvFileInput.click());
  csvFileInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      await api.importCsv(text);
      await loadAllData();
    } catch (err) {
      showToast('!', err.message);
    } finally {
      e.target.value = '';
    }
  });

  ['search-input', 'filter-type', 'filter-wallet', 'filter-cat', 'filter-from', 'filter-to'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener(id === 'search-input' ? 'input' : 'change', applyFilters);
  });
  document.getElementById('btn-load-more-txns')?.addEventListener('click', async () => {
    try {
      const res = await api.getTransactions({
        search: document.getElementById('search-input').value.trim(),
        type: document.getElementById('filter-type').value,
        wallet: document.getElementById('filter-wallet').value,
        category: document.getElementById('filter-cat').value,
        from: document.getElementById('filter-from').value,
        to: document.getElementById('filter-to').value,
        offset: state.transactions.length,
        limit: 200
      });
      const more = res.transactions || [];
      state.transactions = [...state.transactions, ...more];
      state.totalTransactions = res.total || state.transactions.length;
      renderTransactions();
    } catch (err) {
      showToast('!', err.message);
    }
  });
  document.getElementById('btn-clear-filters').addEventListener('click', () => {
    ['search-input', 'filter-type', 'filter-wallet', 'filter-cat', 'filter-from', 'filter-to'].forEach((id) => {
      document.getElementById(id).value = '';
    });
    applyFilters();
  });

  const cachedSnap = loadSnapshotCache();
  if (cachedSnap) {
    state.summary = cachedSnap.summary || null;
    state.transactions = cachedSnap.transactions || [];
    state.wallets = cachedSnap.wallets || [];
    state.categories = cachedSnap.categories || [];
    state.budgets = cachedSnap.budgets || [];
    state.goals = cachedSnap.goals || [];
    state.debts = cachedSnap.debts || [];
    state.recurring = cachedSnap.recurring || [];
    state.templates = cachedSnap.templates || [];
    renderAllViews();
  }

  syncAndLoad();
  connectSSE();
});
