'use strict';

import { state, escapeHtml, formatINR, formatCompactCurrency, formatDate, showToast, renderIconBadge, renderIconGrid, CURRENCY_META, getCurrencySymbol } from './state.js';
import { api, flushOfflineQueue, getPendingSyncCount, saveSnapshotCache, loadSnapshotCache, resetRemoteCircuitBreaker } from './api.js';
import { handleCalcPress } from './calculator.js';
import { renderCharts } from './charts.js';
import {
  openModal,
  closeModal,
  closeTopModal,
  setTxnType,
  openTxnModal,
  openTxnDetailModal,
  openTemplateModal,
  openGoalFundsModal,
  openDebtPayModal,
  bindModalHandlers,
  getOrderedCategories,
  syncTxnCategoryUI,
  syncTxnWalletUI,
  applyParsedSmsToModal
} from './modals.js';

function isCapacitorNative() {
  return typeof window !== 'undefined' && Boolean(
    window.Capacitor &&
    typeof window.Capacitor.isNativePlatform === 'function' &&
    window.Capacitor.isNativePlatform()
  );
}

function formatOrdinalDay(day) {
  const n = Number(day);
  if (!Number.isFinite(n) || n <= 0) return '';
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  const mod10 = n % 10;
  if (mod10 === 1) return `${n}st`;
  if (mod10 === 2) return `${n}nd`;
  if (mod10 === 3) return `${n}rd`;
  return `${n}th`;
}

const VIEW_TITLES = {
  dashboard: 'Overview',
  transactions: 'Ledger',
  calendar: 'Calendar',
  wallets: 'Wallets',
  'budgets-goals': 'Budgets & Goals',
  'debts-recurring': 'Debts & Recurring',
  devices: 'Settings & Sync'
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
  if (mobTitleEl) mobTitleEl.textContent = VIEW_TITLES[viewName] || 'RupeeTrack';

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
    const [self, devices, conflicts, backups, sessions] = await Promise.all([
      api.getCurrentDevice(),
      api.listDevices(),
      api.listConflicts(),
      api.listBackups(),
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
      const lanIps = Array.isArray(self.lan_ips) ? self.lan_ips.filter(Boolean) : [];
      const portStr = self.port ? `:${self.port}` : '';
      const addrLabel = lanIps.length > 0 ? ` · ${lanIps.map((ip) => `${ip}${portStr}`).join(', ')}` : '';
      selfCard.className = 'settings-list compact-list';
      selfCard.innerHTML = `
        <div class="settings-row" style="cursor:default;">
          <div style="display:flex; align-items:center; gap:10px; min-width:0;">
            ${renderIconBadge(self.platform === 'Android' ? 'smartphone' : 'landmark', '#3b92ff', 30)}
            <div class="settings-row-text" style="min-width:0;">
              <span class="settings-row-title">${escapeHtml(self.device_name)}</span>
              <span class="settings-row-sub">${escapeHtml(self.platform)} · This device${escapeHtml(addrLabel)}</span>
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
      devList.className = 'settings-list compact-list';
      devList.innerHTML = devices.length === 0
        ? '<div class="settings-row" style="cursor:default;"><span class="settings-row-sub">No paired devices yet. Tap Find Nearby Devices to discover devices on your Wi-Fi.</span></div>'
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
        try {
          await api.pauseDevice(b.dataset.id);
          loadDevicesAndSyncView();
        } catch (err) { showToast('!', err.message); }
      }));
      devList.querySelectorAll('.btn-dev-resume').forEach((b) => b.addEventListener('click', async () => {
        try {
          await api.resumeDevice(b.dataset.id);
          loadDevicesAndSyncView();
        } catch (err) { showToast('!', err.message); }
      }));
      devList.querySelectorAll('.btn-dev-revoke').forEach((b) => b.addEventListener('click', async () => {
        try {
          await api.revokeDevice(b.dataset.id);
          loadDevicesAndSyncView();
        } catch (err) { showToast('!', err.message); }
      }));
      devList.querySelectorAll('.btn-dev-delete').forEach((b) => b.addEventListener('click', async () => {
        try {
          await api.deleteDevice(b.dataset.id);
          loadDevicesAndSyncView();
        } catch (err) { showToast('!', err.message); }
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
        try {
          await api.resolveConflict(b.dataset.id, { choice: b.dataset.choice });
          loadAllData();
          loadDevicesAndSyncView();
        } catch (err) { showToast('!', err.message); }
      }));
    }

    const bkpList = document.getElementById('backups-list');
    if (bkpList) {
      bkpList.innerHTML = backups.length === 0
        ? '<span style="color:var(--text-dim); font-size:13px;">No backups created yet.</span>'
        : backups.map((bk) => `
          <div class="txn-item">
            <div class="txn-info">
              <div class="txn-memo">${escapeHtml(String(bk.file_path || '').split(/[\\/]/).pop() || 'Backup')}</div>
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
    const ins = state.summary.insights || {};
    const inc = Number(state.summary.totalIncome || 0);
    const exp = Number(state.summary.totalExpense || 0);
    const savingsRate = ins.savingsRatePct !== undefined && ins.savingsRatePct !== null
      ? ins.savingsRatePct
      : (inc > 0 ? Math.round(((inc - exp) / inc) * 100) : 0);
    const topCat = (state.summary.byCategory || [])[0];
    const pills = [];

    if (ins.expenseDeltaPct !== undefined && ins.expenseDeltaPct !== null) {
      const cls = ins.expenseDeltaPct > 0 ? 'up' : ins.expenseDeltaPct < 0 ? 'down' : '';
      const sign = ins.expenseDeltaPct > 0 ? '+' : '';
      pills.push(`<span class="insight-pill ${cls}">MoM Spend: <strong class="tabular">${sign}${ins.expenseDeltaPct}%</strong> (${sign}${formatINR(ins.expenseDelta || 0)})</span>`);
    }
    if (ins.dailyBurnRate > 0) {
      pills.push(`<span class="insight-pill">Burn Rate: <strong class="tabular">${formatINR(ins.dailyBurnRate)}/day</strong> · Est. ${formatINR(ins.projectedMonthExpense || 0)}/mo</span>`);
    }
    pills.push(`<span class="insight-pill">Savings Rate: <strong class="tabular">${savingsRate}%</strong></span>`);
    if (topCat) {
      pills.push(`<span class="insight-pill">Top: <strong>${escapeHtml(topCat.category)}</strong> (${formatINR(topCat.total)})</span>`);
    }
    const topMover = (ins.topMovers || [])[0];
    if (topMover && topMover.deltaPct !== null) {
      const sign = topMover.delta > 0 ? '+' : '';
      pills.push(`<span class="insight-pill ${topMover.delta > 0 ? 'up' : 'down'}">${escapeHtml(topMover.category)}: <strong>${sign}${topMover.deltaPct}%</strong> vs last mo</span>`);
    }
    strip.innerHTML = pills.join('');
  }

  const upPanel = document.getElementById('upcoming-bills-panel');
  const upList = document.getElementById('upcoming-bills-list');
  const upcoming = state.summary.upcomingBills || [];
  if (upPanel && upList) {
    upPanel.style.display = upcoming.length > 0 ? 'block' : 'none';
    upList.innerHTML = upcoming.map((b) => {
      const dueLabel = b.overdue
        ? `Overdue (${Math.abs(b.days_until)}d)`
        : b.days_until === 0
          ? 'Due today'
          : `Due in ${b.days_until}d`;
      return `
        <div class="txn-item">
          <div class="txn-left">
            <div class="txn-icon ${escapeHtml(b.type)}">${SVG_ICONS.Recurring}</div>
            <div class="txn-info">
              <div class="txn-memo">${escapeHtml(b.name)}${b.auto_post ? ' <span class="txn-badge">Auto</span>' : ''}</div>
              <div class="txn-meta">
                <span class="txn-badge" style="color:${b.overdue ? 'var(--expense)' : 'inherit'};">${dueLabel}</span>
                <span>${escapeHtml(b.next_run_date)} · ${escapeHtml(b.wallet)}</span>
              </div>
            </div>
          </div>
          <div class="txn-right">
            <div class="txn-amount ${escapeHtml(b.type)}">${b.type === 'Expense' ? '-' : '+'}${formatINR(b.amount)}</div>
            <button type="button" class="btn btn-primary btn-sm btn-upcoming-log" data-id="${b.id}">Log Now</button>
          </div>
        </div>
      `;
    }).join('');
    upList.querySelectorAll('.btn-upcoming-log').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await api.executeRecurring(Number(btn.dataset.id));
          await loadAllData();
        } catch (err) {
          showToast('!', err.message);
        }
      });
    });
  }
}

function renderWallets() {
  const mask = (v) => (state.hideBalances ? `${getCurrencySymbol()} ••••••` : formatINR(v));
  const activeWallets = state.wallets.filter((w) => !w.archived);
  const totalWalletBal = activeWallets.filter((w) => !w.exclude_from_total).reduce((sum, w) => sum + Number(w.current_balance || 0), 0);
  const heroEl = document.getElementById('wallet-hero-balance');
  if (heroEl) heroEl.textContent = mask(totalWalletBal);

  const html = activeWallets
    .map((w) => {
      const limit = Number(w.credit_limit || 0);
      let ccBlock = '';
      if (limit > 0) {
        const used = Math.max(0, -Number(w.current_balance || 0));
        const pct = Math.min(100, Math.round((used / limit) * 1000) / 10);
        const barCls = pct >= 80 ? 'danger' : pct >= 50 ? 'warn' : '';
        const cycleParts = [];
        if (w.billing_day) cycleParts.push(`Bill ${formatOrdinalDay(w.billing_day)}`);
        if (w.due_day) cycleParts.push(`Due ${formatOrdinalDay(w.due_day)}`);
        const cycleInfo = cycleParts.join(' · ');
        ccBlock = `
          <div class="cc-util-wrap">
            <div class="cc-util-meta tabular"><span>Limit ${mask(limit)} (${pct}%)</span><span>${escapeHtml(cycleInfo)}</span></div>
            <div class="cc-util-track"><div class="cc-util-fill ${barCls}" style="width:${pct}%;"></div></div>
          </div>
        `;
      }
      return `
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
        ${ccBlock}
      </div>
    `;
    })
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

let undoTxnSnapshot = null;
let undoTimer = null;

function showUndoDelete(txn) {
  if (!txn) return;
  undoTxnSnapshot = {
    date: txn.date,
    type: txn.type,
    category: txn.category,
    amount: txn.amount,
    currency: txn.currency || state.currency || 'INR',
    memo: txn.memo || '',
    notes: txn.notes || '',
    fee: txn.fee || 0,
    wallet: txn.wallet,
    transfer_wallet: txn.transfer_wallet || null
  };
  const bar = document.getElementById('undo-snackbar');
  const msg = document.getElementById('undo-snackbar-msg');
  if (msg) msg.textContent = `Deleted ${formatINR(txn.amount)} (${txn.category || txn.type})`;
  if (bar) bar.classList.add('show');
  if (undoTimer) clearTimeout(undoTimer);
  undoTimer = setTimeout(() => {
    bar?.classList.remove('show');
    undoTxnSnapshot = null;
  }, 5500);
}
window.__showUndoDelete = showUndoDelete;

function updateBulkBarUI() {
  const bar = document.getElementById('ledger-bulk-bar');
  const countEl = document.getElementById('bulk-selected-count');
  const selAllBtn = document.getElementById('btn-bulk-select-all');
  const selectedCount = (state.selectedTxnIds && state.selectedTxnIds.size) || 0;
  if (bar) bar.classList.toggle('open', Boolean(state.bulkMode));
  if (countEl) countEl.textContent = `${selectedCount} selected`;
  if (selAllBtn) {
    const allSelected = state.transactions.length > 0 && selectedCount >= state.transactions.length;
    selAllBtn.textContent = allSelected ? 'Deselect All' : 'Select All';
  }
}

function renderTxnRow(t, allowBulk = false, readOnly = false) {
  const sign = t.type === 'Expense' ? '-' : t.type === 'Income' ? '+' : '';
  const icon = SVG_ICONS[t.type] || SVG_ICONS.Expense;
  const subText =
    t.type === 'Transfer'
      ? `${escapeHtml(t.wallet)} → ${escapeHtml(t.transfer_wallet || 'Target')}`
      : `${escapeHtml(t.wallet)} · ${escapeHtml(t.category)}`;
  const checked = allowBulk && state.bulkMode && state.selectedTxnIds?.has(t.id) ? 'checked' : '';
  const chkHtml = allowBulk && state.bulkMode
    ? `<input type="checkbox" class="txn-select-chk" data-select-id="${t.id}" ${checked} />`
    : '';
  const actionsHtml = readOnly
    ? ''
    : `<div class="txn-actions">
          <button class="btn-icon-sm btn-edit-txn" title="Edit" data-id="${t.id}">${SVG_ICONS.Edit}</button>
          <button class="btn-icon-sm btn-del-txn" title="Delete" data-id="${t.id}">${SVG_ICONS.Trash}</button>
        </div>`;

  return `
    <div class="txn-item" data-txn-id="${t.id}">
      <div class="txn-left">
        ${chkHtml}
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
        ${actionsHtml}
      </div>
    </div>
  `;
}

function renderTransactionList(txns, grouped = false, allowBulk = false, readOnly = false) {
  if (!txns || txns.length === 0) {
    return '<div class="empty-state-compact"><strong>No entries found</strong><span>Use "+ New Entry" or quick presets above to record activity.</span></div>';
  }
  if (!grouped) {
    return txns.map((t) => renderTxnRow(t, allowBulk, readOnly)).join('');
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
          ${items.map((t) => renderTxnRow(t, allowBulk, readOnly)).join('')}
        </div>
      `;
    })
    .join('');
}

function bindTxnRowActions(container) {
  container.querySelectorAll('.txn-select-chk').forEach((chk) => {
    chk.addEventListener('change', () => {
      if (!state.selectedTxnIds) state.selectedTxnIds = new Set();
      const id = Number(chk.dataset.selectId);
      if (chk.checked) state.selectedTxnIds.add(id);
      else state.selectedTxnIds.delete(id);
      updateBulkBarUI();
    });
  });
  container.querySelectorAll('.txn-item[data-txn-id]').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('.btn-edit-txn, .btn-del-txn, .txn-select-chk')) return;
      if (state.bulkMode && container.id === 'all-txn-list') {
        const chk = row.querySelector('.txn-select-chk');
        if (chk) { chk.checked = !chk.checked; chk.dispatchEvent(new Event('change')); }
        return;
      }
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
        const id = Number(btn.dataset.id);
        const existing = state.transactions.find((t) => t.id === id);
        await api.deleteTransaction(id);
        if (existing) showUndoDelete(existing);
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
  recentEl.innerHTML = renderTransactionList(state.transactions.slice(0, 6), false, false);
  allEl.innerHTML = renderTransactionList(state.transactions, true, true);
  bindTxnRowActions(recentEl);
  bindTxnRowActions(allEl);
  updateBulkBarUI();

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

function renderCalendarDayPanel(byDay) {
  const dayPanel = document.getElementById('calendar-day-panel');
  const dayTitle = document.getElementById('calendar-day-title');
  const dayMeta = document.getElementById('calendar-day-meta');
  const daySummary = document.getElementById('calendar-day-summary');
  const dayList = document.getElementById('calendar-day-txns');
  if (!dayPanel || !dayTitle || !dayList || !state.calSelectedDay) return;

  const dayInfo = byDay.get(state.calSelectedDay) || { inc: 0, exp: 0, xfer: 0, items: [] };
  const dateObj = new Date(`${state.calSelectedDay}T00:00:00`);
  const formattedDay = dateObj.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });

  dayPanel.style.display = 'flex';
  dayTitle.textContent = formattedDay;
  if (dayMeta) {
    const count = dayInfo.items.length;
    dayMeta.textContent = count === 0
      ? 'No activity logged'
      : `${count} ${count === 1 ? 'transaction' : 'transactions'}`;
  }
  if (daySummary) {
    if (dayInfo.items.length > 0) {
      const net = dayInfo.inc - dayInfo.exp;
      daySummary.style.display = 'grid';
      daySummary.innerHTML = `
        <div class="cal-day-sum-col"><span class="summary-strip-label">Income</span><span class="summary-strip-val income tabular">+${formatINR(dayInfo.inc)}</span></div>
        <div class="cal-day-sum-col"><span class="summary-strip-label">Expense</span><span class="summary-strip-val expense tabular">-${formatINR(dayInfo.exp)}</span></div>
        <div class="cal-day-sum-col"><span class="summary-strip-label">Day Net</span><span class="summary-strip-val tabular ${net > 0 ? 'income' : (net < 0 ? 'expense' : '')}">${net >= 0 ? '+' : '-'}${formatINR(Math.abs(net))}</span></div>
      `;
    } else {
      daySummary.style.display = 'none';
      daySummary.innerHTML = '';
    }
  }

  if (dayInfo.items.length === 0) {
    dayList.innerHTML = `
      <div class="cal-empty-day">
        <div style="font-weight:700; color:var(--text-muted);">Nothing logged on ${escapeHtml(formattedDay)}</div>
        <div style="font-size:12px;">Use "+ Add Entry" above to record an expense, income, or transfer for this date.</div>
      </div>
    `;
  } else {
    dayList.innerHTML = renderTransactionList(dayInfo.items, false);
    bindTxnRowActions(dayList);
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
  if (labelEl) {
    labelEl.textContent = new Date(y, m, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  }

  const monthPrefix = `${y}-${String(m + 1).padStart(2, '0')}`;
  const monthTxns = (state.transactions || []).filter((t) => String(t.date || '').startsWith(monthPrefix));
  const mInc = monthTxns.filter((t) => t.type === 'Income').reduce((s, t) => s + Number(t.amount || 0), 0);
  const mExp = monthTxns.filter((t) => t.type === 'Expense').reduce((s, t) => s + Number(t.amount || 0), 0);
  const mNet = mInc - mExp;
  const cInc = document.getElementById('cal-income');
  const cExp = document.getElementById('cal-expense');
  const cTot = document.getElementById('cal-total');
  if (cInc) cInc.textContent = formatINR(mInc);
  if (cExp) cExp.textContent = formatINR(mExp);
  if (cTot) {
    cTot.textContent = formatINR(mNet);
    cTot.classList.toggle('income', mNet > 0);
    cTot.classList.toggle('expense', mNet < 0);
  }

  const byDay = new Map();
  monthTxns.forEach((t) => {
    const dKey = String(t.date || '').slice(0, 10);
    if (!byDay.has(dKey)) byDay.set(dKey, { inc: 0, exp: 0, xfer: 0, items: [] });
    const entry = byDay.get(dKey);
    if (t.type === 'Income') entry.inc += Number(t.amount || 0);
    else if (t.type === 'Expense') entry.exp += Number(t.amount || 0);
    else if (t.type === 'Transfer') entry.xfer += 1;
    entry.items.push(t);
  });

  const activeBadge = document.getElementById('cal-active-days');
  if (activeBadge) {
    activeBadge.textContent = `${byDay.size} active ${byDay.size === 1 ? 'day' : 'days'}`;
  }

  const firstDay = new Date(y, m, 1).getDay();
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const prevMonthLastDate = new Date(y, m, 0).getDate();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  if (!state.calSelectedDay || !state.calSelectedDay.startsWith(monthPrefix)) {
    if (todayStr.startsWith(monthPrefix)) {
      state.calSelectedDay = todayStr;
    } else if (byDay.size > 0) {
      state.calSelectedDay = Array.from(byDay.keys()).sort().pop();
    } else {
      state.calSelectedDay = `${monthPrefix}-01`;
    }
  }

  const isCompactPhone = window.innerWidth <= 640;
  const compactThreshold = isCompactPhone ? 1000 : 10000;
  const sym = getCurrencySymbol();
  const fmtCell = (amt) => {
    const txt = formatCompactCurrency(amt, compactThreshold);
    return isCompactPhone ? txt.replace(sym, '') : txt;
  };
  const cells = [];

  for (let i = firstDay - 1; i >= 0; i -= 1) {
    const prevDay = prevMonthLastDate - i;
    const prevDate = new Date(y, m - 1, prevDay);
    const prevStr = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}-${String(prevDay).padStart(2, '0')}`;
    cells.push(`
      <button type="button" class="cal-cell other-month" data-jump-month="-1" data-jump-day="${prevStr}">
        <div class="cal-cell-top"><span class="cal-day-num">${prevDay}</span></div>
      </button>
    `);
  }

  for (let d = 1; d <= daysInMonth; d += 1) {
    const dStr = `${monthPrefix}-${String(d).padStart(2, '0')}`;
    const dow = (firstDay + d - 1) % 7;
    const info = byDay.get(dStr);
    const hasActivity = Boolean(info && info.items.length > 0);
    const cls = [
      'cal-cell',
      dow === 0 ? 'sun-col weekend' : (dow === 6 ? 'weekend' : ''),
      hasActivity ? 'has-activity' : '',
      dStr === todayStr ? 'today' : '',
      state.calSelectedDay === dStr ? 'selected' : ''
    ].filter(Boolean).join(' ');

    const dotsHtml = hasActivity
      ? `<span class="cal-flow-dots">${info.inc > 0 ? '<i class="cal-dot inc"></i>' : ''}${info.exp > 0 ? '<i class="cal-dot exp"></i>' : ''}${info.xfer > 0 ? '<i class="cal-dot xfer"></i>' : ''}</span>`
      : '';

    cells.push(`
      <button type="button" class="${cls}" data-day="${dStr}">
        <div class="cal-cell-top">
          <span class="cal-day-num">${d}</span>
          ${dotsHtml}
          ${hasActivity ? `<span class="cal-day-count" title="${info.items.length} transaction(s)">${info.items.length}</span>` : ''}
        </div>
        <div class="cal-cell-amounts">
          ${info && info.inc > 0 ? `<span class="cal-day-inc" title="Income +${formatINR(info.inc)}">+${fmtCell(info.inc)}</span>` : ''}
          ${info && info.exp > 0 ? `<span class="cal-day-exp" title="Expense -${formatINR(info.exp)}">-${fmtCell(info.exp)}</span>` : ''}
          ${info && info.xfer > 0 && info.inc === 0 && info.exp === 0 ? `<span class="cal-day-xfer" title="${info.xfer} transfer(s)">⇄${info.xfer}</span>` : ''}
        </div>
      </button>
    `);
  }

  // Trailing next-month days to complete final 7-column row
  const remainder = (firstDay + daysInMonth) % 7;
  const trailingCount = remainder === 0 ? 0 : 7 - remainder;
  for (let d = 1; d <= trailingCount; d += 1) {
    const nextDate = new Date(y, m + 1, d);
    const nextStr = `${nextDate.getFullYear()}-${String(nextDate.getMonth() + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    cells.push(`
      <button type="button" class="cal-cell other-month" data-jump-month="1" data-jump-day="${nextStr}">
        <div class="cal-cell-top"><span class="cal-day-num">${d}</span></div>
      </button>
    `);
  }

  grid.innerHTML = cells.join('');

  grid.querySelectorAll('.cal-cell[data-day]').forEach((cell) => {
    cell.addEventListener('click', () => {
      state.calSelectedDay = cell.dataset.day;
      renderCalendar();
    });
  });

  grid.querySelectorAll('.cal-cell[data-jump-month]').forEach((cell) => {
    cell.addEventListener('click', () => {
      const delta = Number(cell.dataset.jumpMonth);
      state.calSelectedDay = cell.dataset.jumpDay;
      state.calMonth += delta;
      if (state.calMonth < 0) { state.calMonth = 11; state.calYear -= 1; }
      if (state.calMonth > 11) { state.calMonth = 0; state.calYear += 1; }
      renderCalendar();
    });
  });

  renderCalendarDayPanel(byDay);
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
    container.innerHTML = '<div class="empty-state-compact"><strong>No monthly budgets yet</strong><span>Tap "+ Set Budget" to cap spending per category.</span></div>';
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
      const pctColor = b.percentage > 100 ? 'var(--expense)' : 'var(--text-muted)';
      const dailyText = b.spent > b.monthly_limit
        ? `Over by ${formatINR(b.spent - b.monthly_limit)}`
        : `${formatINR(dailyAllowance)}/day left (${daysLeft}d)`;
      return `
        <div class="budget-card" data-budget-cat="${escapeHtml(b.category)}">
          <div class="budget-card-head">
            <span class="budget-card-title">${escapeHtml(b.category)}</span>
            <div class="budget-card-right">
              <span class="tabular" style="color:${pctColor};">${b.percentage}%</span>
              <button class="btn-icon-sm btn-del-budget" data-id="${b.id}" title="Delete Budget">${SVG_ICONS.Trash}</button>
            </div>
          </div>
          <div class="progress-bar-bg">
            <div class="progress-bar-fill ${statusClass}" style="width:${Math.min(100, b.percentage)}%;"></div>
          </div>
          <div class="budget-card-meta tabular">
            <span>Spent ${formatINR(b.spent)} / ${formatINR(b.monthly_limit)}</span>
            <span>${dailyText}</span>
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
      try {
        await api.deleteBudget(Number(btn.dataset.id));
        await loadAllData();
      } catch (err) { showToast('!', err.message); }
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
      try {
        await api.deleteGoal(Number(btn.dataset.id));
        await loadAllData();
      } catch (err) { showToast('!', err.message); }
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
      try {
        await api.deleteDebt(Number(btn.dataset.id));
        await loadAllData();
      } catch (err) { showToast('!', err.message); }
    });
  });
}

function renderRecurring() {
  const container = document.getElementById('recurring-container');
  if (state.recurring.length === 0) {
    container.innerHTML = '<div class="empty-state-compact"><strong>No recurring schedules</strong><span>Automate monthly rent, subscriptions, or salary entries.</span></div>';
    return;
  }
  container.innerHTML = state.recurring
    .map((r) => `
      <div class="rec-item">
        <div class="rec-top-row">
          <div class="txn-left">
            <div class="txn-icon ${escapeHtml(r.type)}">${SVG_ICONS.Recurring}</div>
            <div class="txn-info">
              <div class="txn-memo">${escapeHtml(r.name)}${r.auto_post ? ' <span class="txn-badge">Auto</span>' : ''}</div>
              <div class="txn-meta">
                <span class="txn-badge">${escapeHtml(r.frequency)}</span>
                <span>Next: ${escapeHtml(r.next_run_date)}</span>
                <span>${escapeHtml(r.wallet)}</span>
              </div>
            </div>
          </div>
          <div class="txn-amount ${escapeHtml(r.type)}">${r.type === 'Expense' ? '-' : '+'}${formatINR(r.amount)}</div>
        </div>
        <div class="rec-actions">
          <button class="btn btn-secondary btn-sm btn-autopost-rec" data-id="${r.id}" data-active="${r.active ? 1 : 0}" data-auto="${r.auto_post ? 1 : 0}">${r.auto_post ? 'Auto: On' : 'Auto: Off'}</button>
          <button class="btn btn-secondary btn-sm btn-toggle-rec" data-id="${r.id}" data-active="${r.active ? 1 : 0}">${r.active ? 'Pause' : 'Resume'}</button>
          <button class="btn btn-primary btn-sm btn-exec-rec" data-id="${r.id}">Execute</button>
          <button class="btn-icon-sm btn-del-rec" data-id="${r.id}" title="Delete">${SVG_ICONS.Trash}</button>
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
  container.querySelectorAll('.btn-autopost-rec').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const active = btn.dataset.active === '1';
        const nextAuto = btn.dataset.auto !== '1';
        await api.toggleRecurring(Number(btn.dataset.id), active, nextAuto);
        await loadAllData();
      } catch (err) { showToast('!', err.message); }
    });
  });
  container.querySelectorAll('.btn-toggle-rec').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const nextActive = btn.dataset.active !== '1';
        await api.toggleRecurring(Number(btn.dataset.id), nextActive);
        await loadAllData();
      } catch (err) { showToast('!', err.message); }
    });
  });
  container.querySelectorAll('.btn-del-rec').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api.deleteRecurring(Number(btn.dataset.id));
        await loadAllData();
      } catch (err) { showToast('!', err.message); }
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

  const tagOpts = (state.tags || []).map((t) => `<option value="${escapeHtml(t.name)}">#${escapeHtml(t.name)}</option>`).join('');
  ['filter-tag', 'analytics-tag-filter'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    const prev = el.value;
    el.innerHTML = '<option value="">All Tags</option>' + tagOpts;
    if (prev && (state.tags || []).some((t) => t.name === prev)) el.value = prev;
  });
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
      try {
        await api.deleteTag(Number(btn.dataset.id));
        await loadAllData();
      } catch (err) { showToast('!', err.message); }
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
      tag: document.getElementById('filter-tag')?.value || '',
      from: document.getElementById('filter-from').value,
      to: document.getElementById('filter-to').value,
      limit: 200
    });
    state.transactions = res.transactions || [];
    state.totalTransactions = res.total || state.transactions.length;
    state.selectedTxnIds = new Set();
    renderTransactions();
  } catch (err) {
    showToast('!', err.message);
  }
}

function getAnalyticsFilterParams() {
  const yearKey = document.getElementById('analytics-year-select')?.value || '';
  const tag = document.getElementById('analytics-tag-filter')?.value || '';
  if (yearKey) {
    if (/^FY\d{4}-\d{2}$/i.test(yearKey)) {
      const startY = parseInt(yearKey.slice(2, 6), 10);
      return { from: `${startY}-04-01`, to: `${startY + 1}-03-31`, tag };
    }
    if (/^\d{4}$/.test(yearKey)) {
      return { from: `${yearKey}-01-01`, to: `${yearKey}-12-31`, tag };
    }
  }
  const range = state.analyticsRange || 'all';
  const now = new Date();
  const fmt = (d) => d.toISOString().slice(0, 10);
  let from = '';
  let to = '';
  if (range === '7d') {
    from = fmt(new Date(now.getTime() - 6 * 86400000));
    to = fmt(now);
  } else if (range === '30d') {
    from = fmt(new Date(now.getTime() - 29 * 86400000));
    to = fmt(now);
  } else if (range === 'month') {
    from = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    to = fmt(now);
  } else if (range === 'fy') {
    const fyStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
    from = `${fyStartYear}-04-01`;
    to = `${fyStartYear + 1}-03-31`;
  }
  return { from, to, tag };
}

async function populateYearDropdown() {
  const sel = document.getElementById('analytics-year-select');
  if (!sel) return;
  try {
    const mode = state.yearMode || localStorage.getItem('mm_year_mode') || 'calendar';
    const years = await api.listYears(mode);
    state.years = Array.isArray(years) ? years : [];
    const activeYears = state.years.filter((y) => y.status === 'Active');
    const prev = sel.value;
    sel.innerHTML = '<option value="">All Years</option>' + activeYears
      .map((y) => `<option value="${escapeHtml(y.periodKey)}">${escapeHtml(y.label)}</option>`)
      .join('');
    if (prev && activeYears.some((y) => y.periodKey === prev)) sel.value = prev;
  } catch (_) {}
}

async function renderYearlyManager() {
  const list = document.getElementById('yearly-books-list');
  if (!list) return;
  const mode = state.yearMode || localStorage.getItem('mm_year_mode') || 'calendar';
  document.querySelectorAll('#yearly-mode-tabs [data-year-mode]').forEach((b) => {
    b.classList.toggle('active', b.dataset.yearMode === mode);
  });
  list.innerHTML = '<div style="padding:16px; text-align:center; color:var(--text-dim); font-size:13px;">Loading yearly books…</div>';
  try {
    const years = await api.listYears(mode);
    state.years = Array.isArray(years) ? years : [];
    if (state.years.length === 0) {
      list.innerHTML = '<div style="padding:16px; text-align:center; color:var(--text-dim); font-size:13px;">No yearly records yet.</div>';
      return;
    }
    list.innerHTML = state.years.map((y) => {
      const isClosed = y.status === 'Closed';
      return `
        <div class="txn-item" style="flex-direction:column; align-items:stretch; gap:8px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <div>
              <div class="txn-memo">${escapeHtml(y.label)} <span class="txn-badge" style="color:${isClosed ? 'var(--income)' : 'var(--accent)'};">${isClosed ? 'Closed & Backed Up' : 'Active'}</span></div>
              <div class="txn-meta">${y.transactionCount} transactions · ${escapeHtml(y.startDate)} → ${escapeHtml(y.endDate)}</div>
            </div>
            <div class="tabular" style="text-align:right; font-size:12.5px;">
              <div style="color:var(--income);">+${formatINR(y.totalIncome)}</div>
              <div style="color:var(--expense);">-${formatINR(y.totalExpense)}</div>
              <div style="font-weight:700;">Net ${formatINR(y.netSavings)}</div>
            </div>
          </div>
          ${y.backupFilePath ? `<div style="font-size:11px; color:var(--text-dim); word-break:break-all;">Archive: ${escapeHtml(y.backupFilePath)}</div>` : ''}
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button type="button" class="btn btn-secondary btn-sm btn-year-view" data-key="${escapeHtml(y.periodKey)}">${isClosed ? 'View Archive' : 'View'}</button>
            <button type="button" class="btn btn-secondary btn-sm btn-year-csv" data-key="${escapeHtml(y.periodKey)}">Export CSV</button>
            ${!isClosed ? `<button type="button" class="btn btn-secondary btn-sm btn-year-backup" data-key="${escapeHtml(y.periodKey)}">Backup Year</button>` : ''}
            ${!isClosed && y.transactionCount > 0 ? `<button type="button" class="btn btn-primary btn-sm btn-year-close" data-key="${escapeHtml(y.periodKey)}">Close &amp; Roll Over</button>` : ''}
            ${isClosed ? `<button type="button" class="btn btn-secondary btn-sm btn-year-restore" data-key="${escapeHtml(y.periodKey)}">Restore to Active</button>` : ''}
          </div>
        </div>
      `;
    }).join('');

    list.querySelectorAll('.btn-year-view').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const res = await api.getYearTransactions(btn.dataset.key, mode);
          const isClosed = res.status === 'Closed';
          document.getElementById('mod-detail-title').textContent = `${res.periodKey} (${res.status})`;
          document.getElementById('mod-detail-summary').innerHTML = `<div style="font-size:13px; color:var(--text-dim);">${res.transactions.length} transaction(s) in ${escapeHtml(res.periodKey)}${isClosed ? ' · Read-only archive' : ''}</div>`;
          const detList = document.getElementById('mod-detail-txns');
          detList.innerHTML = renderTransactionList(res.transactions, true, false, isClosed);
          if (!isClosed) bindTxnRowActions(detList);
          openModal('modal-module-detail');
        } catch (err) { showToast('!', err.message); }
      });
    });
    list.querySelectorAll('.btn-year-csv').forEach((btn) => {
      btn.addEventListener('click', () => {
        window.location.href = `/api/years/${encodeURIComponent(btn.dataset.key)}/export/csv?mode=${encodeURIComponent(mode)}`;
      });
    });
    list.querySelectorAll('.btn-year-backup').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const res = await api.backupYear(btn.dataset.key, { mode });
          showToast('✓', `Backed up ${res.periodKey} (.mmbak + .csv)`);
          await renderYearlyManager();
        } catch (err) { showToast('!', err.message); }
      });
    });
    list.querySelectorAll('.btn-year-close').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const pk = btn.dataset.key;
        if (btn.dataset.confirming !== '1') {
          btn.dataset.confirming = '1';
          btn.textContent = `Confirm Close ${pk}?`;
          setTimeout(() => { btn.dataset.confirming = '0'; btn.textContent = 'Close & Roll Over'; }, 5000);
          return;
        }
        try {
          const res = await api.closeYear(pk, { mode });
          showToast('✓', `Closed ${res.periodKey} (${res.archivedCount} txns archived & backed up)`);
          await loadAllData();
          await renderYearlyManager();
        } catch (err) { showToast('!', err.message); }
      });
    });
    list.querySelectorAll('.btn-year-restore').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const res = await api.restoreYear(btn.dataset.key);
          showToast('✓', `Restored ${res.restoredCount} transactions from ${res.periodKey}`);
          await loadAllData();
          await renderYearlyManager();
        } catch (err) { showToast('!', err.message); }
      });
    });
  } catch (err) {
    list.innerHTML = `<div style="padding:16px; color:var(--expense); font-size:13px;">${escapeHtml(err.message)}</div>`;
  }
}

async function refreshAnalyticsSummary() {
  try {
    state.summary = await api.getSummary(getAnalyticsFilterParams());
    renderSummary();
    renderCharts();
  } catch (err) {
    showToast('!', err.message);
  }
}

async function syncAndLoad() {
  if (navigator.onLine && getPendingSyncCount() > 0) {
    state.isSyncing = true;
    updateSyncBadge();
    await flushOfflineQueue();
    state.isSyncing = false;
  }
  await loadAllData();
}

async function loadAllData() {
  try {
    const [summary, txnRes, wallets, categories, budgets, goals, debts, recurring, templates, openConflicts, tags] = await Promise.all([
      api.getSummary(getAnalyticsFilterParams()),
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
    populateYearDropdown();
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

let liveSyncLabelTimer = null;
function showLiveSyncStatus(text) {
  const pill = document.getElementById('btn-sync-pill');
  const label = document.getElementById('sync-status');
  if (!pill || !label) return;
  pill.className = 'sync-pill online syncing-live';
  label.textContent = text;
  if (liveSyncLabelTimer) clearTimeout(liveSyncLabelTimer);
  liveSyncLabelTimer = setTimeout(() => {
    pill.classList.remove('syncing-live');
    updateSyncBadge();
  }, 5000);
}

function connectSSE() {
  const evtSource = new EventSource('/api/events');
  evtSource.addEventListener('update', (e) => {
    try {
      const msg = JSON.parse(e.data || '{}');
      if (msg.event === 'sync_completed' || msg.event === 'sync_applied') {
        const d = msg.data || {};
        const total = Number(d.pulled || 0) + Number(d.pushed || 0) + Number(d.applied || 0);
        const peer = d.peer_name ? ` · ${d.peer_name}` : '';
        showLiveSyncStatus(total > 0 ? `Synced +${total}${peer}` : `Synced${peer}`);
      } else if (msg.event === 'pairing_request' && msg.data) {
        if (typeof window.__onIncomingPairRequest === 'function') {
          window.__onIncomingPairRequest(msg.data);
        }
        return;
      } else if ((msg.event === 'pairing_approved' || msg.event === 'pairing_rejected' || msg.event === 'pairing_updated' || msg.event === 'pairing_completed') && msg.data) {
        if (typeof window.__onOutgoingPairEvent === 'function') {
          window.__onOutgoingPairEvent(msg.event, msg.data);
        }
        if (typeof window.__onIncomingPairEvent === 'function') {
          window.__onIncomingPairEvent(msg.event, msg.data);
        }
      }
    } catch (_) {}
    loadAllData();
  });
  evtSource.onopen = () => {
    syncAndLoad();
    api.listPendingPairingRequests().then((reqs) => {
      if (Array.isArray(reqs) && reqs.length > 0 && typeof window.__onIncomingPairRequest === 'function') {
        window.__onIncomingPairRequest(reqs[0]);
      }
    }).catch(() => {});
  };
  evtSource.onerror = () => {
    updateSyncBadge();
  };
}

function initTheme() {
  const saved = localStorage.getItem('mm_theme') || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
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
  document.getElementById('cal-month-label')?.addEventListener('click', () => {
    const now = new Date();
    const curY = state.calYear !== undefined ? state.calYear : now.getFullYear();
    const curM = state.calMonth !== undefined ? state.calMonth : now.getMonth();
    const options = [];
    for (let offset = -6; offset <= 5; offset += 1) {
      const d = new Date(curY, curM + offset, 1);
      options.push({
        value: `${d.getFullYear()}-${d.getMonth()}`,
        label: d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
      });
    }
    openOptionPicker({
      title: 'Jump to Month',
      selected: `${curY}-${curM}`,
      options,
      onSelect: (val) => {
        const [yy, mm] = val.split('-').map(Number);
        if (Number.isFinite(yy) && Number.isFinite(mm)) {
          state.calYear = yy;
          state.calMonth = mm;
          renderCalendar();
        }
      }
    });
  });
  document.getElementById('cal-today-btn')?.addEventListener('click', () => {
    const now = new Date();
    state.calYear = now.getFullYear();
    state.calMonth = now.getMonth();
    state.calSelectedDay = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    renderCalendar();
  });
  document.getElementById('btn-cal-add-day')?.addEventListener('click', () => {
    openTxnModal('Expense', null, state.calSelectedDay || null);
  });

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
      startSub.textContent = VIEW_TITLES[savedStart] || 'Overview';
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
        { value: 'dashboard', label: 'Overview' },
        { value: 'transactions', label: 'Ledger' },
        { value: 'calendar', label: 'Calendar' },
        { value: 'wallets', label: 'Wallets' }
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
      const overviewGrid = document.getElementById('charts-overview-grid');
      const catPanel = document.getElementById('panel-chart-category');
      const trendPanel = document.getElementById('panel-chart-trend');
      const nwPanel = document.getElementById('panel-chart-networth');
      const weekPanel = document.getElementById('panel-stats-weekly');
      const showOverviewGrid = tab === 'all' || tab === 'category';
      if (overviewGrid) {
        overviewGrid.style.display = showOverviewGrid ? '' : 'none';
        overviewGrid.classList.toggle('single-col', tab === 'category');
      }
      if (catPanel) catPanel.style.display = showOverviewGrid ? 'block' : 'none';
      if (trendPanel) trendPanel.style.display = tab === 'all' ? 'block' : 'none';
      if (nwPanel) nwPanel.style.display = tab === 'networth' ? 'block' : 'none';
      if (weekPanel) weekPanel.style.display = tab === 'weekly' ? 'block' : 'none';
      if (tab === 'weekly') renderWeeklyStats();
      if (tab === 'networth' || tab === 'all' || tab === 'category') renderCharts();
    });
  });

  document.querySelectorAll('[data-analytics-range]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.analyticsRange = btn.dataset.analyticsRange;
      const yearSel = document.getElementById('analytics-year-select');
      if (yearSel) yearSel.value = '';
      document.querySelectorAll('[data-analytics-range]').forEach((b) => b.classList.toggle('active', b === btn));
      refreshAnalyticsSummary();
    });
  });
  document.getElementById('analytics-year-select')?.addEventListener('change', (e) => {
    if (e.target.value) {
      document.querySelectorAll('[data-analytics-range]').forEach((b) => b.classList.remove('active'));
    }
    refreshAnalyticsSummary();
  });
  document.getElementById('analytics-tag-filter')?.addEventListener('change', refreshAnalyticsSummary);
  document.getElementById('btn-open-yearly-manager')?.addEventListener('click', () => {
    openModal('modal-yearly-manager');
    renderYearlyManager();
  });
  document.getElementById('btn-settings-yearly')?.addEventListener('click', () => {
    openModal('modal-yearly-manager');
    renderYearlyManager();
  });
  document.querySelectorAll('#yearly-mode-tabs [data-year-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.yearMode = btn.dataset.yearMode;
      localStorage.setItem('mm_year_mode', state.yearMode);
      populateYearDropdown();
      renderYearlyManager();
    });
  });

  document.getElementById('btn-process-due-bills')?.addEventListener('click', async () => {
    try {
      const res = await api.processDueRecurring();
      if (res.postedCount > 0) {
        showToast('✓', `Auto-posted ${res.postedCount} due bill(s)`);
      } else {
        showToast('ℹ', 'No due auto-post bills right now');
      }
      await loadAllData();
    } catch (err) {
      showToast('!', err.message);
    }
  });

  document.getElementById('btn-export-pdf')?.addEventListener('click', () => {
    const sum = state.summary || {};
    const ins = sum.insights || {};
    const wallets = (state.wallets || []).filter((w) => !w.archived);
    const cats = (sum.byCategory || []).slice(0, 12);
    const txns = (state.transactions || []).slice(0, 100);
    const rangeLabel = (state.analyticsRange || 'all').toUpperCase();
    const statementInner = `
      <h1>RupeeTrack — Financial Statement</h1>
      <div class="ps-sub">Generated ${escapeHtml(new Date().toLocaleString('en-IN'))} · Scope: ${escapeHtml(rangeLabel)}</div>
      <div class="ps-grid">
        <div class="ps-card"><div class="ps-lbl">Net Balance</div><div class="ps-val">${escapeHtml(formatINR(sum.netBalance || 0))}</div></div>
        <div class="ps-card"><div class="ps-lbl">Total Income</div><div class="ps-val" style="color:#059669;">+${escapeHtml(formatINR(sum.totalIncome || 0))}</div></div>
        <div class="ps-card"><div class="ps-lbl">Total Expense</div><div class="ps-val" style="color:#e11d48;">-${escapeHtml(formatINR(sum.totalExpense || 0))}</div></div>
        <div class="ps-card"><div class="ps-lbl">Daily Burn / Savings</div><div class="ps-val">${escapeHtml(formatINR(ins.dailyBurnRate || 0))}/d · ${ins.savingsRatePct ?? 0}%</div></div>
      </div>
      <h2>Wallets &amp; Balances</h2>
      <table><thead><tr><th>Wallet</th><th class="r">Income</th><th class="r">Expense</th><th class="r">Current Balance</th></tr></thead><tbody>
        ${wallets.map((w) => `<tr><td>${escapeHtml(w.name)}</td><td class="r">${escapeHtml(formatINR(w.total_income))}</td><td class="r">${escapeHtml(formatINR(w.total_expense))}</td><td class="r"><strong>${escapeHtml(formatINR(w.current_balance))}</strong></td></tr>`).join('')}
      </tbody></table>
      <h2>Spending by Category</h2>
      <table><thead><tr><th>Category</th><th class="r">Count</th><th class="r">Total</th></tr></thead><tbody>
        ${cats.map((c) => `<tr><td>${escapeHtml(c.category)}</td><td class="r">${c.count}</td><td class="r">${escapeHtml(formatINR(c.total))}</td></tr>`).join('')}
      </tbody></table>
      <h2>Recent Transactions (${txns.length})</h2>
      <table><thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Wallet</th><th>Description</th><th class="r">Amount</th></tr></thead><tbody>
        ${txns.map((t) => `<tr><td>${escapeHtml(String(t.date || '').slice(0, 10))}</td><td>${escapeHtml(t.type)}</td><td>${escapeHtml(t.category)}</td><td>${escapeHtml(t.wallet)}</td><td>${escapeHtml(t.memo || '')}</td><td class="r">${escapeHtml(formatINR(t.amount))}</td></tr>`).join('')}
      </tbody></table>
    `;
    const printRoot = document.getElementById('print-statement-root');
    if (printRoot) {
      printRoot.innerHTML = statementInner;
      window.print();
    } else {
      window.print();
    }
  });

  // Undo delete action
  document.getElementById('btn-undo-delete')?.addEventListener('click', async () => {
    if (!undoTxnSnapshot) return;
    const snap = undoTxnSnapshot;
    undoTxnSnapshot = null;
    document.getElementById('undo-snackbar')?.classList.remove('show');
    try {
      await api.createTransaction(snap);
      await loadAllData();
    } catch (err) {
      showToast('!', err.message);
    }
  });

  // Bulk Ledger Actions
  document.getElementById('btn-ledger-select')?.addEventListener('click', () => {
    state.bulkMode = !state.bulkMode;
    state.selectedTxnIds = new Set();
    renderTransactions();
  });
  document.getElementById('btn-bulk-cancel')?.addEventListener('click', () => {
    state.bulkMode = false;
    state.selectedTxnIds = new Set();
    renderTransactions();
  });
  document.getElementById('btn-bulk-select-all')?.addEventListener('click', () => {
    if (!state.selectedTxnIds) state.selectedTxnIds = new Set();
    if (state.selectedTxnIds.size === state.transactions.length) {
      state.selectedTxnIds.clear();
    } else {
      state.transactions.forEach((t) => state.selectedTxnIds.add(t.id));
    }
    renderTransactions();
  });
  const bulkDelBtn = document.getElementById('btn-bulk-delete');
  bulkDelBtn?.addEventListener('click', async () => {
    const ids = Array.from(state.selectedTxnIds || []);
    if (ids.length === 0) {
      showToast('ℹ', 'Select at least one transaction first');
      return;
    }
    if (bulkDelBtn.dataset.confirming !== '1') {
      bulkDelBtn.dataset.confirming = '1';
      bulkDelBtn.textContent = `Confirm Delete (${ids.length})?`;
      setTimeout(() => {
        bulkDelBtn.dataset.confirming = '0';
        bulkDelBtn.textContent = 'Delete';
      }, 4500);
      return;
    }
    bulkDelBtn.dataset.confirming = '0';
    bulkDelBtn.textContent = 'Delete';
    try {
      await api.bulkTransactions({ action: 'delete', ids });
      state.bulkMode = false;
      state.selectedTxnIds = new Set();
      await loadAllData();
    } catch (err) {
      showToast('!', err.message);
    }
  });
  document.getElementById('btn-bulk-category')?.addEventListener('click', () => {
    const ids = Array.from(state.selectedTxnIds || []);
    if (ids.length === 0) {
      showToast('ℹ', 'Select at least one transaction first');
      return;
    }
    const cats = getOrderedCategories();
    openOptionPicker({
      title: `Set Category (${ids.length} selected)`,
      options: cats.map((c) => ({ value: c.name, label: c.label })),
      onSelect: async (catName) => {
        try {
          await api.bulkTransactions({ action: 'category', ids, category: catName });
          state.bulkMode = false;
          state.selectedTxnIds = new Set();
          await loadAllData();
        } catch (err) { showToast('!', err.message); }
      }
    });
  });
  document.getElementById('btn-bulk-tag')?.addEventListener('click', () => {
    const ids = Array.from(state.selectedTxnIds || []);
    if (ids.length === 0) {
      showToast('ℹ', 'Select at least one transaction first');
      return;
    }
    const tags = state.tags || [];
    if (tags.length === 0) {
      showToast('!', 'Create a tag first in Budgets & Goals → Tags');
      return;
    }
    openOptionPicker({
      title: `Add Tag (${ids.length} selected)`,
      options: tags.map((tagItem) => ({ value: tagItem.name, label: '#' + tagItem.name })),
      onSelect: async (tagName) => {
        try {
          await api.bulkTransactions({ action: 'tag', ids, tag: tagName });
          state.bulkMode = false;
          state.selectedTxnIds = new Set();
          await loadAllData();
        } catch (err) { showToast('!', err.message); }
      }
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
  document.getElementById('set-passcode-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('btn-save-passcode')?.click();
    }
  });
  if (localStorage.getItem('mm_passcode')) {
    openModal('passcode-lock-overlay');
    setTimeout(() => document.getElementById('unlock-passcode-input')?.focus(), 80);
  }

  // Auto-Lock Idle Timeout & Android Biometric Unlock
  const autoLockSub = document.getElementById('settings-autolock-sub');
  const syncAutoLockSub = () => {
    const mins = Number(localStorage.getItem('mm_autolock_mins') || 0);
    if (autoLockSub) autoLockSub.textContent = mins > 0 ? `${mins} min` : 'Off';
  };
  syncAutoLockSub();
  document.getElementById('btn-settings-autolock')?.addEventListener('click', () => {
    const cur = String(localStorage.getItem('mm_autolock_mins') || '0');
    openOptionPicker({
      title: 'Auto-Lock After Idle',
      selected: cur,
      options: [
        { value: '0', label: 'Off' },
        { value: '1', label: '1 minute' },
        { value: '5', label: '5 minutes' },
        { value: '15', label: '15 minutes' }
      ],
      onSelect: (val) => {
        localStorage.setItem('mm_autolock_mins', val);
        syncAutoLockSub();
      }
    });
  });

  let lastUserActivity = Date.now();
  ['click', 'keydown', 'touchstart', 'mousemove'].forEach((ev) => {
    window.addEventListener(ev, () => { lastUserActivity = Date.now(); }, { passive: true });
  });
  setInterval(() => {
    const mins = Number(localStorage.getItem('mm_autolock_mins') || 0);
    if (mins > 0 && localStorage.getItem('mm_passcode')) {
      const overlay = document.getElementById('passcode-lock-overlay');
      if (overlay && !overlay.classList.contains('open') && Date.now() - lastUserActivity >= mins * 60 * 1000) {
        const inp = document.getElementById('unlock-passcode-input');
        if (inp) inp.value = '';
        openModal('passcode-lock-overlay');
        setTimeout(() => inp?.focus(), 60);
        if (localStorage.getItem('mm_biometric') === '1' && hasNativeBiometric()) {
          setTimeout(() => window.RupeeTrackBiometric.authenticate(), 200);
        }
      }
    }
  }, 15000);

  const bioSub = document.getElementById('settings-biometric-sub');
  const bioBtn = document.getElementById('btn-unlock-biometric');
  const hasNativeBiometric = () => Boolean(window.RupeeTrackBiometric && typeof window.RupeeTrackBiometric.isAvailable === 'function' && window.RupeeTrackBiometric.isAvailable());
  const syncBioUI = () => {
    const enabled = localStorage.getItem('mm_biometric') === '1';
    if (bioSub) bioSub.textContent = enabled ? 'Enabled' : (hasNativeBiometric() ? 'Off' : 'Off (Android)');
    if (bioBtn) bioBtn.style.display = (enabled && hasNativeBiometric()) ? 'block' : 'none';
  };
  syncBioUI();
  window.__onBiometricResult = (ok) => {
    if (ok) {
      closeModal('passcode-lock-overlay');
      lastUserActivity = Date.now();
    }
  };
  document.getElementById('btn-settings-biometric')?.addEventListener('click', () => {
    if (!hasNativeBiometric()) {
      showToast('ℹ', 'Biometric unlock is available on Android devices with fingerprint/face hardware');
      return;
    }
    const next = localStorage.getItem('mm_biometric') === '1' ? '0' : '1';
    localStorage.setItem('mm_biometric', next);
    syncBioUI();
  });
  bioBtn?.addEventListener('click', () => {
    if (hasNativeBiometric()) window.RupeeTrackBiometric.authenticate();
  });
  if (localStorage.getItem('mm_passcode') && localStorage.getItem('mm_biometric') === '1' && hasNativeBiometric()) {
    setTimeout(() => window.RupeeTrackBiometric.authenticate(), 250);
  }

  // Custom Auto-Backup Folder (Syncthing / Drive / Dropbox ready)
  const backupDirSub = document.getElementById('settings-backup-dir-sub');
  const refreshBackupDirLabel = async () => {
    try {
      const settings = await api.getSettings();
      if (backupDirSub) {
        backupDirSub.textContent = settings.auto_backup_dir
          ? settings.auto_backup_dir
          : 'Default app folder (Syncthing / Drive ready)';
      }
      const inp = document.getElementById('backup-dir-input');
      if (inp) inp.value = settings.auto_backup_dir || '';
    } catch (_) {}
  };
  refreshBackupDirLabel();
  document.getElementById('btn-settings-backup-dir')?.addEventListener('click', async () => {
    await refreshBackupDirLabel();
    openModal('modal-backup-dir');
  });
  document.getElementById('btn-save-backup-dir')?.addEventListener('click', async () => {
    const dirPath = (document.getElementById('backup-dir-input')?.value || '').trim();
    try {
      await api.updateSettings({ auto_backup_dir: dirPath });
      closeModal('modal-backup-dir');
      await refreshBackupDirLabel();
      showToast('✓', dirPath ? 'Auto-backup folder updated' : 'Auto-backup folder reset to default');
    } catch (err) {
      showToast('!', err.message);
    }
  });

  // Android Share-Target SMS hook & Tauri Tray New Entry hook
  window.__handleSharedSms = (text) => {
    if (!text) return;
    openTxnModal('Expense');
    applyParsedSmsToModal(text);
  };
  window.__openQuickNewEntry = () => {
    openTxnModal('Expense');
  };
  document.getElementById('btn-unlock-passcode')?.addEventListener('click', () => {
    const val = (document.getElementById('unlock-passcode-input')?.value || '').trim();
    if (val === localStorage.getItem('mm_passcode')) {
      document.getElementById('unlock-passcode-input').value = '';
      closeModal('passcode-lock-overlay');
    } else {
      showToast('!', 'Incorrect PIN');
    }
  });
  document.getElementById('unlock-passcode-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('btn-unlock-passcode')?.click();
    }
  });

  let updateInProgress = false;
  let lastUpdateInfo = null;
  const APP_FALLBACK_VERSION = '1.2.10';

  function setUpdateStatus(settingsText, sidebarText = null) {
    const sub = document.getElementById('settings-update-sub');
    const sideLbl = document.getElementById('sidebar-update-label');
    if (sub) sub.textContent = settingsText;
    if (sideLbl) sideLbl.textContent = sidebarText || settingsText;
  }

  function setUpdateModalState({ currentVer, latestVer, boxClass = '', title, detail, notes = '', installLabel = '' }) {
    const curEl = document.getElementById('upd-current-ver');
    const latEl = document.getElementById('upd-latest-ver');
    const boxEl = document.getElementById('upd-status-box');
    const titleEl = document.getElementById('upd-status-title');
    const detailEl = document.getElementById('upd-status-detail');
    const notesEl = document.getElementById('upd-notes-box');
    const installBtn = document.getElementById('btn-upd-install-now');
    if (curEl && currentVer) curEl.textContent = currentVer;
    if (latEl && latestVer) latEl.textContent = latestVer;
    if (boxEl) boxEl.className = `update-status-box${boxClass ? ` ${boxClass}` : ''}`;
    if (titleEl && title) titleEl.textContent = title;
    if (detailEl && detail !== undefined) detailEl.textContent = detail;
    if (notesEl) {
      if (notes) {
        notesEl.style.display = 'block';
        notesEl.textContent = notes;
      } else {
        notesEl.style.display = 'none';
      }
    }
    if (installBtn) {
      if (installLabel) {
        installBtn.style.display = 'inline-flex';
        installBtn.textContent = installLabel;
      } else {
        installBtn.style.display = 'none';
      }
    }
  }

  function setUpdateButtonsDisabled(disabled) {
    ['btn-check-updates', 'btn-sidebar-update', 'btn-upd-recheck', 'btn-upd-install-now'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.disabled = disabled;
    });
  }

  async function fetchUpdateInfo() {
    if (isCapacitorNative()) {
      const resp = await fetch('https://api.github.com/repos/nhiteshbohra/expense_tracker/releases/latest', { cache: 'no-store' });
      if (!resp.ok) throw new Error(`GitHub check failed (${resp.status})`);
      const rel = await resp.json();
      const apk = (rel.assets || []).find((a) => /\.apk$/i.test(a.name));
      const latest = rel.tag_name || `v${APP_FALLBACK_VERSION}`;
      const cur = APP_FALLBACK_VERSION;
      const a = String(latest).replace(/^v/i, '').split('.').map(Number);
      const b = cur.split('.').map(Number);
      const newer = a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])));
      return {
        currentVersion: `v${cur}`,
        latestVersion: latest,
        updateAvailable: newer,
        releaseNotes: String(rel.body || '').slice(0, 600),
        publishedAt: rel.published_at || null,
        releaseUrl: rel.html_url,
        assetName: apk?.name || null,
        downloadUrl: apk?.browser_download_url || rel.html_url
      };
    }
    const resp = await fetch('/api/app/update-check', { cache: 'no-store' });
    if (!resp.ok) throw new Error(`Update check failed (${resp.status})`);
    return resp.json();
  }

  async function executeInstall(info) {
    if (!info || !info.downloadUrl) {
      throw new Error(`No installer found for ${info?.latestVersion || 'this release'}`);
    }
    setUpdateStatus(`Downloading ${info.latestVersion}...`, `Updating ${info.latestVersion}...`);
    setUpdateModalState({
      currentVer: info.currentVersion,
      latestVer: info.latestVersion,
      boxClass: 'available',
      title: `Downloading ${info.latestVersion}…`,
      detail: `Fetching ${info.assetName || 'installer'} from GitHub Releases. Please keep RupeeTrack open.`,
      notes: info.releaseNotes || ''
    });

    if (isCapacitorNative()) {
      if (window.RupeeTrackUpdater && typeof window.RupeeTrackUpdater.installApk === 'function') {
        window.RupeeTrackUpdater.installApk(info.downloadUrl);
        return;
      }
      window.open(info.downloadUrl || info.releaseUrl, '_blank');
      setUpdateStatus(`Opened download for ${info.latestVersion}`, 'Update App');
      setUpdateModalState({
        currentVer: info.currentVersion,
        latestVer: info.latestVersion,
        boxClass: 'available',
        title: `Download opened for ${info.latestVersion}`,
        detail: 'Tap the downloaded APK to install.'
      });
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
      setUpdateModalState({
        currentVer: info.currentVersion,
        latestVer: info.latestVersion,
        boxClass: 'ok',
        title: `Installing ${info.latestVersion} & restarting…`,
        detail: 'Approve any system password prompt if shown. RupeeTrack will reopen automatically.'
      });
      setTimeout(() => {
        if (updateInProgress) {
          updateInProgress = false;
          setUpdateButtonsDisabled(false);
          setUpdateStatus(`Version ${APP_FALLBACK_VERSION} — Tap to retry`, 'Update App');
        }
      }, 20000);
    } else {
      setUpdateStatus(`Downloaded to ${res.path}`, 'Update Ready');
      setUpdateModalState({
        currentVer: info.currentVersion,
        latestVer: info.latestVersion,
        boxClass: 'ok',
        title: `Downloaded ${info.latestVersion}`,
        detail: `Saved to ${res.path}`
      });
      updateInProgress = false;
    }
  }

  window.__onAndroidUpdateStatus = (status, message) => {
    if (status === 'downloading') {
      setUpdateStatus(message || 'Downloading update...', 'Downloading...');
      setUpdateModalState({ boxClass: 'available', title: message || 'Downloading update…', detail: 'Downloading APK in background…' });
    } else if (status === 'installing') {
      updateInProgress = false;
      setUpdateButtonsDisabled(false);
      setUpdateStatus(message || 'Opening installer...', 'Installing...');
      setUpdateModalState({ boxClass: 'ok', title: 'Opening Android Installer…', detail: 'Tap Update/Install in the Android prompt.' });
    } else if (status === 'error') {
      updateInProgress = false;
      setUpdateButtonsDisabled(false);
      setUpdateStatus(`Version ${APP_FALLBACK_VERSION} — Tap to retry`, 'Update App');
      setUpdateModalState({ boxClass: 'error', title: 'Update Failed', detail: message || 'Update download failed' });
      showToast('!', message || 'Update download failed');
    }
  };

  async function runAutoUpdate({ forceInstall = false } = {}) {
    if (updateInProgress) return;
    updateInProgress = true;
    setUpdateButtonsDisabled(true);
    openModal('modal-app-update');

    setUpdateStatus('Checking for updates...', 'Checking...');
    setUpdateModalState({
      currentVer: lastUpdateInfo?.currentVersion || `v${APP_FALLBACK_VERSION}`,
      latestVer: 'Checking…',
      title: 'Checking GitHub Releases…',
      detail: 'Comparing your installed version against the latest release.'
    });

    try {
      const info = await fetchUpdateInfo();
      lastUpdateInfo = info;

      if (!info.updateAvailable && !forceInstall) {
        const pubText = info.publishedAt ? ` (released ${formatDate(info.publishedAt)})` : '';
        setUpdateStatus(`Up to date (${info.currentVersion})`, `Up to date (${info.currentVersion})`);
        setUpdateModalState({
          currentVer: info.currentVersion,
          latestVer: info.latestVersion,
          boxClass: 'ok',
          title: `You're up to date (${info.currentVersion})`,
          detail: `Your installed version matches the latest GitHub release ${info.latestVersion}${pubText}.`,
          notes: info.releaseNotes || '',
          installLabel: info.downloadUrl ? `Reinstall ${info.latestVersion}` : ''
        });
        updateInProgress = false;
        return;
      }

      await executeInstall(info);
    } catch (err) {
      setUpdateStatus(`Version ${APP_FALLBACK_VERSION} — Tap to retry`, 'Update App');
      setUpdateModalState({
        currentVer: lastUpdateInfo?.currentVersion || `v${APP_FALLBACK_VERSION}`,
        latestVer: 'Unavailable',
        boxClass: 'error',
        title: 'Could not check for updates',
        detail: err.message || 'Please verify your internet connection and try again.'
      });
      showToast('!', err.message || 'Unable to update right now');
      updateInProgress = false;
    } finally {
      if (!updateInProgress) {
        setUpdateButtonsDisabled(false);
      }
    }
  }

  document.getElementById('btn-check-updates')?.addEventListener('click', () => runAutoUpdate());
  document.getElementById('btn-sidebar-update')?.addEventListener('click', () => runAutoUpdate());
  document.getElementById('btn-upd-recheck')?.addEventListener('click', () => runAutoUpdate());
  document.getElementById('btn-upd-install-now')?.addEventListener('click', () => runAutoUpdate({ forceInstall: true }));

  // Clean up any legacy Service Worker / WebKit CacheStorage from older versions
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then((regs) => {
      regs.forEach((r) => r.unregister().catch(() => {}));
    }).catch(() => {});
  }
  if (typeof caches !== 'undefined' && caches.keys) {
    caches.keys().then((keys) => keys.forEach((k) => caches.delete(k).catch(() => {}))).catch(() => {});
  }

  // Silent startup update check badge (like VS Code)
  setTimeout(async () => {
    try {
      const info = await fetchUpdateInfo();
      lastUpdateInfo = info;
      const sub = document.getElementById('settings-update-sub');
      const sideLbl = document.getElementById('sidebar-update-label');
      if (info && info.updateAvailable) {
        if (sub) sub.innerHTML = `Update ${escapeHtml(info.latestVersion)} ready <span class="update-badge-dot"></span>`;
        if (sideLbl) sideLbl.innerHTML = `Update ${escapeHtml(info.latestVersion)} <span class="update-badge-dot"></span>`;
      } else if (info && info.currentVersion) {
        if (sub) sub.textContent = `Up to date (${info.currentVersion})`;
      }
    } catch (_) {}
  }, 2500);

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
    if (closeTopModal()) return true;
    if (state.currentView !== 'dashboard') {
      switchView('dashboard');
      return true;
    }
    return false;
  };
  document.getElementById('btn-add-category').addEventListener('click', () => openCategoryForm());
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

  document.getElementById('btn-save-server-url').addEventListener('click', async () => {
    const btn = document.getElementById('btn-save-server-url');
    const raw = (document.getElementById('apk-server-url-input').value || '').trim().replace(/\/+$/, '');
    if (!raw) {
      localStorage.removeItem('mm_server_url');
      resetRemoteCircuitBreaker();
      showToast('✓', 'Cleared saved server URL');
      syncAndLoad();
      return;
    }
    const normalized = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
    let parsedUrl;
    try {
      parsedUrl = new URL(normalized);
    } catch {
      showToast('!', 'Enter a valid IP or URL (e.g. 192.168.1.70:18473)');
      return;
    }
    const targetHost = parsedUrl.hostname;
    const targetPort = Number(parsedUrl.port) || 18473;
    const fullUrl = `http://${targetHost}:${targetPort}`;
    document.getElementById('apk-server-url-input').value = fullUrl;
    if (btn) { btn.disabled = true; btn.textContent = 'Requesting...'; }
    try {
      await startMutualPairing({
        host: targetHost,
        port: targetPort,
        device_name: targetHost,
        platform: 'Desktop',
        can_accept_http: true
      });
    } catch (err) {
      showToast('!', err.message || `Could not reach RupeeTrack at ${targetHost}:${targetPort}`);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Pair by IP'; }
    }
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
    if (document.getElementById('passcode-lock-overlay')?.classList.contains('open')) return;
    if (e.key === 'Escape') {
      closeTopModal();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.querySelector('.modal-overlay.open')) return;
    const tag = (e.target && e.target.tagName) || '';
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || e.target?.isContentEditable) return;
    if (e.key === 'n' || e.key === 'N') {
      e.preventDefault();
      openTxnModal('Expense');
    } else if (e.key === '/') {
      e.preventDefault();
      switchView('transactions');
      const fb = document.getElementById('ledger-filter-bar');
      if (fb) fb.classList.add('open');
      document.getElementById('search-input')?.focus();
    }
  });

  // ── Mutual-Approval Live Pairing Notification (Both devices must Allow to share encryption key) ──
  let pendingIncomingPair = null;
  let incomingPollTimer = null;
  let incomingAllowed = false;
  let incomingCompleting = false;

  let activeOutgoingSession = null;
  let outgoingPollTimer = null;
  let outgoingAllowed = false;
  let outgoingCompleting = false;

  function stopIncomingPolling() {
    if (incomingPollTimer) {
      clearInterval(incomingPollTimer);
      incomingPollTimer = null;
    }
    pendingIncomingPair = null;
    incomingAllowed = false;
    incomingCompleting = false;
  }
  window.__onIncomingModalClosed = stopIncomingPolling;

  function stopOutgoingPolling() {
    if (outgoingPollTimer) {
      clearInterval(outgoingPollTimer);
      outgoingPollTimer = null;
    }
    activeOutgoingSession = null;
    outgoingAllowed = false;
    outgoingCompleting = false;
  }
  window.__onOutgoingModalClosed = stopOutgoingPolling;

  async function handleIncomingPairedSuccess(device, fallbackName) {
    if (incomingCompleting) return;
    incomingCompleting = true;
    const statusEl = document.getElementById('incoming-pair-status');
    if (statusEl) statusEl.textContent = 'Encryption key shared! Syncing data…';
    const peerId = device?.device_id || pendingIncomingPair?.device_id;
    stopIncomingPolling();
    closeModal('modal-incoming-pair');
    const nearbyPanel = document.getElementById('nearby-devices-panel');
    if (nearbyPanel) nearbyPanel.style.display = 'none';
    showToast('✓', `Encryption key shared & paired with ${device?.device_name || fallbackName}! Syncing…`);
    if (peerId) {
      resetRemoteCircuitBreaker();
      await api.syncPeer(peerId).catch(() => {});
    }
    await loadAllData();
    if (state.currentView === 'devices') loadDevicesAndSyncView();
  }

  function showIncomingPairModal(req) {
    if (!req || !req.session_id) return;
    if (pendingIncomingPair && pendingIncomingPair.session_id === req.session_id) return;
    stopIncomingPolling();
    pendingIncomingPair = req;
    incomingAllowed = false;
    incomingCompleting = false;

    const devEl = document.getElementById('incoming-pair-device');
    const subEl = document.getElementById('incoming-pair-subtitle');
    const codeEl = document.getElementById('incoming-pair-code');
    const statusEl = document.getElementById('incoming-pair-status');
    const acceptBtn = document.getElementById('btn-incoming-pair-accept');
    const declineBtn = document.getElementById('btn-incoming-pair-decline');
    const targetName = req.device_name || 'Nearby Device';
    if (devEl) devEl.textContent = `${targetName} (${req.platform || 'Device'})`;
    if (subEl) {
      const addr = req.host ? ` at ${req.host}${req.port ? `:${req.port}` : ''}` : '';
      subEl.textContent = `Device${addr} wants to pair with you.`;
    }
    if (codeEl) codeEl.textContent = req.verification_code || '------';
    if (statusEl) statusEl.textContent = 'Both devices must tap Allow to share the encryption key. If either taps Deny, no key is shared.';
    if (acceptBtn) { acceptBtn.disabled = false; acceptBtn.textContent = 'Allow & Share Key'; }
    if (declineBtn) { declineBtn.disabled = false; declineBtn.textContent = 'Deny'; }
    openModal('modal-incoming-pair');

    const startedAt = Date.now();
    incomingPollTimer = setInterval(async () => {
      if (!pendingIncomingPair || incomingCompleting) return;
      if (Date.now() - startedAt > 95000) {
        stopIncomingPolling();
        closeModal('modal-incoming-pair');
        showToast('!', 'Pairing request expired — no key shared');
        return;
      }
      try {
        const st = await api.pollIncomingPairingStatus(pendingIncomingPair);
        if (!pendingIncomingPair || incomingCompleting) return;
        if (st.status === 'Completed' || st.status === 'Approved') {
          if (st.status === 'Completed') {
            await handleIncomingPairedSuccess(st.device, targetName);
          } else if (statusEl) {
            statusEl.textContent = 'Both allowed ✓ — Finalizing encryption key exchange…';
          }
        } else if (st.status === 'Rejected') {
          stopIncomingPolling();
          closeModal('modal-incoming-pair');
          showToast('ℹ', `Pairing denied — encryption key was not shared`);
        } else if (st.status === 'Expired') {
          stopIncomingPolling();
          closeModal('modal-incoming-pair');
          showToast('!', 'Pairing request expired — no key shared');
        } else if (!incomingAllowed && st.initiator_approved && statusEl) {
          statusEl.textContent = `${targetName} allowed ✓ — Tap Allow & Share Key to share encryption key.`;
        }
      } catch (_) {}
    }, 900);
  }
  window.__onIncomingPairRequest = showIncomingPairModal;

  window.__onIncomingPairEvent = (eventName, data) => {
    if (!pendingIncomingPair || !data) return;
    if (data.session_id && data.session_id !== pendingIncomingPair.session_id) return;
    if (eventName === 'pairing_completed' || (eventName === 'pairing_approved' && data.device)) {
      handleIncomingPairedSuccess(data.device, pendingIncomingPair.device_name || 'Device');
    } else if (eventName === 'pairing_rejected') {
      stopIncomingPolling();
      closeModal('modal-incoming-pair');
      showToast('ℹ', 'Pairing denied — encryption key was not shared');
    }
  };

  document.getElementById('btn-incoming-pair-accept')?.addEventListener('click', async () => {
    if (!pendingIncomingPair || incomingAllowed) return;
    const req = pendingIncomingPair;
    const acceptBtn = document.getElementById('btn-incoming-pair-accept');
    const declineBtn = document.getElementById('btn-incoming-pair-decline');
    const statusEl = document.getElementById('incoming-pair-status');
    incomingAllowed = true;
    if (acceptBtn) { acceptBtn.disabled = true; acceptBtn.textContent = 'Allowed ✓'; }
    if (statusEl) statusEl.textContent = `You allowed ✓ — Waiting for ${req.device_name || 'other device'} to Allow…`;
    try {
      const res = await api.acceptIncomingPairing(req);
      if (res?.status === 'Completed') {
        await handleIncomingPairedSuccess(res.device, req.device_name || 'Device');
      } else if (res?.status === 'Rejected') {
        stopIncomingPolling();
        closeModal('modal-incoming-pair');
        showToast('ℹ', 'Pairing denied — encryption key was not shared');
      }
    } catch (err) {
      incomingAllowed = false;
      showToast('!', err.message || 'Could not record approval');
      if (acceptBtn) { acceptBtn.disabled = false; acceptBtn.textContent = 'Allow & Share Key'; }
      if (declineBtn) declineBtn.disabled = false;
    }
  });

  document.getElementById('btn-incoming-pair-decline')?.addEventListener('click', async () => {
    const req = pendingIncomingPair;
    stopIncomingPolling();
    closeModal('modal-incoming-pair');
    if (req) {
      await api.declineIncomingPairing(req).catch(() => {});
      showToast('ℹ', 'Pairing denied — encryption key was not shared');
    }
  });

  async function handleOutgoingPairedSuccess(device, fallbackName) {
    if (outgoingCompleting) return;
    outgoingCompleting = true;
    const statusEl = document.getElementById('outgoing-pair-status');
    if (statusEl) statusEl.textContent = 'Encryption key shared! Syncing data…';
    stopOutgoingPolling();
    if (device?.device_id) {
      resetRemoteCircuitBreaker();
      await api.syncPeer(device.device_id).catch(() => {});
    }
    closeModal('modal-outgoing-pair');
    const panel = document.getElementById('nearby-devices-panel');
    if (panel) panel.style.display = 'none';
    showToast('✓', `Encryption key shared & synced with ${device?.device_name || fallbackName}`);
    await loadAllData();
    loadDevicesAndSyncView();
  }

  window.__onOutgoingPairEvent = (eventName, data) => {
    if (!activeOutgoingSession || !data) return;
    if (data.session_id && data.session_id !== activeOutgoingSession.session_id) return;
    if ((eventName === 'pairing_approved' || eventName === 'pairing_completed') && data.device) {
      handleOutgoingPairedSuccess(data.device, activeOutgoingSession.target_name);
    } else if (eventName === 'pairing_updated' && data.responder_approved && !outgoingAllowed) {
      const statusEl = document.getElementById('outgoing-pair-status');
      if (statusEl) statusEl.textContent = `${activeOutgoingSession.target_name} allowed ✓ — Tap Allow & Share Key to finish!`;
    } else if (eventName === 'pairing_rejected') {
      const targetName = activeOutgoingSession.target_name;
      stopOutgoingPolling();
      closeModal('modal-outgoing-pair');
      showToast('!', `Pairing denied by ${targetName} — encryption key was not shared`);
    }
  };

  async function startMutualPairing(peer) {
    stopOutgoingPolling();
    const devEl = document.getElementById('outgoing-pair-device');
    const codeEl = document.getElementById('outgoing-pair-code');
    const statusEl = document.getElementById('outgoing-pair-status');
    const allowBtn = document.getElementById('btn-outgoing-pair-allow');
    const denyBtn = document.getElementById('btn-outgoing-pair-cancel');
    const targetName = peer.device_name || peer.host || 'Device';
    if (devEl) devEl.textContent = `${targetName} (${peer.platform || 'Device'})`;
    if (codeEl) codeEl.textContent = '--- ---';
    if (statusEl) statusEl.textContent = `Sending pairing alert to ${targetName}…`;
    if (allowBtn) { allowBtn.disabled = true; allowBtn.textContent = 'Allow & Share Key'; }
    if (denyBtn) { denyBtn.disabled = false; denyBtn.textContent = 'Deny'; }
    openModal('modal-outgoing-pair');

    const init = await api.initiatePairing(peer);
    activeOutgoingSession = { session_id: init.session_id, target_name: targetName };
    outgoingAllowed = false;
    outgoingCompleting = false;
    if (codeEl) codeEl.textContent = init.verification_code || '------';
    if (statusEl) statusEl.textContent = `Alert shown on both devices. Tap Allow & Share Key on both ${targetName} and here to exchange keys.`;
    if (allowBtn) allowBtn.disabled = false;

    const startedAt = Date.now();
    outgoingPollTimer = setInterval(async () => {
      if (!activeOutgoingSession || outgoingCompleting) return;
      if (Date.now() - startedAt > 95000) {
        stopOutgoingPolling();
        if (statusEl) statusEl.textContent = 'Pairing request timed out — no key shared.';
        return;
      }
      try {
        const st = await api.pollOutgoingPairing(activeOutgoingSession.session_id);
        if (!activeOutgoingSession || outgoingCompleting) return;
        if (st.status === 'Completed') {
          await handleOutgoingPairedSuccess(st.device, targetName);
        } else if (st.status === 'Rejected') {
          stopOutgoingPolling();
          closeModal('modal-outgoing-pair');
          showToast('!', `Pairing denied by ${targetName} — encryption key was not shared`);
        } else if (st.status === 'Expired') {
          stopOutgoingPolling();
          closeModal('modal-outgoing-pair');
          showToast('!', 'Pairing request expired — no key shared');
        } else if (!outgoingAllowed && st.responder_approved && statusEl) {
          statusEl.textContent = `${targetName} allowed ✓ — Tap Allow & Share Key to share encryption key!`;
        }
      } catch (_) {}
    }, 800);
  }

  document.getElementById('btn-outgoing-pair-allow')?.addEventListener('click', async () => {
    if (!activeOutgoingSession || outgoingAllowed) return;
    const sid = activeOutgoingSession.session_id;
    const targetName = activeOutgoingSession.target_name;
    const allowBtn = document.getElementById('btn-outgoing-pair-allow');
    const statusEl = document.getElementById('outgoing-pair-status');
    outgoingAllowed = true;
    if (allowBtn) { allowBtn.disabled = true; allowBtn.textContent = 'Allowed ✓'; }
    if (statusEl) statusEl.textContent = `You allowed ✓ — Waiting for ${targetName} to tap Allow…`;
    try {
      const res = await api.decideOutgoingPairing(sid, true);
      if (res?.status === 'Completed') {
        await handleOutgoingPairedSuccess(res.device, targetName);
      } else if (res?.status === 'Rejected') {
        stopOutgoingPolling();
        closeModal('modal-outgoing-pair');
        showToast('!', `Pairing denied by ${targetName} — encryption key was not shared`);
      }
    } catch (err) {
      outgoingAllowed = false;
      if (allowBtn) { allowBtn.disabled = false; allowBtn.textContent = 'Allow & Share Key'; }
      showToast('!', err.message || 'Could not confirm pairing');
    }
  });

  document.getElementById('btn-outgoing-pair-cancel')?.addEventListener('click', () => {
    const sid = activeOutgoingSession?.session_id;
    stopOutgoingPolling();
    closeModal('modal-outgoing-pair');
    if (sid) {
      api.decideOutgoingPairing(sid, false).catch(() => {});
    }
    showToast('ℹ', 'Pairing denied — encryption key was not shared');
  });
  document.querySelector('[data-close="modal-outgoing-pair"]')?.addEventListener('click', () => {
    const sid = activeOutgoingSession?.session_id;
    stopOutgoingPolling();
    if (sid) api.decideOutgoingPairing(sid, false).catch(() => {});
  });

  document.getElementById('btn-find-nearby')?.addEventListener('click', async () => {
    const panel = document.getElementById('nearby-devices-panel');
    const list = document.getElementById('nearby-devices-list');
    const status = document.getElementById('nearby-scan-status');
    if (!panel || !list) return;
    panel.style.display = 'block';
    if (status) status.textContent = 'Scanning Wi-Fi...';
    list.innerHTML = '<span style="color:var(--text-dim); font-size:13px;">Looking for RupeeTrack devices on your Wi-Fi...</span>';

    let discoveredPeers = [];
    const renderNearby = (items) => {
      const unpaired = (items || []).filter((d) => d && !d.paired);
      if (unpaired.length === 0) return;
      discoveredPeers = unpaired;
      list.innerHTML = unpaired.map((d, idx) => {
        const portNum = Number(d.port) || 0;
        const canDirectHttp = d.can_accept_http !== false && portNum > 0;
        const addrText = canDirectHttp ? `${escapeHtml(d.host)}:${portNum}` : `${escapeHtml(d.host)} · Phone`;
        return `
        <div class="wallet-card nearby-device-card" data-peer-idx="${idx}">
          <div class="wallet-top">
            <span class="wallet-name">${escapeHtml(d.device_name || 'RupeeTrack')}</span>
            <span class="txn-badge nearby-platform-badge">${escapeHtml(d.platform || 'Desktop')}</span>
          </div>
          <div class="nearby-device-footer">
            <span class="nearby-device-addr" title="${addrText}">${addrText}</span>
            <button type="button" class="btn btn-primary btn-sm btn-pair-nearby" data-peer-idx="${idx}">Pair</button>
          </div>
        </div>
      `;
      }).join('');

      const triggerPairForIdx = async (idx) => {
        const peer = discoveredPeers[idx];
        if (!peer) return;
        try {
          await startMutualPairing(peer);
        } catch (err) {
          stopOutgoingPolling();
          closeModal('modal-outgoing-pair');
          showToast('!', err.message || 'Could not send pairing request');
        }
      };

      list.querySelectorAll('.nearby-device-card').forEach((card) => {
        card.addEventListener('click', (e) => {
          if (e.target.closest('.btn-pair-nearby')) return;
          triggerPairForIdx(Number(card.dataset.peerIdx));
        });
      });
      list.querySelectorAll('.btn-pair-nearby').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          triggerPairForIdx(Number(btn.dataset.peerIdx));
        });
      });
    };

    try {
      const found = (await api.discoverNearby(renderNearby) || []).filter((d) => d && !d.paired);
      if (status) status.textContent = found.length > 0 ? `Found ${found.length}` : 'Done';
      if (found.length === 0) {
        list.innerHTML = '<span style="color:var(--text-dim); font-size:13px;">No new unpaired devices found on this Wi-Fi. Already-connected devices stay in Paired Devices below and sync automatically.</span>';
      } else {
        renderNearby(found);
      }
    } catch (err) {
      if (status) status.textContent = 'Error';
      showToast('!', err.message || 'Wi-Fi scan failed');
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

  ['search-input', 'filter-type', 'filter-wallet', 'filter-cat', 'filter-tag', 'filter-from', 'filter-to'].forEach((id) => {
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
        tag: document.getElementById('filter-tag')?.value || '',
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
    ['search-input', 'filter-type', 'filter-wallet', 'filter-cat', 'filter-tag', 'filter-from', 'filter-to'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = '';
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

  // Automatic background sync & real-time UDP peer wakeup on Android
  window.__onBackgroundSyncComplete = async (res) => {
    const total = Number(res?.pulled || 0) + Number(res?.pushed || 0);
    if (total > 0) {
      const peerLabel = res?.peer_name ? ` · ${res.peer_name}` : '';
      showLiveSyncStatus(`Synced +${total}${peerLabel}`);
      await loadAllData();
      if (state.currentView === 'devices') loadDevicesAndSyncView();
    }
  };
  window.__onUdpPeerSeen = (peer) => {
    if (typeof api.handleUdpPeerSeen === 'function') {
      api.handleUdpPeerSeen(peer);
    }
  };

  if (typeof api.isStandaloneNative === 'function' && api.isStandaloneNative()) {
    let autoSyncTimer = null;
    const runStandaloneAutoSync = async () => {
      try {
        const res = await api.syncAllPairedPeers();
        if (res && (res.pulled > 0 || res.pushed > 0)) {
          showLiveSyncStatus(`Synced +${res.pulled + res.pushed}`);
          await loadAllData();
          if (state.currentView === 'devices') loadDevicesAndSyncView();
        }
      } catch (_) {}
    };
    const scheduleStandaloneAutoSync = (delayMs = 400) => {
      if (autoSyncTimer) clearTimeout(autoSyncTimer);
      autoSyncTimer = setTimeout(runStandaloneAutoSync, delayMs);
    };
    window.addEventListener('rupeetrack:data-changed', () => scheduleStandaloneAutoSync(400));
    window.addEventListener('online', () => scheduleStandaloneAutoSync(600));
    window.addEventListener('focus', () => scheduleStandaloneAutoSync(600));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') scheduleStandaloneAutoSync(500);
    });
    setTimeout(runStandaloneAutoSync, 1500);
    setInterval(runStandaloneAutoSync, 15000);
  }
});
