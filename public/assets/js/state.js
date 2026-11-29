'use strict';

export const state = {
  transactions: [],
  totalTransactions: 0,
  wallets: [],
  categories: [],
  budgets: [],
  goals: [],
  debts: [],
  recurring: [],
  templates: [],
  summary: null,
  currentView: 'dashboard',
  txnType: 'Expense',
  editingTxnId: null,
  activeGoalId: null,
  activeDebtId: null,
  isSyncing: false,
  pendingSyncCount: 0,
  openConflictsCount: 0,
  currency: localStorage.getItem('mm_currency') || 'INR'
};

export const CURRENCY_META = {
  INR: { symbol: '₹', locale: 'en-IN', label: 'INR (₹)' },
  USD: { symbol: '$', locale: 'en-US', label: 'USD ($)' },
  EUR: { symbol: '€', locale: 'de-DE', label: 'EUR (€)' },
  GBP: { symbol: '£', locale: 'en-GB', label: 'GBP (£)' },
  AED: { symbol: 'AED ', locale: 'en-AE', label: 'AED' },
  JPY: { symbol: '¥', locale: 'ja-JP', label: 'JPY (¥)' }
};

export function getCurrencySymbol() {
  return (CURRENCY_META[state.currency] || CURRENCY_META.INR).symbol;
}

export const ICON_GALLERY = {
  utensils: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2v0a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  coffee: '<path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/><line x1="6" y1="2" x2="6" y2="4"/><line x1="10" y1="2" x2="10" y2="4"/><line x1="14" y1="2" x2="14" y2="4"/>',
  'shopping-bag': '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  car: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
  home: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
  heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  gamepad: '<line x1="6" y1="11" x2="10" y2="11"/><line x1="8" y1="9" x2="8" y2="13"/><line x1="15" y1="12" x2="15.01" y2="12"/><line x1="18" y1="10" x2="18.01" y2="10"/><path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.151A4 4 0 0 0 17.32 5z"/>',
  'graduation-cap': '<path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/>',
  briefcase: '<rect width="20" height="14" x="2" y="7" rx="2" ry="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
  gift: '<polyline points="20 12 20 22 4 22 4 12"/><rect width="20" height="5" x="2" y="7"/><line x1="12" y1="22" x2="12" y2="7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/>',
  tag: '<path d="M12 2H2v10l9.29 9.29c.94.94 2.48.94 3.42 0l6.58-6.58c.94-.94.94-2.48 0-3.42L12 2Z"/><path d="M7 7h.01"/>',
  wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  landmark: '<line x1="3" y1="22" x2="21" y2="22"/><line x1="6" y1="18" x2="6" y2="11"/><line x1="10" y1="18" x2="10" y2="11"/><line x1="14" y1="18" x2="14" y2="11"/><line x1="18" y1="18" x2="18" y2="11"/><polygon points="12 2 20 7 4 7"/>',
  'credit-card': '<rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/>',
  banknote: '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
  smartphone: '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
  zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  sparkles: '<path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/>'
};

export function renderIconBadge(iconName = 'tag', color = '#059669', size = 28) {
  const path = ICON_GALLERY[iconName] || ICON_GALLERY.tag;
  const safeColor = escapeHtml(color || '#059669');
  const svgSize = Math.round(size * 0.54);
  return `<span class="icon-badge" style="width:${size}px;height:${size}px;background:${safeColor};"><svg width="${svgSize}" height="${svgSize}" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">${path}</svg></span>`;
}

export function renderIconGrid(containerId, hiddenInputId, selectedIcon = 'tag') {
  const box = document.getElementById(containerId);
  const input = document.getElementById(hiddenInputId);
  if (!box || !input) return;
  input.value = selectedIcon || 'tag';
  box.innerHTML = Object.keys(ICON_GALLERY).map((key) => `
    <button type="button" class="icon-pick-btn${key === input.value ? ' active' : ''}" data-icon-key="${key}" title="${key}">
      ${renderIconBadge(key, '#3b82f6', 28)}
    </button>
  `).join('');
  box.querySelectorAll('.icon-pick-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      input.value = btn.dataset.iconKey;
      box.querySelectorAll('.icon-pick-btn').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });
}

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatINR(amount) {
  const meta = CURRENCY_META[state.currency] || CURRENCY_META.INR;
  const num = Number(amount || 0);
  const sign = num < 0 ? '-' : '';
  return sign + meta.symbol + Math.abs(num).toLocaleString(meta.locale, {
    minimumFractionDigits: state.currency === 'JPY' ? 0 : 2,
    maximumFractionDigits: state.currency === 'JPY' ? 0 : 2
  });
}

export function formatCompactCurrency(amount, compactThreshold = 100000) {
  const meta = CURRENCY_META[state.currency] || CURRENCY_META.INR;
  const num = Math.abs(Number(amount || 0));
  if (num >= 10000000 && state.currency === 'INR') {
    return `${meta.symbol}${(num / 10000000).toFixed(1).replace(/\.0$/, '')}Cr`;
  }
  if (num >= compactThreshold && state.currency === 'INR') {
    return `${meta.symbol}${(num / 100000).toFixed(1).replace(/\.0$/, '')}L`;
  }
  if (num >= compactThreshold) {
    return `${meta.symbol}${(num / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return meta.symbol + Math.round(num).toLocaleString(meta.locale);
}

export function formatDate(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return escapeHtml(isoStr);
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  });
}

let toastTimer = null;
export function showToast(icon, msg) {
  const t = document.getElementById('toast');
  if (!t) return;
  document.getElementById('toast-icon').textContent = icon;
  document.getElementById('toast-msg').textContent = msg;
  t.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}
