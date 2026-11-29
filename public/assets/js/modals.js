'use strict';

import { state, showToast, renderIconBadge, formatINR, formatDate, escapeHtml } from './state.js';
import { api } from './api.js';
import { evaluateExpression } from './calculator.js';
import { parseFinancialSms } from './smsParser.js';

const modalStack = [];

export function openModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  const idx = modalStack.indexOf(id);
  if (idx !== -1) modalStack.splice(idx, 1);
  modalStack.push(id);
  el.style.zIndex = id === 'passcode-lock-overlay' ? '9999' : String(1000 + modalStack.length * 10);
  el.classList.add('open');
  document.body.style.overflow = 'hidden';
}

export function closeModal(id) {
  const el = document.getElementById(id);
  if (el) {
    el.classList.remove('open');
    el.style.zIndex = '';
  }
  const idx = modalStack.indexOf(id);
  if (idx !== -1) modalStack.splice(idx, 1);
  if (id === 'modal-join-pairing' && typeof window.__stopQrScanner === 'function') {
    window.__stopQrScanner();
  }
  if (modalStack.length === 0 && !document.querySelector('.modal-overlay.open')) {
    document.body.style.overflow = '';
  }
}

export function closeTopModal() {
  if (document.getElementById('passcode-lock-overlay')?.classList.contains('open')) {
    return true;
  }
  while (modalStack.length > 0) {
    const topId = modalStack[modalStack.length - 1];
    const el = document.getElementById(topId);
    if (el && el.classList.contains('open')) {
      closeModal(topId);
      return true;
    }
    modalStack.pop();
  }
  const openModals = Array.from(document.querySelectorAll('.modal-overlay.open'))
    .filter((m) => m.id !== 'passcode-lock-overlay');
  if (openModals.length > 0) {
    closeModal(openModals[openModals.length - 1].id);
    return true;
  }
  return false;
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
  if (dotEl) {
    dotEl.outerHTML = matched
      ? `<span id="pick-cat-dot">${renderIconBadge(matched.icon || 'tag', matched.color || '#059669', 24)}</span>`
      : '<span class="cat-dot" id="pick-cat-dot"></span>';
  }
}

export function syncTxnWalletUI() {
  const wSel = document.getElementById('txn-wallet');
  const tSel = document.getElementById('txn-transfer-wallet');
  const active = (state.wallets || []).filter((w) => !w.archived);
  const findW = (name) => active.find((w) => w.name === name) || active[0] || null;

  const w = findW(wSel?.value);
  if (w && wSel) {
    wSel.value = w.name;
    const lbl = document.getElementById('pick-wallet-label');
    const bdg = document.getElementById('pick-wallet-badge');
    if (lbl) lbl.textContent = `${w.name} · ${formatINR(w.current_balance)}`;
    if (bdg) bdg.innerHTML = renderIconBadge(w.icon || 'wallet', w.color || '#059669', 24);
  }

  let tw = findW(tSel?.value);
  if (tw && w && tw.name === w.name && active.length > 1) {
    tw = active.find((item) => item.name !== w.name) || tw;
  }
  if (tw && tSel) {
    tSel.value = tw.name;
    const lbl = document.getElementById('pick-transfer-label');
    const bdg = document.getElementById('pick-transfer-badge');
    if (lbl) lbl.textContent = `${tw.name} · ${formatINR(tw.current_balance)}`;
    if (bdg) bdg.innerHTML = renderIconBadge(tw.icon || 'wallet', tw.color || '#059669', 24);
  }
}

export function openWalletPicker(targetSelectId = 'txn-wallet', title = 'Select Wallet') {
  const list = document.getElementById('pick-wallets-list');
  const titleEl = document.getElementById('pick-wallet-title');
  const sel = document.getElementById(targetSelectId);
  if (!list || !sel) return;
  if (titleEl) titleEl.textContent = title;
  const active = (state.wallets || []).filter((w) => !w.archived);
  list.innerHTML = active.map((w) => {
    const isSel = w.name === sel.value;
    return `
      <button type="button" class="settings-row cat-pick-row${isSel ? ' active' : ''}" data-pick-wallet="${escapeHtml(w.name)}">
        <div style="display:flex; align-items:center; gap:10px;">
          ${renderIconBadge(w.icon || 'wallet', w.color || '#059669', 28)}
          <div class="settings-row-text">
            <span class="settings-row-title">${escapeHtml(w.name)}</span>
            <span class="settings-row-sub">${formatINR(w.current_balance)}</span>
          </div>
        </div>
        ${isSel ? '<span class="cat-pick-check">✓</span>' : '<span class="settings-chevron">›</span>'}
      </button>
    `;
  }).join('');
  list.querySelectorAll('[data-pick-wallet]').forEach((row) => {
    row.addEventListener('click', () => {
      sel.value = row.dataset.pickWallet;
      syncTxnWalletUI();
      closeModal('modal-pick-wallet');
    });
  });
  openModal('modal-pick-wallet');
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
  const feeWrap = document.getElementById('field-transfer-fee');
  const splitWrap = document.getElementById('field-txn-split');
  const recWrap = document.getElementById('field-txn-recurring');
  const labelWallet = document.getElementById('label-wallet');
  if (catWrap) catWrap.style.display = isTransfer ? 'none' : 'flex';
  if (targetWrap) targetWrap.style.display = isTransfer ? 'flex' : 'none';
  if (feeWrap) feeWrap.style.display = isTransfer ? 'flex' : 'none';
  if (splitWrap) splitWrap.style.display = (type === 'Expense' && !state.editingTxnId) ? 'flex' : 'none';
  if (recWrap) recWrap.style.display = (!isTransfer && !state.editingTxnId) ? 'flex' : 'none';
  if (labelWallet) labelWallet.textContent = isTransfer ? 'From Wallet' : 'Wallet';
  if (!isTransfer) syncTxnCategoryUI();
  syncTxnWalletUI();
}

export function applyParsedSmsToModal(rawText) {
  const parsed = parseFinancialSms(rawText);
  if (!parsed.parsed) {
    showToast('!', parsed.error || 'Could not parse SMS');
    return false;
  }
  setTxnType(parsed.type);
  const calcInput = document.getElementById('calc-input');
  const memoInput = document.getElementById('txn-memo');
  const walletSel = document.getElementById('txn-wallet');
  if (calcInput) calcInput.value = String(parsed.amount);
  if (memoInput) memoInput.value = parsed.memo || '';
  if (walletSel) {
    const hasWallet = (state.wallets || []).some((w) => w.name === parsed.wallet);
    if (hasWallet) walletSel.value = parsed.wallet;
  }
  syncTxnCategoryUI(parsed.category);
  syncTxnWalletUI();
  document.getElementById('sms-paste-panel')?.classList.remove('open');
  showToast('✓', `Parsed ${formatINR(parsed.amount)} · ${parsed.category} (${parsed.wallet})`);
  return true;
}

export function openTxnModal(type = 'Expense', existingTxn = null, defaultDate = null) {
  state.editingTxnId = existingTxn && existingTxn.id ? existingTxn.id : null;
  state.pendingDupSignature = null;
  const isEdit = Boolean(state.editingTxnId);
  document.getElementById('modal-txn-heading').textContent = isEdit ? 'Edit Transaction' : 'Log Transaction';
  setTxnType(existingTxn ? existingTxn.type : type);

  const calcInput = document.getElementById('calc-input');
  const memoInput = document.getElementById('txn-memo');
  const notesInput = document.getElementById('txn-notes');
  const feeInput = document.getElementById('txn-fee');
  const dtInput = document.getElementById('txn-datetime');
  const recWrap = document.getElementById('field-txn-recurring');
  const recToggle = document.getElementById('txn-recurring-toggle');
  const recFreq = document.getElementById('txn-recurring-freq');
  const recAutoWrap = document.getElementById('txn-recurring-autopost-wrap');
  const recAutoPost = document.getElementById('txn-recurring-autopost');
  const splitToggle = document.getElementById('txn-split-toggle');
  const splitPanel = document.getElementById('txn-split-panel');
  const splitPerson = document.getElementById('txn-split-person');
  const splitWays = document.getElementById('txn-split-ways');
  const splitCustomWrap = document.getElementById('txn-split-custom-wrap');
  const splitMyShare = document.getElementById('txn-split-myshare');
  const splitPreview = document.getElementById('txn-split-preview');
  const smsPanel = document.getElementById('sms-paste-panel');
  const smsInput = document.getElementById('sms-paste-input');
  if (recWrap) recWrap.style.display = (!isEdit && state.txnType !== 'Transfer') ? 'flex' : 'none';
  if (recToggle) recToggle.checked = false;
  if (recFreq) recFreq.style.display = 'none';
  if (recAutoWrap) recAutoWrap.style.display = 'none';
  if (recAutoPost) recAutoPost.checked = false;
  if (splitToggle) splitToggle.checked = false;
  if (splitPanel) splitPanel.classList.remove('open');
  if (splitPerson) splitPerson.value = '';
  if (splitWays) splitWays.value = '2';
  if (splitCustomWrap) splitCustomWrap.style.display = 'none';
  if (splitMyShare) splitMyShare.value = '';
  if (splitPreview) splitPreview.textContent = 'Enter total amount and friend name to preview split';
  if (smsPanel) smsPanel.classList.remove('open');
  if (smsInput) smsInput.value = '';

  if (existingTxn) {
    calcInput.value = String(existingTxn.amount);
    memoInput.value = existingTxn.memo || '';
    if (notesInput) notesInput.value = existingTxn.notes || '';
    if (feeInput) feeInput.value = existingTxn.fee ? String(existingTxn.fee) : '';
    state.txnReceiptImage = existingTxn.receipt_image || null;
    document.getElementById('txn-wallet').value = existingTxn.wallet || 'UPI';
    if (existingTxn.transfer_wallet) {
      document.getElementById('txn-transfer-wallet').value = existingTxn.transfer_wallet;
    }
    if (existingTxn.category && existingTxn.type !== 'Transfer') {
      syncTxnCategoryUI(existingTxn.category);
    }
    const parsedDate = new Date(existingTxn.date);
    const d = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
    dtInput.value = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  } else {
    calcInput.value = '';
    memoInput.value = '';
    if (notesInput) notesInput.value = '';
    if (feeInput) feeInput.value = '';
    state.txnReceiptImage = null;
    const now = new Date();
    if (defaultDate && /^\d{4}-\d{2}-\d{2}$/.test(defaultDate)) {
      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(now.getMinutes()).padStart(2, '0');
      dtInput.value = `${defaultDate}T${hh}:${mm}`;
    } else {
      dtInput.value = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    }
  }
  syncTxnWalletUI();
  openModal('modal-txn');
  if (!isEdit) {
    setTimeout(() => calcInput?.focus(), 60);
  }
}

export function openTxnDetailModal(txn, onDataChanged) {
  if (!txn) return;
  const body = document.getElementById('txn-detail-body');
  if (!body) return;
  const catObj = (state.categories || []).find((c) => c.name === txn.category);
  const sign = txn.type === 'Expense' ? '-' : txn.type === 'Income' ? '+' : '';
  const colorVar = txn.type === 'Expense' ? 'var(--expense)' : txn.type === 'Income' ? 'var(--income)' : 'var(--text)';
  body.innerHTML = `
    <div style="display:flex; align-items:center; justify-content:space-between; padding:14px; background:var(--surface-subtle); border:1px solid var(--border); border-radius:12px;">
      <div style="display:flex; align-items:center; gap:10px;">
        ${renderIconBadge(catObj?.icon || (txn.type === 'Transfer' ? 'wallet' : 'tag'), catObj?.color || '#3b82f6', 36)}
        <div>
          <div style="font-weight:700; font-size:16px;">${escapeHtml(txn.category || txn.type)}</div>
          <div style="font-size:12px; color:var(--text-dim);">${escapeHtml(txn.type)} · ${formatDate(txn.date)}</div>
        </div>
      </div>
      <div class="tabular" style="font-size:20px; font-weight:800; color:${colorVar};">${sign}${formatINR(txn.amount)}</div>
    </div>
    <div class="settings-list" style="margin-bottom:0;">
      <div class="settings-row" style="cursor:default;"><span class="settings-row-sub">Wallet</span><span class="settings-row-title">${txn.type === 'Transfer' ? `${escapeHtml(txn.wallet)} → ${escapeHtml(txn.transfer_wallet || '')}` : escapeHtml(txn.wallet)}</span></div>
      ${txn.fee ? `<div class="settings-row" style="cursor:default;"><span class="settings-row-sub">Transfer Fee</span><span class="settings-row-title">${formatINR(txn.fee)}</span></div>` : ''}
      ${txn.memo ? `<div class="settings-row" style="cursor:default;"><span class="settings-row-sub">Description</span><span class="settings-row-title">${escapeHtml(txn.memo)}</span></div>` : ''}
      ${txn.notes ? `<div class="settings-row" style="cursor:default;"><span class="settings-row-sub">Note</span><span class="settings-row-title">${escapeHtml(txn.notes)}</span></div>` : ''}
    </div>
    ${txn.receipt_image ? `<img src="${escapeHtml(txn.receipt_image)}" alt="Receipt" style="max-height:220px; object-fit:contain; border-radius:10px; border:1px solid var(--border);" />` : ''}
  `;
  document.getElementById('btn-detail-edit').onclick = () => {
    closeModal('modal-txn-detail');
    openTxnModal(txn.type, txn);
  };
  document.getElementById('btn-detail-dup').onclick = () => {
    closeModal('modal-txn-detail');
    openTxnModal(txn.type, { ...txn, id: null, date: new Date().toISOString() });
    state.editingTxnId = null;
    document.getElementById('modal-txn-heading').textContent = txn.type;
  };
  document.getElementById('btn-detail-delete').onclick = async () => {
    try {
      await api.deleteTransaction(txn.id);
      closeModal('modal-txn-detail');
      if (typeof window.__showUndoDelete === 'function') window.__showUndoDelete(txn);
      if (onDataChanged) await onDataChanged();
    } catch (err) {
      showToast('!', err.message);
    }
  };
  openModal('modal-txn-detail');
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
  document.querySelectorAll('#modal-txn .segment-btn').forEach((btn) => {
    btn.addEventListener('click', () => setTxnType(btn.dataset.type));
  });
  document.getElementById('btn-pick-wallet')?.addEventListener('click', () => {
    openWalletPicker('txn-wallet', state.txnType === 'Transfer' ? 'From Wallet' : 'Select Wallet');
  });
  document.getElementById('btn-pick-transfer-wallet')?.addEventListener('click', () => {
    openWalletPicker('txn-transfer-wallet', 'To Wallet');
  });
  document.querySelectorAll('.modal-overlay').forEach((overlay) => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay && overlay.id !== 'passcode-lock-overlay') {
        closeModal(overlay.id);
      }
    });
  });

  document.getElementById('txn-recurring-toggle')?.addEventListener('change', (e) => {
    const freq = document.getElementById('txn-recurring-freq');
    const autoWrap = document.getElementById('txn-recurring-autopost-wrap');
    if (freq) freq.style.display = e.target.checked ? 'inline-block' : 'none';
    if (autoWrap) autoWrap.style.display = e.target.checked ? 'inline-flex' : 'none';
    if (e.target.checked) {
      const splitToggle = document.getElementById('txn-split-toggle');
      if (splitToggle && splitToggle.checked) {
        splitToggle.checked = false;
        document.getElementById('txn-split-panel')?.classList.remove('open');
      }
    }
  });

  // SMS / UPI Quick-Parse (silently check clipboard first; only show error on explicit Parse & Fill)
  document.getElementById('btn-parse-sms')?.addEventListener('click', async () => {
    const panel = document.getElementById('sms-paste-panel');
    const input = document.getElementById('sms-paste-input');
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        const clip = await navigator.clipboard.readText();
        if (clip && clip.trim().length > 4) {
          const check = parseFinancialSms(clip);
          if (check.parsed) {
            applyParsedSmsToModal(clip);
            return;
          }
          if (input && !input.value.trim()) input.value = clip;
        }
      }
    } catch (_) {}
    if (panel) {
      panel.classList.toggle('open');
      if (panel.classList.contains('open')) input?.focus();
    }
  });
  document.getElementById('btn-sms-cancel')?.addEventListener('click', () => {
    document.getElementById('sms-paste-panel')?.classList.remove('open');
  });
  document.getElementById('btn-sms-apply')?.addEventListener('click', () => {
    const text = document.getElementById('sms-paste-input')?.value || '';
    applyParsedSmsToModal(text);
  });

  // Split Expense UI
  function updateSplitPreview() {
    const preview = document.getElementById('txn-split-preview');
    if (!preview) return;
    const total = evaluateExpression(document.getElementById('calc-input')?.value || '');
    const person = (document.getElementById('txn-split-person')?.value || '').trim() || 'Friend';
    const waysVal = document.getElementById('txn-split-ways')?.value || '2';
    const customWrap = document.getElementById('txn-split-custom-wrap');
    if (customWrap) customWrap.style.display = waysVal === 'custom' ? 'block' : 'none';
    if (!total || total <= 0) {
      preview.textContent = 'Enter total amount and friend name to preview split';
      return;
    }
    const myShare = waysVal === 'custom'
      ? (parseFloat(document.getElementById('txn-split-myshare')?.value) || 0)
      : Math.round((total / Number(waysVal)) * 100) / 100;
    const lent = Math.round((total - myShare) * 100) / 100;
    if (myShare <= 0 || lent <= 0) {
      preview.textContent = 'My share must be between 0 and total amount';
      return;
    }
    preview.textContent = `Logs ${formatINR(myShare)} expense + ${formatINR(lent)} Lent to ${person}`;
  }
  document.getElementById('txn-split-toggle')?.addEventListener('change', (e) => {
    document.getElementById('txn-split-panel')?.classList.toggle('open', e.target.checked);
    if (e.target.checked) {
      const recToggle = document.getElementById('txn-recurring-toggle');
      if (recToggle && recToggle.checked) {
        recToggle.checked = false;
        const freq = document.getElementById('txn-recurring-freq');
        const autoWrap = document.getElementById('txn-recurring-autopost-wrap');
        if (freq) freq.style.display = 'none';
        if (autoWrap) autoWrap.style.display = 'none';
      }
      updateSplitPreview();
    }
  });
  ['calc-input', 'txn-split-person', 'txn-split-ways', 'txn-split-myshare'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', updateSplitPreview);
    document.getElementById(id)?.addEventListener('change', updateSplitPreview);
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
    const notes = document.getElementById('txn-notes')?.value.trim() || '';
    const fee = type === 'Transfer' ? (parseFloat(document.getElementById('txn-fee')?.value) || 0) : 0;
    const dtInput = document.getElementById('txn-datetime').value;
    const date = dtInput ? new Date(dtInput).toISOString() : new Date().toISOString();

    if (type === 'Transfer' && wallet === transferWallet) {
      showToast('⚠️', 'Source and target wallets must differ.');
      return;
    }

    const isSplit = !state.editingTxnId && type === 'Expense' && Boolean(document.getElementById('txn-split-toggle')?.checked);
    if (isSplit) {
      const person = (document.getElementById('txn-split-person')?.value || '').trim();
      const waysVal = document.getElementById('txn-split-ways')?.value || '2';
      const myShare = waysVal === 'custom'
        ? parseFloat(document.getElementById('txn-split-myshare')?.value)
        : Math.round((amount / Number(waysVal)) * 100) / 100;
      if (!person) {
        showToast('⚠️', 'Enter friend/person name for split bill.');
        return;
      }
      if (!myShare || myShare <= 0 || myShare >= amount) {
        showToast('⚠️', 'My share must be greater than 0 and less than total amount.');
        return;
      }
      try {
        await api.createSplitExpense({
          date,
          type: 'Expense',
          total_amount: amount,
          currency: state.currency || 'INR',
          wallet,
          category,
          memo,
          notes,
          split: { person, my_share: myShare, ways: waysVal === 'custom' ? null : Number(waysVal) }
        });
        closeModal('modal-txn');
        await onDataChanged();
      } catch (err) {
        showToast('❌', err.message || 'Failed to save split expense');
      }
      return;
    }

    // Smart duplicate detection (within last 10 minutes on new entry)
    if (!state.editingTxnId) {
      const sig = `${type}|${amount}|${wallet}|${category}`;
      const tenMinsAgo = Date.now() - 10 * 60 * 1000;
      const recentDup = (state.transactions || []).find((t) =>
        t.type === type &&
        Math.abs(Number(t.amount) - amount) < 0.005 &&
        t.wallet === wallet &&
        (type === 'Transfer' || t.category === category) &&
        new Date(t.date).getTime() >= tenMinsAgo
      );
      if (recentDup && state.pendingDupSignature !== sig) {
        state.pendingDupSignature = sig;
        showToast('⚠️', 'Similar entry logged recently — press SAVE again to confirm');
        return;
      }
      state.pendingDupSignature = null;
    }

    try {
      const payload = {
        date,
        type,
        amount,
        currency: state.currency || 'INR',
        wallet,
        transfer_wallet: type === 'Transfer' ? transferWallet : null,
        category: type === 'Transfer' ? 'Transfer' : category,
        memo,
        notes,
        fee,
        receipt_image: state.txnReceiptImage || null
      };

      if (state.editingTxnId) {
        await api.updateTransaction(state.editingTxnId, payload);
      } else {
        await api.createTransaction(payload);
        if (document.getElementById('txn-recurring-toggle')?.checked && type !== 'Transfer') {
          const frequency = document.getElementById('txn-recurring-freq')?.value || 'monthly';
          const auto_post = Boolean(document.getElementById('txn-recurring-autopost')?.checked);
          await api.createRecurring({
            name: memo || category,
            type,
            category,
            amount,
            wallet,
            frequency,
            next_run_date: date.slice(0, 10),
            auto_post
          });
        }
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
    const icon = document.getElementById('wallet-icon')?.value || 'wallet';
    const credit_limit = parseFloat(document.getElementById('wallet-credit-limit')?.value) || 0;
    const billing_day = parseInt(document.getElementById('wallet-billing-day')?.value || '', 10) || null;
    const due_day = parseInt(document.getElementById('wallet-due-day')?.value || '', 10) || null;
    if (!name) {
      showToast('⚠️', 'Wallet name is required.');
      return;
    }
    try {
      await api.createWallet({ name, initial_balance, color, icon, credit_limit, billing_day, due_day });
      closeModal('modal-wallet');
      document.getElementById('wallet-name').value = '';
      document.getElementById('wallet-initial').value = '0';
      if (document.getElementById('wallet-credit-limit')) document.getElementById('wallet-credit-limit').value = '';
      if (document.getElementById('wallet-billing-day')) document.getElementById('wallet-billing-day').value = '';
      if (document.getElementById('wallet-due-day')) document.getElementById('wallet-due-day').value = '';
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
    const auto_post = Boolean(document.getElementById('rec-auto-post')?.checked);
    if (!name || !amount || amount <= 0) {
      showToast('⚠️', 'Name and positive amount are required.');
      return;
    }
    try {
      await api.createRecurring({ name, type, category, amount, wallet, frequency, next_run_date, auto_post });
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
      } else {
        await api.createTemplate({ name, type, category, amount, wallet, memo });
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
      closeModal('modal-template');
      await onDataChanged();
    } catch (err) {
      showToast('❌', err.message);
    }
  });
}
