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
      { id: 2, name: 'Metro / Taxi', type: 'Expense', category: 'Transportation', amount: 50, wallet: 'UPI', memo: 'taxi' }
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
      if (t.wallet === w.name && t.type === 'Transfer') xOutP += p + toPaise(t.fee || 0);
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

function computeSummary(db, { from, to, tag } = {}) {
  const wallets = computeWallets(db);
  const cleanTag = tag ? String(tag).replace(/^#/, '').trim().toLowerCase() : '';
  const matchTag = (t) => !cleanTag || String(t.memo || '').toLowerCase().includes(`#${cleanTag}`) || String(t.notes || '').toLowerCase().includes(`#${cleanTag}`);
  const matchRange = (t) => {
    const d = String(t.date || '');
    if (from && d < from) return false;
    if (to && d > `${to}T23:59:59.999Z`) return false;
    return matchTag(t);
  };

  let incP = 0;
  let expP = 0;
  const catMap = {};
  const monthMap = {};
  for (const t of db.transactions) {
    if (!matchRange(t)) continue;
    const p = toPaise(t.amount);
    const m = String(t.date || '').slice(0, 7) || '2026-01';
    if (!monthMap[m]) monthMap[m] = { month: m, incP: 0, expP: 0 };
    if (t.type === 'Income') { incP += p; monthMap[m].incP += p; }
    if (t.type === 'Expense') {
      expP += p;
      monthMap[m].expP += p;
      if (!catMap[t.category]) catMap[t.category] = { category: t.category, paise: 0, count: 0 };
      catMap[t.category].paise += p;
      catMap[t.category].count += 1;
    }
  }

  const now = new Date();
  const curMonth = now.toISOString().slice(0, 7);
  const prevDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const prevMonth = prevDate.toISOString().slice(0, 7);
  let curExp = 0; let prevExp = 0; let curInc = 0;
  const curCat = {}; const prevCat = {};
  for (const t of db.transactions) {
    if (!matchTag(t)) continue;
    const ym = String(t.date || '').slice(0, 7);
    const amt = Number(t.amount || 0);
    if (ym === curMonth) {
      if (t.type === 'Expense') { curExp += amt; curCat[t.category] = (curCat[t.category] || 0) + amt; }
      if (t.type === 'Income') curInc += amt;
    } else if (ym === prevMonth && t.type === 'Expense') {
      prevExp += amt;
      prevCat[t.category] = (prevCat[t.category] || 0) + amt;
    }
  }
  const dayOfMonth = Math.max(1, now.getUTCDate());
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const dailyBurnRate = Math.round((curExp / dayOfMonth) * 100) / 100;
  const projectedMonthExpense = Math.round(dailyBurnRate * daysInMonth * 100) / 100;
  const expenseDelta = Math.round((curExp - prevExp) * 100) / 100;
  const expenseDeltaPct = prevExp > 0 ? Math.round((expenseDelta / prevExp) * 1000) / 10 : null;
  const savingsRatePct = curInc > 0 ? Math.round(((curInc - curExp) / curInc) * 1000) / 10 : null;
  const topMovers = [...new Set([...Object.keys(curCat), ...Object.keys(prevCat)])]
    .map((category) => {
      const current = Math.round((curCat[category] || 0) * 100) / 100;
      const previous = Math.round((prevCat[category] || 0) * 100) / 100;
      const delta = Math.round((current - previous) * 100) / 100;
      return { category, current, previous, delta, deltaPct: previous > 0 ? Math.round((delta / previous) * 1000) / 10 : null };
    })
    .filter((m) => Math.abs(m.delta) >= 0.01)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    .slice(0, 4);

  const monthlyTrend = Object.values(monthMap).sort((a, b) => a.month.localeCompare(b.month)).slice(-6).map((m) => ({
    month: m.month,
    income: m.incP / 100,
    expense: m.expP / 100
  }));

  const currentNetWorth = Math.round(
    wallets.filter((w) => !w.exclude_from_total).reduce((s, w) => s + Number(w.current_balance || 0), 0) * 100
  ) / 100;
  const netWorthTrend = [];
  let running = currentNetWorth;
  for (let i = monthlyTrend.length - 1; i >= 0; i -= 1) {
    const m = monthlyTrend[i];
    netWorthTrend.unshift({ month: m.month, netWorth: Math.round(running * 100) / 100, income: m.income, expense: m.expense });
    running -= (m.income - m.expense);
  }

  const todayStr = now.toISOString().slice(0, 10);
  const untilStr = new Date(now.getTime() + 3 * 86400000).toISOString().slice(0, 10);
  const upcomingBills = (db.recurring || [])
    .filter((r) => r.active && r.next_run_date && r.next_run_date <= untilStr)
    .map((r) => {
      const daysUntil = Math.round((new Date(`${r.next_run_date}T00:00:00Z`) - new Date(`${todayStr}T00:00:00Z`)) / 86400000);
      return { ...r, days_until: daysUntil, overdue: daysUntil < 0 };
    });

  return {
    totalIncome: incP / 100,
    totalExpense: expP / 100,
    netBalance: (!from && !to && !cleanTag) ? currentNetWorth : (incP - expP) / 100,
    byCategory: Object.values(catMap).map((c) => ({ category: c.category, total: c.paise / 100, count: c.count })).sort((a, b) => b.total - a.total),
    wallets,
    monthlyTrend,
    budgets: db.budgets,
    debts: { lentPending: 0, borrowedPending: 0 },
    goals: db.goals,
    insights: {
      currentMonthExpense: Math.round(curExp * 100) / 100,
      previousMonthExpense: Math.round(prevExp * 100) / 100,
      expenseDelta,
      expenseDeltaPct,
      currentMonthIncome: Math.round(curInc * 100) / 100,
      savingsRatePct,
      dailyBurnRate,
      projectedMonthExpense,
      topMovers,
      netWorthTrend
    },
    upcomingBills
  };
}

function notifyPeerRevokeAndCleanup(target) {
  if (!target || !target.host || !target.port) return;
  const targetUrl = `http://${target.host}:${target.port}`;
  if (localStorage.getItem('mm_server_url') === targetUrl) {
    localStorage.removeItem('mm_server_url');
  }
  const self = localStore.getCurrentDevice();
  fetch(`${targetUrl}/api/devices/${encodeURIComponent(self.device_id)}/revoke`, { method: 'POST' }).catch(() => {});
}

export const localStore = {
  getSummary: (params = {}) => computeSummary(load(), params),
  getTransactions: (params = {}) => {
    const db = load();
    let list = [...db.transactions].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    if (params.type) list = list.filter((t) => t.type === params.type);
    if (params.wallet) list = list.filter((t) => t.wallet === params.wallet || t.transfer_wallet === params.wallet);
    if (params.category) list = list.filter((t) => t.category === params.category);
    if (params.tag) {
      const cleanTag = String(params.tag).replace(/^#/, '').trim().toLowerCase();
      if (cleanTag) {
        list = list.filter((t) => String(t.memo || '').toLowerCase().includes(`#${cleanTag}`) || String(t.notes || '').toLowerCase().includes(`#${cleanTag}`));
      }
    }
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
  createSplitExpense: (payload) => {
    const db = load();
    const total = Number(payload.total_amount ?? payload.amount);
    const split = payload.split || {};
    const person = String(split.person || payload.person || '').trim();
    const myShare = Number(split.my_share ?? payload.my_share) || Math.round((total / (Number(split.ways) || 2)) * 100) / 100;
    const lent = Math.round((total - myShare) * 100) / 100;
    const baseMemo = String(payload.memo || '').trim();
    const transaction = {
      id: ++db.nextId,
      currency: payload.currency || 'INR',
      ...payload,
      type: 'Expense',
      amount: myShare,
      memo: baseMemo ? `${baseMemo} (Split w/ ${person})` : `Split bill with ${person}`
    };
    const debt = {
      id: ++db.nextId,
      person,
      type: 'Lent',
      amount: lent,
      paid_amount: 0,
      status: 'Pending',
      due_date: split.due_date || null,
      note: split.note || `Split from ${payload.category || 'Expense'}`
    };
    db.transactions.unshift(transaction);
    db.debts.push(debt);
    save(db);
    return { transaction, debt, total_amount: total, my_share: myShare, lent_amount: lent };
  },
  bulkTransactions: ({ action, ids = [], category, tag } = {}) => {
    const db = load();
    const idSet = new Set(ids.map(Number));
    let affected = 0;
    if (action === 'delete') {
      const before = db.transactions.length;
      db.transactions = db.transactions.filter((t) => !idSet.has(t.id));
      affected = before - db.transactions.length;
    } else if (action === 'category' && category) {
      db.transactions.forEach((t) => {
        if (idSet.has(t.id) && t.type !== 'Transfer') { t.category = category; affected += 1; }
      });
    } else if (action === 'tag' && tag) {
      const token = `#${String(tag).replace(/^#/, '').trim()}`;
      db.transactions.forEach((t) => {
        if (idSet.has(t.id)) {
          if (!String(t.memo || '').toLowerCase().includes(token.toLowerCase())) {
            t.memo = `${t.memo ? `${t.memo} ` : ''}${token}`.trim();
          }
          affected += 1;
        }
      });
    }
    save(db);
    return { ok: true, action, affected };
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
    const w = { id: ++db.nextId, initial_balance: 0, exclude_from_total: 0, archived: 0, icon: 'wallet', ...payload };
    db.wallets.push(w);
    save(db);
    return w;
  },
  updateWallet: (id, payload) => {
    const db = load();
    const idx = db.wallets.findIndex((w) => w.id === Number(id));
    if (idx === -1) throw new Error('Wallet not found');
    const oldName = db.wallets[idx].name;
    db.wallets[idx] = { ...db.wallets[idx], ...payload, id: Number(id) };
    if (payload.name && payload.name !== oldName) {
      db.transactions.forEach((t) => {
        if (t.wallet === oldName) t.wallet = payload.name;
        if (t.transfer_wallet === oldName) t.transfer_wallet = payload.name;
      });
    }
    save(db);
    return computeWallets(db).find((w) => w.id === Number(id));
  },
  adjustWalletBalance: (id, targetBalance) => {
    const db = load();
    const w = computeWallets(db).find((item) => item.id === Number(id));
    if (!w) throw new Error('Wallet not found');
    const diff = Math.round((Number(targetBalance) - Number(w.current_balance || 0)) * 100) / 100;
    let adjustment = null;
    if (Math.abs(diff) >= 0.01) {
      adjustment = {
        id: ++db.nextId,
        date: new Date().toISOString(),
        type: diff > 0 ? 'Income' : 'Expense',
        category: 'Miscellaneous',
        amount: Math.abs(diff),
        currency: 'INR',
        memo: 'Balance Adjustment',
        wallet: w.name
      };
      db.transactions.unshift(adjustment);
      save(db);
    }
    return { wallet: computeWallets(load()).find((item) => item.id === Number(id)), adjustment };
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
    const c = {
      id: ++db.nextId,
      color: '#059669',
      parent_id: payload.parent_id ? Number(payload.parent_id) : null,
      ...payload
    };
    db.categories.push(c);
    save(db);
    return c;
  },
  updateCategory: (id, payload) => {
    const db = load();
    let updated = null;
    db.categories = db.categories.map((c) => {
      if (c.id !== Number(id)) return c;
      const oldName = c.name;
      updated = {
        ...c,
        ...(payload.name !== undefined ? { name: String(payload.name).trim() } : {}),
        ...(payload.color !== undefined ? { color: payload.color } : {}),
        ...(payload.parent_id !== undefined ? { parent_id: payload.parent_id ? Number(payload.parent_id) : null } : {})
      };
      if (updated.name !== oldName) {
        db.transactions = db.transactions.map((t) => (t.category === oldName ? { ...t, category: updated.name } : t));
        db.budgets = db.budgets.map((b) => (b.category === oldName ? { ...b, category: updated.name } : b));
      }
      return updated;
    });
    save(db);
    return updated;
  },
  deleteCategory: (id) => {
    const db = load();
    const numId = Number(id);
    db.categories = db.categories.filter((c) => c.id !== numId && c.parent_id !== numId);
    save(db);
    return { ok: true };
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
  getUpcomingRecurring: (days = 3) => {
    const db = load();
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    const untilStr = new Date(now.getTime() + Number(days || 3) * 86400000).toISOString().slice(0, 10);
    return (db.recurring || [])
      .filter((r) => r.active && r.next_run_date && r.next_run_date <= untilStr)
      .map((r) => {
        const daysUntil = Math.round((new Date(`${r.next_run_date}T00:00:00Z`) - new Date(`${todayStr}T00:00:00Z`)) / 86400000);
        return { ...r, days_until: daysUntil, overdue: daysUntil < 0 };
      });
  },
  processDueRecurring: () => {
    const db = load();
    const todayStr = new Date().toISOString().slice(0, 10);
    const posted = [];
    const advanceDate = (dStr, freq) => {
      const d = new Date(`${dStr}T00:00:00Z`);
      if (freq === 'daily') d.setUTCDate(d.getUTCDate() + 1);
      else if (freq === 'weekly') d.setUTCDate(d.getUTCDate() + 7);
      else if (freq === 'yearly') d.setUTCFullYear(d.getUTCFullYear() + 1);
      else d.setUTCMonth(d.getUTCMonth() + 1);
      return d.toISOString().slice(0, 10);
    };
    for (const r of db.recurring || []) {
      let guard = 0;
      while (r.active && r.auto_post && r.next_run_date && r.next_run_date <= todayStr && guard < 12) {
        const txn = {
          id: ++db.nextId,
          date: `${r.next_run_date}T09:00:00.000Z`,
          type: r.type,
          category: r.category,
          amount: r.amount,
          wallet: r.wallet,
          memo: `[Recurring] ${r.name}`
        };
        db.transactions.unshift(txn);
        posted.push(txn);
        r.last_run_date = txn.date;
        r.next_run_date = advanceDate(r.next_run_date, r.frequency);
        guard += 1;
      }
    }
    if (posted.length > 0) save(db);
    return { postedCount: posted.length, transactions: posted };
  },
  createRecurring: (payload) => {
    const db = load();
    const r = { id: ++db.nextId, active: 1, auto_post: payload.auto_post ? 1 : 0, ...payload };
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
  toggleRecurring: (id, active, autoPost) => {
    const db = load();
    const r = db.recurring.find((x) => x.id === Number(id));
    if (r) {
      if (active !== undefined) r.active = active ? 1 : 0;
      if (autoPost !== undefined) r.auto_post = autoPost ? 1 : 0;
    }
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
  updateTemplate: (id, payload) => {
    const db = load();
    const idx = db.templates.findIndex((t) => t.id === Number(id));
    if (idx === -1) throw new Error('Preset not found');
    db.templates[idx] = { ...db.templates[idx], ...payload, id: Number(id) };
    save(db);
    return db.templates[idx];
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
  discoverNearby: async (onProgress) => {
    const self = localStore.getCurrentDevice();
    let savedHost = '';
    let savedPort = 18473;
    const saved = localStorage.getItem('mm_server_url');
    if (saved) {
      try {
        const u = new URL(saved);
        savedHost = u.hostname;
        savedPort = Number(u.port) || 18473;
      } catch {}
    }

    // Prefer instant native Android Java UDP + exact-subnet LAN discovery when available
    if (typeof window !== 'undefined' && window.RupeeTrackDiscovery && typeof window.RupeeTrackDiscovery.discoverNearby === 'function') {
      try {
        if (typeof window.RupeeTrackDiscovery.setLocalDevice === 'function') {
          window.RupeeTrackDiscovery.setLocalDevice(self.device_id, self.device_name, self.fingerprint || 'ANDROID');
        }
      } catch {}
      return new Promise((resolve) => {
        const found = [];
        const seenIds = new Set();
        let settled = false;
        const finish = (list) => {
          if (settled) return;
          settled = true;
          clearTimeout(guardTimer);
          window.__onNearbyPeerFound = null;
          window.__onNearbyScanDone = null;
          resolve(list);
        };
        const guardTimer = setTimeout(() => finish([...found]), 8500);
        window.__onNearbyPeerFound = (peer) => {
          if (peer && peer.device_id && peer.device_id !== self.device_id && !seenIds.has(peer.device_id)) {
            seenIds.add(peer.device_id);
            found.push(peer);
            if (onProgress) onProgress([...found]);
          }
        };
        window.__onNearbyScanDone = (allPeers) => {
          if (Array.isArray(allPeers)) {
            allPeers.forEach((peer) => {
              if (peer && peer.device_id && peer.device_id !== self.device_id && !seenIds.has(peer.device_id)) {
                seenIds.add(peer.device_id);
                found.push(peer);
              }
            });
          }
          if (onProgress && found.length > 0) onProgress([...found]);
          finish([...found]);
        };
        try {
          window.RupeeTrackDiscovery.discoverNearby(savedHost, savedPort);
        } catch {
          finish([...found]);
        }
      });
    }

    // Fallback JS HTTP probe (smaller batches & generous timeout so WebView socket pool isn't starved)
    const found = [];
    const seenIds = new Set();
    const probeHost = async (host, port = 18473) => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1200);
      try {
        const res = await fetch(`http://${host}:${port}/api/devices/self`, { signal: ctrl.signal });
        if (!res.ok) return;
        const dev = await res.json();
        if (dev && dev.device_id && dev.device_id !== self.device_id && !seenIds.has(dev.device_id)) {
          seenIds.add(dev.device_id);
          found.push({ ...dev, host, port, can_accept_http: true });
          if (onProgress) onProgress([...found]);
        }
      } catch {} finally {
        clearTimeout(timer);
      }
    };

    if (savedHost) {
      await probeHost(savedHost, savedPort);
    }

    // Check USB-tunneled / loopback server (adb reverse tcp:18473 tcp:18473) first
    await probeHost('127.0.0.1', 18473);
    if (found.length > 0) return found;

    const prefixes = ['192.168.1', '192.168.0', '192.168.29', '192.168.43', '10.0.0', '172.20.10', '192.168.2', '192.168.31', '192.168.137'];
    for (const prefix of prefixes) {
      for (let start = 1; start <= 254; start += 8) {
        const batch = [];
        for (let i = start; i < Math.min(255, start + 8); i += 1) {
          batch.push(probeHost(`${prefix}.${i}`, 18473));
        }
        await Promise.all(batch);
        if (found.length > 0) break;
      }
      if (found.length > 0) break;
    }
    return found;
  },
  pairWithNearbyHost: async (host, port = 18473) => {
    const baseUrl = `http://${host}:${port}`;
    const createRes = await fetch(`${baseUrl}/api/pairing/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host, port })
    });
    if (!createRes.ok) throw new Error('Could not start pairing with device');
    const inv = await createRes.json();
    const joined = await localStore.joinRemotePairing(inv.qr_payload);
    await fetch(`${baseUrl}/api/pairing/${inv.session_id}/approve`, { method: 'POST' });
    return joined;
  },
  _outgoingPairs: {},
  initiatePairing: async (peer) => {
    const host = String(peer?.host || '').trim();
    const port = Number(peer?.port) || 18473;
    if (!host) throw new Error('Target device IP is required');
    const self = localStore.getCurrentDevice();
    let ephPubHex = '';
    let keyPair = null;
    try {
      if (typeof crypto !== 'undefined' && crypto.subtle) {
        keyPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
        const raw = new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey));
        ephPubHex = Array.from(raw).map((b) => b.toString(16).padStart(2, '0')).join('');
      }
    } catch {}
    if (!ephPubHex) {
      throw new Error('Secure ECDH key generation unavailable on this device');
    }

    const res = await fetch(`http://${host}:${port}/api/pairing/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: self.device_id,
        device_name: self.device_name,
        platform: self.platform,
        public_key: `apk-${self.device_id}`,
        fingerprint: self.fingerprint,
        ephemeral_public_key: ephPubHex,
        host: (self.lan_ips && self.lan_ips[0]) || null,
        port: 0
      })
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.session_id) {
      throw new Error(json.error || `Could not reach ${peer?.device_name || host}`);
    }
    localStore._outgoingPairs[json.session_id] = { host, port, keyPair, targetName: peer?.device_name || host };
    return {
      mode: 'http',
      status: 'Pending',
      session_id: json.session_id,
      verification_code: json.verification_code,
      expires_at: json.expires_at,
      target_name: peer?.device_name || host,
      target_platform: peer?.platform || 'Desktop',
      host,
      port
    };
  },
  pollOutgoingPairing: async (sessionId) => {
    const tracked = localStore._outgoingPairs[sessionId];
    if (!tracked) return { status: 'Expired', session_id: sessionId };
    const { host, port, keyPair } = tracked;
    const baseUrl = `http://${host}:${port}`;
    const res = await fetch(`${baseUrl}/api/pairing/request/${encodeURIComponent(sessionId)}/status`);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || 'Failed to check pairing status');

    if (json.status === 'Completed' && json.device) {
      let sharedSecretHex = '';
      try {
        if (keyPair && json.ephemeral_public_key && typeof crypto !== 'undefined' && crypto.subtle) {
          const hex = String(json.ephemeral_public_key);
          const remoteBytes = new Uint8Array(hex.match(/.{1,2}/g).map((b) => parseInt(b, 16)));
          const remoteKey = await crypto.subtle.importKey('raw', remoteBytes, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
          const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: remoteKey }, keyPair.privateKey, 256);
          sharedSecretHex = Array.from(new Uint8Array(bits)).map((b) => b.toString(16).padStart(2, '0')).join('');
        }
      } catch {}

      delete localStore._outgoingPairs[sessionId];
      localStorage.setItem('mm_server_url', baseUrl);
      const db = load();
      const peerId = json.device.device_id || `peer-${host}`;
      const existing = (db.devices || []).find((d) => d.device_id === peerId);
      const pairedPeer = {
        device_id: peerId,
        device_name: json.device.device_name || tracked.targetName || `PC (${host})`,
        platform: json.device.platform || 'Desktop',
        fingerprint: json.device.fingerprint || 'LAN',
        shared_secret: sharedSecretHex,
        host,
        port,
        status: 'Paired',
        last_sync_at: null
      };
      db.devices = existing
        ? db.devices.map((d) => (d.device_id === peerId ? { ...d, ...pairedPeer } : d))
        : [...(db.devices || []), pairedPeer];
      save(db);
      return { status: 'Completed', session_id: sessionId, device: pairedPeer };
    }

    if (json.status === 'Rejected' || json.status === 'Expired') {
      delete localStore._outgoingPairs[sessionId];
    }
    return json;
  },
  acceptIncomingPairing: async (req) => {
    if (!req || !req.host || !req.port || !req.session_id || !req.pairing_token) {
      throw new Error('Invalid incoming pairing request');
    }
    return localStore.joinRemotePairing(req);
  },
  declineIncomingPairing: async (req) => {
    if (req && req.host && req.port && req.session_id) {
      await fetch(`http://${req.host}:${req.port}/api/pairing/${encodeURIComponent(req.session_id)}/reject`, {
        method: 'POST'
      }).catch(() => {});
    }
    return { status: 'Rejected' };
  },
  getDiagnostics: () => ({
    mdns_service: '_expensetracker._tcp.local',
    multicast_address: '224.0.0.251:41234',
    local_interfaces: [],
    paired_peers: (load().devices || []).filter((d) => d.status === 'Paired'),
    guidance: 'Standalone Android APK mode active. Pair via QR Code or enter your PC Wi-Fi URL below.'
  }),
  getCurrentDevice: () => {
    const db = load();
    if (!db.selfDevice) {
      const rand = Math.random().toString(16).slice(2, 10);
      db.selfDevice = {
        device_id: `android-${rand}`,
        device_name: 'Android-Phone',
        platform: 'Android',
        fingerprint: rand.toUpperCase()
      };
      save(db);
    }
    let lanIps = [];
    try {
      if (typeof window !== 'undefined' && window.RupeeTrackDiscovery) {
        if (typeof window.RupeeTrackDiscovery.setLocalDevice === 'function') {
          window.RupeeTrackDiscovery.setLocalDevice(db.selfDevice.device_id, db.selfDevice.device_name, db.selfDevice.fingerprint || 'ANDROID');
        }
        if (typeof window.RupeeTrackDiscovery.getLocalIps === 'function') {
          lanIps = JSON.parse(window.RupeeTrackDiscovery.getLocalIps() || '[]');
        }
      }
    } catch {}
    return { ...db.selfDevice, lan_ips: lanIps, port: 0 };
  },
  renameCurrentDevice: (device_name) => {
    const db = load();
    const self = localStore.getCurrentDevice();
    db.selfDevice = { ...self, device_name: String(device_name || 'Android-Phone').trim() };
    save(db);
    try {
      if (typeof window !== 'undefined' && window.RupeeTrackDiscovery && typeof window.RupeeTrackDiscovery.setLocalDevice === 'function') {
        window.RupeeTrackDiscovery.setLocalDevice(db.selfDevice.device_id, db.selfDevice.device_name, db.selfDevice.fingerprint || 'ANDROID');
      }
    } catch {}
    return db.selfDevice;
  },
  listDevices: () => load().devices || [],
  renameDevice: (id, device_name) => {
    const db = load();
    db.devices = (db.devices || []).map((d) => (d.device_id === id ? { ...d, device_name } : d));
    save(db);
    return { ok: true };
  },
  deleteDevice: async (id) => {
    const db = load();
    const target = (db.devices || []).find((d) => d.device_id === id);
    db.devices = (db.devices || []).filter((d) => d.device_id !== id);
    save(db);
    notifyPeerRevokeAndCleanup(target);
    return { ok: true };
  },
  pauseDevice: (id) => {
    const db = load();
    db.devices = (db.devices || []).map((d) => (d.device_id === id ? { ...d, status: 'Paused' } : d));
    save(db);
    return { ok: true };
  },
  resumeDevice: (id) => {
    const db = load();
    db.devices = (db.devices || []).map((d) => (d.device_id === id ? { ...d, status: 'Paired' } : d));
    save(db);
    return { ok: true };
  },
  revokeDevice: async (id) => {
    const db = load();
    const target = (db.devices || []).find((d) => d.device_id === id);
    db.devices = (db.devices || []).map((d) => (d.device_id === id ? { ...d, status: 'Revoked' } : d));
    save(db);
    notifyPeerRevokeAndCleanup(target);
    return { ok: true };
  },
  createPairing: () => {
    const self = localStore.getCurrentDevice();
    const session_id = `pair-${Date.now()}`;
    const pairing_token = Math.random().toString(36).slice(2, 10).toUpperCase();
    let netHost = '0.0.0.0';
    let netPort = 18473;
    try {
      const saved = localStorage.getItem('mm_server_url');
      if (saved) {
        const u = new URL(saved);
        netHost = u.hostname;
        netPort = Number(u.port) || 18473;
      }
    } catch {}
    const qr_payload = {
      session_id,
      pairing_token,
      device_id: self.device_id,
      device_name: self.device_name,
      platform: self.platform,
      fingerprint: self.fingerprint,
      host: netHost,
      port: netPort
    };
    return {
      session_id,
      pairing_token,
      qr_payload,
      qr_json: JSON.stringify(qr_payload, null, 2),
      expires_at: new Date(Date.now() + 5 * 60000).toISOString()
    };
  },
  approvePairing: () => ({ status: 'Paired' }),
  rejectPairing: () => ({ status: 'Rejected' }),
  joinRemotePairing: async (qr_payload) => {
    if (!qr_payload || !qr_payload.host || !qr_payload.port) {
      throw new Error('QR payload must include host and port');
    }
    const targetHost = qr_payload.host;
    const targetPort = qr_payload.port;
    const self = localStore.getCurrentDevice();
    const baseUrl = `http://${targetHost}:${targetPort}`;
    let ephPubHex = qr_payload.ephemeral_public_key || '';
    try {
      if (typeof crypto !== 'undefined' && crypto.subtle) {
        const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
        const raw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
        ephPubHex = Array.from(raw).map((b) => b.toString(16).padStart(2, '0')).join('');
      }
    } catch {}

    const res = await fetch(`${baseUrl}/api/pairing/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: qr_payload.session_id,
        pairing_token: qr_payload.pairing_token,
        device_id: self.device_id,
        device_name: self.device_name,
        platform: self.platform,
        public_key: `apk-${self.device_id}`,
        fingerprint: self.fingerprint,
        ephemeral_public_key: ephPubHex,
        host: null,
        port: null
      })
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Pairing failed');

    localStorage.setItem('mm_server_url', baseUrl);
    const db = load();
    const peerId = qr_payload.device_id || `peer-${targetHost}`;
    const existing = (db.devices || []).find((d) => d.device_id === peerId);
    const peer = {
      device_id: peerId,
      device_name: qr_payload.device_name || `PC (${targetHost})`,
      platform: qr_payload.platform || 'Windows',
      fingerprint: qr_payload.fingerprint || 'LAN',
      host: targetHost,
      port: targetPort,
      status: 'Paired',
      last_sync_at: null
    };
    db.devices = existing
      ? db.devices.map((d) => (d.device_id === peerId ? { ...d, ...peer } : d))
      : [...(db.devices || []), peer];
    save(db);
    return { status: 'Paired', device: peer, remote_session: json };
  },
  syncPeer: async (id) => {
    const db = load();
    const peer = (db.devices || []).find((d) => d.device_id === id);
    if (!peer) throw new Error('Paired device not found');
    if (peer.status !== 'Paired') throw new Error(`Cannot sync: device is ${peer.status}`);

    const candidates = [];
    if (peer.host && peer.port) candidates.push({ host: peer.host, port: peer.port });
    const savedUrl = localStorage.getItem('mm_server_url');
    if (savedUrl) {
      try {
        const u = new URL(savedUrl);
        candidates.push({ host: u.hostname, port: Number(u.port) || 18473 });
      } catch {}
    }
    candidates.push({ host: '127.0.0.1', port: 18473 });

    let baseUrl = '';
    for (const c of candidates) {
      const url = `http://${c.host}:${c.port}`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1500);
      try {
        const h = await fetch(`${url}/api/health`, { signal: ctrl.signal });
        clearTimeout(timer);
        if (h.ok) {
          baseUrl = url;
          peer.host = c.host;
          peer.port = c.port;
          localStorage.setItem('mm_server_url', url);
          break;
        }
      } catch {
        clearTimeout(timer);
      }
    }

    const now = new Date().toISOString();
    if (!baseUrl) {
      db.syncSessions = [
        { id: db.nextId++, status: 'Failed', pulled_count: 0, pushed_count: 0, conflicts_count: 0, started_at: now, error_message: 'Device unreachable — check Wi-Fi or USB' },
        ...(db.syncSessions || [])
      ];
      save(db);
      throw new Error('Device unreachable — check Wi-Fi or USB');
    }

    let pulled = 0;
    let pushed = 0;
    try {
      const [remoteRes, walletsRes, catsRes] = await Promise.all([
        fetch(`${baseUrl}/api/transactions?limit=2000`),
        fetch(`${baseUrl}/api/wallets`),
        fetch(`${baseUrl}/api/categories`)
      ]);
      if (!remoteRes.ok) throw new Error(`Sync failed (${remoteRes.status})`);
      const remoteData = await remoteRes.json();
      const remoteTxns = remoteData.transactions || [];
      if (walletsRes.ok) db.wallets = await walletsRes.json();
      if (catsRes.ok) db.categories = await catsRes.json();

      const sig = (t) => `${String(t.date || '').slice(0, 16)}|${t.type}|${Number(t.amount).toFixed(2)}|${t.category || ''}|${t.wallet || ''}|${t.memo || ''}`;
      const localSigs = new Set(db.transactions.map(sig));
      const remoteSigs = new Set(remoteTxns.map(sig));

      for (const rt of remoteTxns) {
        if (!localSigs.has(sig(rt))) {
          db.transactions.push({ ...rt, id: db.nextId++, _synced: true });
          pulled += 1;
        }
      }
      for (const lt of db.transactions) {
        if (!remoteSigs.has(sig(lt))) {
          const pushRes = await fetch(`${baseUrl}/api/transactions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              date: lt.date,
              type: lt.type,
              category: lt.category,
              amount: lt.amount,
              wallet: lt.wallet,
              transfer_wallet: lt.transfer_wallet || null,
              memo: lt.memo || '',
              notes: lt.notes || '',
              fee: lt.fee || 0
            })
          });
          if (!pushRes.ok) {
            const errJson = await pushRes.json().catch(() => ({}));
            throw new Error(errJson.error || `Push failed (${pushRes.status})`);
          }
          pushed += 1;
        }
      }

      const self = localStore.getCurrentDevice();
      await fetch(`${baseUrl}/api/sync/client-ack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device_id: self.device_id, pulled, pushed })
      }).catch(() => {});

      db.devices = (db.devices || []).map((d) => (d.device_id === id ? { ...d, host: peer.host, port: peer.port, last_sync_at: now } : d));
      db.syncSessions = [
        { id: db.nextId++, status: 'Completed', pulled_count: pulled, pushed_count: pushed, conflicts_count: 0, started_at: now },
        ...(db.syncSessions || [])
      ];
      save(db);
      return { pulled, pushed, conflicts: 0 };
    } catch (err) {
      db.syncSessions = [
        { id: db.nextId++, status: 'Failed', pulled_count: pulled, pushed_count: pushed, conflicts_count: 0, started_at: now, error_message: err.message },
        ...(db.syncSessions || [])
      ];
      save(db);
      throw err;
    }
  },
  listConflicts: () => load().conflicts || [],
  resolveConflict: (id) => {
    const db = load();
    db.conflicts = (db.conflicts || []).filter((c) => c.id !== Number(id));
    save(db);
    return { ok: true };
  },
  listBackups: () => load().backups || [],
  createBackup: (passphrase) => {
    const db = load();
    const snapshot = JSON.stringify({ transactions: db.transactions, wallets: db.wallets, budgets: db.budgets, goals: db.goals, debts: db.debts });
    const encoded = btoa(unescape(encodeURIComponent(JSON.stringify({ v: 1, hint: String(passphrase).slice(0, 2), data: snapshot }))));
    const entry = {
      id: db.nextId++,
      filename: `backup-${new Date().toISOString().slice(0, 10)}.mmbak`,
      created_at: new Date().toISOString(),
      size_bytes: encoded.length,
      counts: { transactions: db.transactions.length, wallets: db.wallets.length, budgets: db.budgets.length },
      encrypted_data: encoded
    };
    db.backups = [entry, ...(db.backups || [])];
    save(db);
    return entry;
  },
  previewBackup: (encrypted_data) => {
    const parsed = JSON.parse(decodeURIComponent(escape(atob(String(encrypted_data).trim()))));
    const inner = JSON.parse(parsed.data);
    return {
      exported_at: new Date().toISOString(),
      counts: { transactions: (inner.transactions || []).length, wallets: (inner.wallets || []).length, budgets: (inner.budgets || []).length }
    };
  },
  restoreBackup: (encrypted_data) => {
    const parsed = JSON.parse(decodeURIComponent(escape(atob(String(encrypted_data).trim()))));
    const inner = JSON.parse(parsed.data);
    const db = load();
    if (Array.isArray(inner.transactions)) db.transactions = inner.transactions;
    if (Array.isArray(inner.wallets)) db.wallets = inner.wallets;
    if (Array.isArray(inner.budgets)) db.budgets = inner.budgets;
    if (Array.isArray(inner.goals)) db.goals = inner.goals;
    if (Array.isArray(inner.debts)) db.debts = inner.debts;
    save(db);
    return { counts: { transactions: db.transactions.length } };
  },
  listYears: (mode = 'calendar') => {
    const db = load();
    const m = mode === 'fy' ? 'fy' : 'calendar';
    const keyOf = (iso) => {
      const y = parseInt(String(iso || '').slice(0, 4), 10);
      const mo = parseInt(String(iso || '').slice(5, 7), 10);
      if (!Number.isInteger(y)) return null;
      if (m === 'fy') { const fy = mo >= 4 ? y : y - 1; return `FY${fy}-${String(fy + 1).slice(-2)}`; }
      return String(y);
    };
    const boundsOf = (key) => {
      if (/^FY\d{4}-\d{2}$/i.test(key)) {
        const sy = parseInt(key.slice(2, 6), 10);
        return { label: `FY ${sy}-${String(sy + 1).slice(-2)} (Apr–Mar)`, startDate: `${sy}-04-01`, endDate: `${sy + 1}-03-31`, periodType: 'fy' };
      }
      return { label: `${key} (Jan–Dec)`, startDate: `${key}-01-01`, endDate: `${key}-12-31`, periodType: 'calendar' };
    };
    const map = new Map();
    for (const t of db.transactions || []) {
      const k = keyOf(t.date);
      if (!k) continue;
      if (!map.has(k)) map.set(k, { periodKey: k, ...boundsOf(k), status: 'Active', transactionCount: 0, totalIncome: 0, totalExpense: 0 });
      const b = map.get(k);
      b.transactionCount += 1;
      if (t.type === 'Income') b.totalIncome += Number(t.amount || 0);
      if (t.type === 'Expense') b.totalExpense += Number(t.amount || 0);
    }
    const curK = keyOf(new Date().toISOString());
    if (curK && !map.has(curK)) map.set(curK, { periodKey: curK, ...boundsOf(curK), status: 'Active', transactionCount: 0, totalIncome: 0, totalExpense: 0 });
    const list = Array.from(map.values()).map((b) => ({
      ...b,
      totalIncome: Math.round(b.totalIncome * 100) / 100,
      totalExpense: Math.round(b.totalExpense * 100) / 100,
      netSavings: Math.round((b.totalIncome - b.totalExpense) * 100) / 100
    }));
    const closed = (db.yearlyArchives || []).filter((a) => a.status === 'Closed');
    return [...list, ...closed].sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)));
  },
  getYearTransactions: (periodKey) => {
    const db = load();
    const arch = (db.yearlyArchives || []).find((a) => a.periodKey === periodKey && a.status === 'Closed');
    if (arch) return { periodKey, status: 'Closed', archive: arch, transactions: arch.transactions || [] };
    const isFy = /^FY\d{4}-\d{2}$/i.test(periodKey);
    const start = isFy ? `${periodKey.slice(2, 6)}-04-01` : `${periodKey}-01-01`;
    const end = isFy ? `${Number(periodKey.slice(2, 6)) + 1}-03-31T23:59:59.999Z` : `${periodKey}-12-31T23:59:59.999Z`;
    const txns = (db.transactions || []).filter((t) => String(t.date || '') >= start && String(t.date || '') <= end);
    return { periodKey, status: 'Active', archive: null, transactions: txns };
  },
  backupYear: (periodKey) => {
    const entry = localStore.createBackup('local-auto-backup-key');
    return { periodKey, backupFilePath: entry.filename, csvFilePath: null };
  },
  closeYear: (periodKey, { mode = 'calendar' } = {}) => {
    const db = load();
    const { transactions: txns } = localStore.getYearTransactions(periodKey);
    if (txns.length === 0) throw new Error(`No active transactions found in ${periodKey}`);
    localStore.createBackup('local-auto-backup-key');
    const idSet = new Set(txns.map((t) => t.id));
    const deltas = {};
    let inc = 0; let exp = 0;
    for (const t of txns) {
      const amt = Number(t.amount || 0);
      if (t.type === 'Income') { inc += amt; deltas[t.wallet] = (deltas[t.wallet] || 0) + amt; }
      else if (t.type === 'Expense') { exp += amt; deltas[t.wallet] = (deltas[t.wallet] || 0) - amt; }
      else if (t.type === 'Transfer') {
        deltas[t.wallet] = (deltas[t.wallet] || 0) - (amt + Number(t.fee || 0));
        if (t.transfer_wallet) deltas[t.transfer_wallet] = (deltas[t.transfer_wallet] || 0) + amt;
      }
    }
    db.wallets.forEach((w) => { w.initial_balance = Math.round((Number(w.initial_balance || 0) + (deltas[w.name] || 0)) * 100) / 100; });
    db.transactions = db.transactions.filter((t) => !idSet.has(t.id));
    const isFy = /^FY\d{4}-\d{2}$/i.test(periodKey) || mode === 'fy';
    const sy = isFy ? Number(periodKey.replace(/^FY/i, '').slice(0, 4)) : Number(periodKey);
    db.yearlyArchives = db.yearlyArchives || [];
    db.yearlyArchives.push({
      periodKey,
      label: isFy ? `FY ${sy}-${String(sy + 1).slice(-2)} (Apr–Mar)` : `${sy} (Jan–Dec)`,
      periodType: isFy ? 'fy' : 'calendar',
      startDate: isFy ? `${sy}-04-01` : `${sy}-01-01`,
      endDate: isFy ? `${sy + 1}-03-31` : `${sy}-12-31`,
      status: 'Closed',
      transactionCount: txns.length,
      totalIncome: Math.round(inc * 100) / 100,
      totalExpense: Math.round(exp * 100) / 100,
      netSavings: Math.round((inc - exp) * 100) / 100,
      deltas,
      transactions: txns,
      closedAt: new Date().toISOString()
    });
    save(db);
    return { ok: true, periodKey, archivedCount: txns.length };
  },
  restoreYear: (periodKey) => {
    const db = load();
    const arch = (db.yearlyArchives || []).find((a) => a.periodKey === periodKey && a.status === 'Closed');
    if (!arch) throw new Error(`No closed archive found for ${periodKey}`);
    const deltas = arch.deltas || {};
    db.wallets.forEach((w) => { w.initial_balance = Math.round((Number(w.initial_balance || 0) - (deltas[w.name] || 0)) * 100) / 100; });
    db.transactions = [...(arch.transactions || []), ...db.transactions];
    arch.status = 'Restored';
    save(db);
    return { ok: true, periodKey, restoredCount: (arch.transactions || []).length };
  }
};
