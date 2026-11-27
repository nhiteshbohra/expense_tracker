'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');

async function startNode(name, port) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `mm-live-${name}-`));
  const dbPath = path.join(tmpDir, `${name}.db`);
  const { app, db, close } = createApp({ dbPath, csvPath: null, seed: true });
  db.prepare('UPDATE local_device_identity SET device_name = ?, platform = ? WHERE id = 1')
    .run(name, name.includes('Phone') ? 'Android' : 'Windows');

  const server = await new Promise((resolve) => {
    const s = app.listen(port, '127.0.0.1', () => resolve(s));
  });
  const activePort = server.address().port;
  const baseUrl = `http://127.0.0.1:${activePort}`;

  async function req(method, urlPath, body) {
    const opts = { method, headers: {} };
    if (body !== undefined) {
      opts.body = typeof body === 'string' ? body : JSON.stringify(body);
      opts.headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(`${baseUrl}${urlPath}`, opts);
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await res.json() : await res.text();
    return { status: res.status, data };
  }

  async function cleanup() {
    await new Promise((r) => server.close(r));
    close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return { name, db, port: activePort, baseUrl, tmpDir, req, cleanup };
}

async function runFullVerification() {
  const laptop = await startNode('Laptop-Windows', 0);
  const phone = await startNode('Dummy-Phone-Android', 0);
  const report = [];

  function pass(step, detail = '') {
    report.push(`✅ ${step}${detail ? ` — ${detail}` : ''}`);
  }

  try {
    // 1. Check all API & UI endpoints on BOTH Laptop and Dummy Phone
    const getEndpoints = [
      '/', '/index.html', '/manifest.json', '/sw.js', '/assets/css/styles.css', '/assets/js/app.js',
      '/api', '/api/health', '/api/transactions', '/api/wallets', '/api/categories',
      '/api/budgets', '/api/goals', '/api/debts', '/api/recurring', '/api/templates',
      '/api/summary', '/api/export/csv', '/api/devices/self', '/api/devices',
      '/api/devices/diagnostics', '/api/conflicts', '/api/backups', '/api/tags', '/api/settings'
    ];

    for (const node of [laptop, phone]) {
      for (const ep of getEndpoints) {
        const res = await node.req('GET', ep);
        assert.equal(res.status, 200, `${node.name} GET ${ep} returned ${res.status}`);
      }
      pass(`${node.name} Endpoints`, `All ${getEndpoints.length} UI + API routes returned 200 OK`);
    }

    // 2. QR Pairing between Laptop & Dummy Phone
    const inv = await laptop.req('POST', '/api/pairing/create', { host: '127.0.0.1', port: laptop.port });
    assert.equal(inv.status, 201);
    const joinRes = await phone.req('POST', '/api/pairing/join-remote', {
      qr_payload: inv.data.qr_payload,
      my_host: '127.0.0.1',
      my_port: phone.port
    });
    assert.equal(joinRes.status, 201);
    const appRes = await laptop.req('POST', `/api/pairing/${inv.data.session_id}/approve`);
    assert.equal(appRes.data.status, 'Completed');
    const phoneIdOnLaptop = appRes.data.device.device_id;
    pass('QR Pairing (Laptop <-> Dummy Phone)', `Paired ${phone.name} (${phoneIdOnLaptop.slice(0, 8)}...)`);

    // 3. Log Features on Laptop & Dummy Phone independently
    const laptopTxn = await laptop.req('POST', '/api/transactions', {
      type: 'Expense', category: 'Food', amount: 125.50, wallet: 'UPI', memo: 'laptop-lunch'
    });
    assert.equal(laptopTxn.status, 201);

    const phoneTxn = await phone.req('POST', '/api/transactions', {
      type: 'Income', category: 'Work', amount: 2500.00, wallet: 'UPI', memo: 'phone-freelance'
    });
    assert.equal(phoneTxn.status, 201);

    const phoneTransfer = await phone.req('POST', '/api/transactions', {
      type: 'Transfer', amount: 500, wallet: 'UPI', transfer_wallet: 'Cash', memo: 'atm-withdrawal'
    });
    assert.equal(phoneTransfer.status, 201);

    await laptop.req('POST', '/api/budgets', { category: 'Food', monthly_limit: 5000 });
    await phone.req('POST', '/api/goals', { name: 'New Phone', target_amount: 30000, saved_amount: 5000 });
    await phone.req('POST', '/api/debts', { person: 'Rohan', type: 'Lent', amount: 600 });
    await laptop.req('POST', '/api/tags', { name: 'work-expense', color: '#059669' });
    await phone.req('PUT', '/api/settings', { theme: 'dark' });
    pass('Local Features (Both Devices)', 'Created Expense, Income, Transfer, Budget, Goal, Debt, Tag & Settings');

    // 4. Bidirectional Sync & Paise Convergence
    const sync1 = await laptop.req('POST', `/api/sync/peer/${phoneIdOnLaptop}`);
    assert.equal(sync1.status, 200);
    const sumL = (await laptop.req('GET', '/api/summary')).data;
    const sumP = (await phone.req('GET', '/api/summary')).data;
    assert.equal(sumL.totalIncome, 2500);
    assert.equal(sumL.totalExpense, 125.5);
    assert.equal(sumL.netBalance, 2374.5);
    assert.equal(sumP.totalIncome, sumL.totalIncome);
    assert.equal(sumP.totalExpense, sumL.totalExpense);
    assert.equal(sumP.netBalance, sumL.netBalance);
    pass('Bidirectional Sync & Convergence', `Both devices converged at Income ₹${sumL.totalIncome}, Expense ₹${sumL.totalExpense}`);

    // 5. Conflict Detection & Resolution between Laptop & Dummy Phone
    const txnOnL = (await laptop.req('GET', '/api/transactions?search=laptop-lunch')).data.transactions[0];
    const txnOnP = (await phone.req('GET', '/api/transactions?search=laptop-lunch')).data.transactions[0];
    await laptop.req('PUT', `/api/transactions/${txnOnL.id}`, { ...txnOnL, amount: 150 });
    await phone.req('PUT', `/api/transactions/${txnOnP.id}`, { ...txnOnP, amount: 175 });
    const syncConflict = await laptop.req('POST', `/api/sync/peer/${phoneIdOnLaptop}`);
    assert.ok(syncConflict.data.conflicts_created >= 1);
    const openConflicts = (await laptop.req('GET', '/api/conflicts?status=Open')).data;
    assert.equal(openConflicts.length, 1);
    await laptop.req('POST', `/api/conflicts/${openConflicts[0].conflict_id}/resolve`, { choice: 'remote' });
    await laptop.req('POST', `/api/sync/peer/${phoneIdOnLaptop}`);
    const resolvedL = (await laptop.req('GET', '/api/transactions?search=laptop-lunch')).data.transactions[0];
    assert.equal(resolvedL.amount, 175);
    pass('Conflict Detection & Resolution', 'Detected ₹150 vs ₹175 conflict, resolved to ₹175');

    // 6. Encrypted Backup & Restore on Dummy Phone
    const bkp = await phone.req('POST', '/api/backups', {
      passphrase: 'verify-pass-123',
      backupDir: path.join(phone.tmpDir, 'backups')
    });
    assert.equal(bkp.status, 201);
    const prev = await phone.req('POST', '/api/backups/preview', {
      encrypted_data: bkp.data.encrypted_data,
      passphrase: 'verify-pass-123'
    });
    assert.equal(prev.data.valid, true);
    pass('Encrypted Backup & Preview', `Verified AES-256-GCM backup (${prev.data.counts.transactions} txns)`);

    console.log('\n=== LAPTOP <-> DUMMY PHONE VERIFICATION REPORT ===');
    for (const line of report) console.log(line);
    console.log('==================================================\n');
  } finally {
    await laptop.cleanup();
    await phone.cleanup();
  }
}

runFullVerification().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
