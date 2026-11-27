'use strict';

const STORE_KEY = 'mm_standalone_db_v1';

function defaultDb() {
  return {
    nextId: 100,
    device: {
      device_id: (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `android-${Date.now()}`,
      device_name: 'Android-Phone',
      platform: 'Android',
      fingerprint: 'LOCAL-ANDROID-APK',
      next_sequence: 1,
      created_at: new Date().toISOString()
    },
    wallets: [
      { id: 1, name: 'UPI', color: '#059669', icon: 'smartphone', initial_balance: 0, exclude_from_total: 0 },
      { id: 2, name: 'Cash', color: '#10b981', icon: 'cash', initial_balance: 0, exclude_from_total: 0 },
      { id: 3, name: 'Bank Account', color: '#3b82f6', icon: 'building-columns', initial_balance: 0, exclude_from_total: 0 },
      { id: 4, name: 'Card', color: '#ec4899', icon: 'credit-card', initial_balance: 0, exclude_from_total: 0 }
    ],
    categories: [
      { id: 1, name: 'Food', type: 'Expense', color: '#f59e0b' },
      { id: 2, name: 'Personal', type: 'Expense', color: '#ec4899' },
      { id: 3, name: 'Transportation', type: 'Expense', color: '#14b8a6' },
      { id: 4, name: 'College', type: 'Expense', color: '#6366f1' },
      { id: 5, name: 'Intership', type: 'Expense', color: '#8b5cf6' },
      { id: 6, name: 'Rent', type: 'Expense', color: '#f43f5e' },
      { id: 7, name: 'Bills', type: 'Expense', color: '#3b82f6' },
      { id: 8, name: 'Miscellaneous', type: 'Expense', color: '#64748b' },
      { id: 9, name: 'Work', type: 'Income', color: '#10b981' },
      { id: 10, name: 'Return', type: 'Income', color: '#0284c7' },
      { id: 11, name: 'Gift', type: 'Income', color: '#f97316' },
      { id: 12, name: 'Other', type: 'Income', color: '#94a3b8' }
    ],
    templates: [
      { id: 1, name: 'Chai / Tea', type: 'Expense', category: 'Food', amount: 20, wallet: 'UPI', memo: 'chai' },
      { id: 2, name: 'Canteen Meal', type: 'Expense', category: 'Food', amount: 80, wallet: 'UPI', memo: 'canteen' },
      { id: 3, name: 'Metro / Taxi', type: 'Expense', category: 'Transportation', amount: 50, wallet: 'UPI', memo: 'taxi' }
    ],
    transactions: [],
    budgets: [],
    goals: [],
    debts: [],
    recurring: [],
    devices: [],
    conflicts: [],
    backups: [],
    tags: [],
    settings: {}
  };
}

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? JSON.parse(raw) : defaultDb();
  } catch (_) {
    return defaultDb();
  }
}

function save(db) {
  localStorage.setItem(STORE_KEY, JSON.stringify(db));
}

function toPaise(val) {
  return Math.round(Number(val || 0) * 100);
}

function computeWallets(db) {
  return db.wallets.map((w) => {
    let incP = 0;
    let expP = 0;
    let xOutP = 0;
    let xInP = 0;
    for (const t of db.transactions) {
      const p = toPaise(t.amount);
      if (t.wallet === w.name && t.type === 'Income') incP += p;
      if (t.wallet === w.name && t.type === 'Expense') expP += p;
      if (t.wallet === w.name && t.type === 'Transfer') xOutP += p;
      if (t.transfer_wallet === w.name && t.type === 'Transfer') xInP += p;
    }
    const balP = toPaise(w.initial_balance) + incP - expP - xOutP + xInP;
    return {
      ...w,
      total_income: incP / 100,
      total_expense: expP / 100,
      current_balance: balP / 100
    };
  });
}

function computeSummary(db) {
  let incP = 0;
  let expP = 0;
  const catMap = {};
  const monthMap = {};
  for (const t of db.transactions) {
    const p = toPaise(t.amount);
    const m = String(t.date || '').slice(0, 7);
    if (!monthMap[m]) monthMap[m] = { month: m, incP: 0, expP: 0 };
    if (t.type === 'Income') {
      incP += p;
      monthMap[m].incP += p;
    } else if (t.type === 'Expense') {
      expP += p;
      monthMap[m].expP += p;
      if (!catMap[t.category]) catMap[t.category] = { category: t.category, paise: 0, count: 0 };
      catMap[t.category].paise += p;
      catMap[t.category].count += 1;
    }
  }
  return {
    totalIncome: incP / 100,
    totalExpense: expP / 100,
    netBalance: (incP - expP) / 100,
    byCategory: Object.values(catMap).map((c) => ({ category: c.category, total: c.paise / 100, count: c.count })).sort((a, b) => b.total - a.total),
    wallets: computeWallets(db),
    monthlyTrend: Object.values(monthMap).sort((a, b) => a.month.localeCompare(b.month)).slice(-6).map((m) => ({
      month: m.month,
      income: m.incP / 100,
      expense: m.expP / 100
    })),
    budgets: db.budgets,
    debts: { lentPending: 0, borrowedPending: 0 },
    goals: db.goals
  };
}

export const localStore = {
  getSummary: () => computeSummary(load()),
  getTransactions: (params = {}) => {
    const db = load();
    let list = [...db.transactions].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    if (params.type) list = list.filter((t) => t.type === params.type);
    if (params.wallet) list = list.filter((t) => t.wallet === params.wallet || t.transfer_wallet === params.wallet);
    if (params.category) list = list.filter((t) => t.category === params.category);
    if (params.search) {
      const q = params.search.toLowerCase();
      list = list.filter((t) => (t.memo || '').toLowerCase().includes(q) || (t.category || '').toLowerCase().includes(q));
    }
    return { transactions: list, total: list.length, limit: null, offset: 0 };
  },
  createTransaction: (payload) => {
    const db = load();
    const row = { id: ++db.nextId, currency: 'INR', ...payload, amount: toPaise(payload.amount) / 100 };
    db.transactions.unshift(row);
    save(db);
    return row;
  },
  updateTransaction: (id, payload) => {
    const db = load();
    const idx = db.transactions.findIndex((t) => t.id === Number(id));
    if (idx === -1) return null;
    db.transactions[idx] = { ...db.transactions[idx], ...payload, amount: toPaise(payload.amount) / 100 };
    save(db);
    return db.transactions[idx];
  },
  deleteTransaction: (id) => {
    const db = load();
    db.transactions = db.transactions.filter((t) => t.id !== Number(id));
    save(db);
    return { ok: true };
  },
  getWallets: () => computeWallets(load()),
  createWallet: (payload) => {
    const db = load();
    const w = { id: ++db.nextId, initial_balance: 0, exclude_from_total: 0, ...payload };
    db.wallets.push(w);
    save(db);
    return w;
  },
  deleteWallet: (id) => {
    const db = load();
    db.wallets = db.wallets.filter((w) => w.id !== Number(id));
    save(db);
    return { ok: true };
  },
  getCategories: () => load().categories,
  createCategory: (payload) => {
    const db = load();
    const c = { id: ++db.nextId, color: '#059669', ...payload };
    db.categories.push(c);
    save(db);
    return c;
  },
  getBudgets: () => {
    const db = load();
    const monthPrefix = new Date().toISOString().slice(0, 7);
    return db.budgets.map((b) => {
      const spentP = db.transactions
        .filter((t) => t.type === 'Expense' && String(t.date).startsWith(monthPrefix) && (b.category === 'Overall' || t.category === b.category))
        .reduce((s, t) => s + toPaise(t.amount), 0);
      const spent = spentP / 100;
      const pct = b.monthly_limit > 0 ? Math.round((spent / b.monthly_limit) * 100) : 0;
      return { ...b, spent, remaining: Math.max(0, b.monthly_limit - spent), percentage: pct };
    });
  },
  saveBudget: (payload) => {
    const db = load();
    const existing = db.budgets.find((b) => b.category === payload.category);
    if (existing) existing.monthly_limit = Number(payload.monthly_limit);
    else db.budgets.push({ id: ++db.nextId, ...payload });
    save(db);
    return payload;
  },
  deleteBudget: (id) => {
    const db = load();
    db.budgets = db.budgets.filter((b) => b.id !== Number(id));
    save(db);
    return { ok: true };
  },
  getGoals: () => load().goals.map((g) => ({
    ...g,
    percentage: g.target_amount > 0 ? Math.min(100, Math.round((g.saved_amount / g.target_amount) * 100)) : 0
  })),
  createGoal: (payload) => {
    const db = load();
    const g = { id: ++db.nextId, saved_amount: 0, ...payload };
    db.goals.push(g);
    save(db);
    return g;
  },
  addGoalFunds: (id, amount) => {
    const db = load();
    const g = db.goals.find((x) => x.id === Number(id));
    if (g) g.saved_amount = (toPaise(g.saved_amount) + toPaise(amount)) / 100;
    save(db);
    return g;
  },
  deleteGoal: (id) => {
    const db = load();
    db.goals = db.goals.filter((g) => g.id !== Number(id));
    save(db);
    return { ok: true };
  },
  getDebts: () => load().debts,
  createDebt: (payload) => {
    const db = load();
    const d = { id: ++db.nextId, paid_amount: 0, status: 'Pending', ...payload };
    db.debts.push(d);
    save(db);
    return d;
  },
  payDebt: (id, amount) => {
    const db = load();
    const d = db.debts.find((x) => x.id === Number(id));
    if (d) {
      d.paid_amount = Math.min(d.amount, (toPaise(d.paid_amount) + toPaise(amount)) / 100);
      d.status = d.paid_amount >= d.amount ? 'Settled' : 'Partially Paid';
    }
    save(db);
    return d;
  },
  deleteDebt: (id) => {
    const db = load();
    db.debts = db.debts.filter((d) => d.id !== Number(id));
    save(db);
    return { ok: true };
  },
  getRecurring: () => load().recurring,
  createRecurring: (payload) => {
    const db = load();
    const r = { id: ++db.nextId, active: 1, ...payload };
    db.recurring.push(r);
    save(db);
    return r;
  },
  executeRecurring: (id) => {
    const db = load();
    const r = db.recurring.find((x) => x.id === Number(id));
    if (!r) return null;
    const txn = { id: ++db.nextId, date: new Date().toISOString(), type: r.type, category: r.category, amount: r.amount, wallet: r.wallet, memo: `[Recurring] ${r.name}` };
    db.transactions.unshift(txn);
    save(db);
    return txn;
  },
  toggleRecurring: (id, active) => {
    const db = load();
    const r = db.recurring.find((x) => x.id === Number(id));
    if (r) r.active = active ? 1 : 0;
    save(db);
    return r;
  },
  deleteRecurring: (id) => {
    const db = load();
    db.recurring = db.recurring.filter((r) => r.id !== Number(id));
    save(db);
    return { ok: true };
  },
  getTemplates: () => load().templates,
  createTemplate: (payload) => {
    const db = load();
    const t = { id: ++db.nextId, ...payload };
    db.templates.push(t);
    save(db);
    return t;
  },
  deleteTemplate: (id) => {
    const db = load();
    db.templates = db.templates.filter((t) => t.id !== Number(id));
    save(db);
    return { ok: true };
  },
  getCurrentDevice: () => load().device,
  listDevices: () => load().devices,
  listConflicts: () => load().conflicts,
  listBackups: () => load().backups,
  listSyncSessions: () => [],
  listTags: () => load().tags || [],
  createTag: (name, color = '#059669') => {
    const db = load();
    if (!db.tags) db.tags = [];
    const t = { id: ++db.nextId, name, color, created_at: new Date().toISOString() };
    db.tags.push(t);
    save(db);
    return t;
  },
  deleteTag: (id) => {
    const db = load();
    db.tags = (db.tags || []).filter((t) => t.id !== Number(id));
    save(db);
    return { ok: true };
  },
  getSettings: () => load().settings || {},
  updateSettings: (settings) => {
    const db = load();
    db.settings = { ...(db.settings || {}), ...settings };
    save(db);
    return db.settings;
  },
  getDiagnostics: () => ({
    mdns_service: '_expensetracker._tcp.local',
    multicast_address: '224.0.0.251:41234',
    local_interfaces: [],
    paired_peers: [],
    guidance: 'Standalone Android APK mode active. Connect to your PC Wi-Fi IP under Devices & Sync to pair.'
  })
};
