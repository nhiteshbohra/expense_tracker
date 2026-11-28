'use strict';

import { state, showToast } from './state.js';
import { api } from './api.js';
import { evaluateExpression } from './calculator.js';

export function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('open');
}

export function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.remove('open');
}

export function getOrderedCategories(type = null) {
  const cats = (state.categories || []).filter((c) => !type || c.type === type);
  const tops = cats.filter((c) => !c.parent_id);
  const ordered = [];
  tops.forEach((top) => {
    ordered.push({ ...top, label: top.name, isSub: false });
    cats
      .filter((sub) => sub.parent_id === top.id)
      .forEach((sub) => ordered.push({ ...sub, label: `↳ ${sub.name}`, isSub: true }));
  });
  cats
    .filter((c) => c.parent_id && !tops.some((t) => t.id === c.parent_id))
    .forEach((c) => ordered.push({ ...c, label: c.name, isSub: false }));
  return ordered;
}

export function syncTxnCategoryUI(preferredName = null) {
  const sel = document.getElementById('txn-category');
  const labelEl = document.getElementById('pick-cat-label');
  const dotEl = document.getElementById('pick-cat-dot');
  if (!sel || state.txnType === 'Transfer') return;

  const ordered = getOrderedCategories(state.txnType);
  const prevVal = preferredName || sel.value;
  sel.innerHTML = '';
  ordered.forEach((c) => {
    const opt = document.createElement('option');
    opt.value = c.name;
    opt.textContent = c.label;
    sel.appendChild(opt);
  });

  const matched = ordered.find((c) => c.name === prevVal) || ordered[0] || null;
  sel.value = matched ? matched.name : '';
  if (labelEl) labelEl.textContent = matched ? matched.name : 'No categories (tap to add)';
  if (dotEl) dotEl.style.background = matched?.color || 'var(--text-dim)';
}

export function setTxnType(type) {
  state.txnType = type;
  document.querySelectorAll('#modal-txn .segment-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.type === type);
  });

  const heading = document.getElementById('modal-txn-heading');
  if (heading) {
    heading.textContent = state.editingTxnId ? `Edit ${type}` : type;
  }

  const isTransfer = type === 'Transfer';
  const catWrap = document.getElementById('field-category-wrapper');
  const targetWrap = document.getElementById('field-transfer-target');
  const labelWallet = document.getElementById('label-wallet');
  if (catWrap) catWrap.style.display = isTransfer ? 'none' : 'block';
  if (targetWrap) targetWrap.style.display = isTransfer ? 'block' : 'none';
  if (labelWallet) labelWallet.textContent = isTransfer ? 'From Wallet' : 'Wallet';
  if (!isTransfer) syncTxnCategoryUI();
}

export function openTxnModal(type = 'Expense', existingTxn = null) {
  state.editingTxnId = existingTxn ? existingTxn.id : null;
  document.getElementById('modal-txn-heading').textContent = existingTxn ? 'Edit Transaction' : 'Log Transaction';
  setTxnType(existingTxn ? existingTxn.type : type);

  const calcInput = document.getElementById('calc-input');
  const memoInput = document.getElementById('txn-memo');
  const dtInput = document.getElementById('txn-datetime');

  if (existingTxn) {
    calcInput.value = String(existingTxn.amount);
    memoInput.value = existingTxn.memo || '';
    document.getElementById('txn-wallet').value = existingTxn.wallet || 'UPI';
    if (existingTxn.transfer_wallet) {
      document.getElementById('txn-transfer-wallet').value = existingTxn.transfer_wallet;
    }
    if (existingTxn.category && existingTxn.type !== 'Transfer') {
      syncTxnCategoryUI(existingTxn.category);
    }
    const d = new Date(existingTxn.date);
    dtInput.value = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  } else {
    calcInput.value = '';
    memoInput.value = '';
    const now = new Date();
    dtInput.value = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }

  openModal('modal-txn');
}

export function openTemplateModal(existingTpl = null) {
  state.editingTemplateId = existingTpl ? existingTpl.id : null;
  const titleEl = document.getElementById('modal-template-title');
  const delBtn = document.getElementById('btn-delete-template');
  if (titleEl) titleEl.textContent = existingTpl ? 'Edit Quick Preset' : 'Create 1-Tap Quick Preset';
  if (delBtn) delBtn.style.display = existingTpl ? 'inline-flex' : 'none';

  document.getElementById('tpl-name').value = existingTpl ? existingTpl.name : '';
  document.getElementById('tpl-type').value = existingTpl ? existingTpl.type : 'Expense';
  document.getElementById('tpl-amount').value = existingTpl ? String(existingTpl.amount) : '';
  if (existingTpl?.category) document.getElementById('tpl-category').value = existingTpl.category;
  if (existingTpl?.wallet) document.getElementById('tpl-wallet').value = existingTpl.wallet;
  document.getElementById('tpl-memo').value = existingTpl ? (existingTpl.memo || '') : '';
  openModal('modal-template');
}

export function openGoalFundsModal(goalId, goalName) {
  state.activeGoalId = goalId;
  document.getElementById('goal-funds-title').textContent = `Add Savings to "${goalName}"`;
  document.getElementById('goal-funds-amount').value = '';
  openModal('modal-goal-funds');
}

export function openDebtPayModal(debtId, person) {
  state.activeDebtId = debtId;
  document.getElementById('debt-pay-title').textContent = `Record Payment (${person})`;
  document.getElementById('debt-pay-amount').value = '';
  openModal('modal-debt-pay');
}

export function bindModalHandlers(onDataChanged) {
  document.querySelectorAll('.segment-btn').forEach((btn) => {
    btn.addEventListener('click', () => setTxnType(btn.dataset.type));
  });

  document.getElementById('btn-save-txn').addEventListener('click', async () => {
    const amount = evaluateExpression(document.getElementById('calc-input').value);
    if (!amount || amount <= 0) {
      showToast('⚠️', 'Please enter a valid positive amount.');
      return;
    }

    const type = state.txnType;
    const wallet = document.getElementById('txn-wallet').value;
    const transferWallet = document.getElementById('txn-transfer-wallet').value;
    const category = document.getElementById('txn-category').value;
    const memo = document.getElementById('txn-memo').value.trim();
    const dtInput = document.getElementById('txn-datetime').value;
    const date = dtInput ? new Date(dtInput).toISOString() : new Date().toISOString();

    if (type === 'Transfer' && wallet === transferWallet) {
      showToast('⚠️', 'Source and target wallets must differ.');
      return;
    }

    try {
      const payload = {
        date,
        type,
        amount,
        wallet,
        transfer_wallet: type === 'Transfer' ? transferWallet : null,
        category: type === 'Transfer' ? 'Transfer' : category,
        memo
      };

      if (state.editingTxnId) {
        await api.updateTransaction(state.editingTxnId, payload);
        showToast('✅', 'Transaction updated');
      } else {
        await api.createTransaction(payload);
        showToast('✅', `Logged ${type}`);
      }
      closeModal('modal-txn');
      await onDataChanged();
    } catch (err) {
      showToast('❌', err.message || 'Failed to save transaction');
    }
  });

  document.getElementById('btn-save-wallet').addEventListener('click', async () => {
    const name = document.getElementById('wallet-name').value.trim();
    const initial_balance = parseFloat(document.getElementById('wallet-initial').value) || 0;
    const color = document.getElementById('wallet-color').value || '#8b5cf6';
    if (!name) {
      showToast('⚠️', 'Wallet name is required.');
      return;
    }
    try {
      await api.createWallet({ name, initial_balance, color });
      showToast('💳', 'Wallet created!');
      closeModal('modal-wallet');
      document.getElementById('wallet-name').value = '';
      document.getElementById('wallet-initial').value = '0';
      await onDataChanged();
    } catch (err) {
      showToast('❌', err.message);
    }
  });

  document.getElementById('btn-save-budget').addEventListener('click', async () => {
    const category = document.getElementById('budget-category').value;
    const monthly_limit = parseFloat(document.getElementById('budget-limit').value);
    if (!monthly_limit || monthly_limit <= 0) {
      showToast('⚠️', 'Enter a valid monthly limit.');
      return;
    }
    try {
      await api.saveBudget({ category, monthly_limit });
      showToast('🎯', 'Budget saved!');
      closeModal('modal-budget');
      await onDataChanged();
    } catch (err) {
      showToast('❌', err.message);
    }
  });

  document.getElementById('btn-save-goal').addEventListener('click', async () => {
    const name = document.getElementById('goal-name').value.trim();
    const target_amount = parseFloat(document.getElementById('goal-target').value);
    const saved_amount = parseFloat(document.getElementById('goal-saved').value) || 0;
    const target_date = document.getElementById('goal-date').value;
    const image_url = document.getElementById('goal-image').value.trim();
    if (!name || !target_amount || target_amount <= 0) {
      showToast('⚠️', 'Goal name and target amount are required.');
      return;
    }
    try {
      await api.createGoal({ name, target_amount, saved_amount, target_date, image_url });
      showToast('🏆', 'Goal created!');
      closeModal('modal-goal');
      await onDataChanged();
    } catch (err) {
      showToast('❌', err.message);
    }
  });

  document.getElementById('btn-save-goal-funds').addEventListener('click', async () => {
    const amount = parseFloat(document.getElementById('goal-funds-amount').value);
    if (!amount || amount <= 0 || !state.activeGoalId) {
      showToast('⚠️', 'Enter a valid positive amount.');
      return;
    }
    try {
      await api.addGoalFunds(state.activeGoalId, amount);
      showToast('🏆', 'Savings added!');
      closeModal('modal-goal-funds');
      await onDataChanged();
    } catch (err) {
      showToast('❌', err.message);
    }
  });

  document.getElementById('btn-save-debt').addEventListener('click', async () => {
    const person = document.getElementById('debt-person').value.trim();
    const type = document.getElementById('debt-type').value;
    const amount = parseFloat(document.getElementById('debt-amount').value);
    const due_date = document.getElementById('debt-date').value;
    const note = document.getElementById('debt-notes').value.trim();
    if (!person || !amount || amount <= 0) {
      showToast('⚠️', 'Person and positive amount are required.');
      return;
    }
    try {
      await api.createDebt({ person, type, amount, due_date, note });
      showToast('🤝', 'Debt record added!');
      closeModal('modal-debt');
      await onDataChanged();
    } catch (err) {
      showToast('❌', err.message);
    }
  });

  document.getElementById('btn-save-debt-pay').addEventListener('click', async () => {
    const amount = parseFloat(document.getElementById('debt-pay-amount').value);
    if (!amount || amount <= 0 || !state.activeDebtId) {
      showToast('⚠️', 'Enter a valid repayment amount.');
      return;
    }
    try {
      await api.payDebt(state.activeDebtId, amount);
      showToast('🤝', 'Payment recorded!');
      closeModal('modal-debt-pay');
      await onDataChanged();
    } catch (err) {
      showToast('❌', err.message);
    }
  });

  document.getElementById('btn-save-recurring').addEventListener('click', async () => {
    const name = document.getElementById('rec-name').value.trim();
    const type = document.getElementById('rec-type').value;
    const category = document.getElementById('rec-category').value;
    const amount = parseFloat(document.getElementById('rec-amount').value);
    const wallet = document.getElementById('rec-wallet').value;
    const frequency = document.getElementById('rec-frequency').value;
    const next_run_date = document.getElementById('rec-date').value;
    if (!name || !amount || amount <= 0) {
      showToast('⚠️', 'Name and positive amount are required.');
      return;
    }
    try {
      await api.createRecurring({ name, type, category, amount, wallet, frequency, next_run_date });
      showToast('🔄', 'Recurring schedule added!');
      closeModal('modal-recurring');
      await onDataChanged();
    } catch (err) {
      showToast('❌', err.message);
    }
  });

  document.getElementById('btn-save-template').addEventListener('click', async () => {
    const name = document.getElementById('tpl-name').value.trim();
    const type = document.getElementById('tpl-type').value;
    const category = document.getElementById('tpl-category').value;
    const amount = parseFloat(document.getElementById('tpl-amount').value);
    const wallet = document.getElementById('tpl-wallet').value;
    const memo = document.getElementById('tpl-memo').value.trim();
    if (!name || !amount || amount <= 0) {
      showToast('⚠️', 'Preset name and amount are required.');
      return;
    }
    try {
      if (state.editingTemplateId) {
        await api.updateTemplate(state.editingTemplateId, { name, type, category, amount, wallet, memo });
        showToast('✓', 'Quick preset updated!');
      } else {
        await api.createTemplate({ name, type, category, amount, wallet, memo });
        showToast('⚡', 'Quick preset created!');
      }
      state.editingTemplateId = null;
      closeModal('modal-template');
      await onDataChanged();
    } catch (err) {
      showToast('❌', err.message);
    }
  });

  document.getElementById('btn-delete-template')?.addEventListener('click', async () => {
    if (!state.editingTemplateId) return;
    try {
      await api.deleteTemplate(state.editingTemplateId);
      state.editingTemplateId = null;
      showToast('✓', 'Quick preset deleted');
      closeModal('modal-template');
      await onDataChanged();
    } catch (err) {
      showToast('❌', err.message);
    }
  });
}
