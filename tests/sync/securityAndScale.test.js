'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createApp } = require('../../src/app');
const { generateEphemeralEcdh, signSyncRequest, computeOperationChecksum } = require('../../src/services/cryptoService');

async function startNode(name) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `mm-sec-${name}-`));
  const dbPath = path.join(tmpDir, `${name}.db`);
  const { app, db, close } = createApp({ dbPath, csvPath: null, seed: true });
  db.prepare('UPDATE local_device_identity SET device_name = ?, platform = ? WHERE id = 1')
    .run(name, name.includes('Android') ? 'Android' : 'Windows');

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  async function api(method, urlPath, body, headers = {}) {
    const opts = { method, headers: { ...headers } };
    if (body !== undefined) {
      opts.body = typeof body === 'string' ? body : JSON.stringify(body);
      if (!opts.headers['Content-Type']) opts.headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(`${baseUrl}${urlPath}`, opts);
    const json = await res.json();
    return { status: res.status, body: json };
  }

  async function cleanup() {
    await new Promise((r) => server.close(r));
    close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return { name, db, port, api, cleanup };
}

async function pair(host, scanner) {
  const inv = (await host.api('POST', '/api/pairing/create', { host: '127.0.0.1', port: host.port })).body;
  const qr = inv.qr_payload;
  const self = (await scanner.api('GET', '/api/devices/self')).body;
  const ecdh = generateEphemeralEcdh();

  await host.api('POST', '/api/pairing/join', {
    session_id: qr.session_id,
    pairing_token: qr.pairing_token,
    device_id: self.device_id,
    device_name: self.device_name,
    platform: self.platform,
    public_key: self.device_id,
    fingerprint: self.fingerprint,
    ephemeral_public_key: ecdh.publicKey,
    host: '127.0.0.1',
    port: scanner.port
  });
  await host.api('POST', `/api/pairing/${qr.session_id}/approve`);
  await scanner.api('POST', '/api/pairing/complete-scanner', {
    session_id: qr.session_id,
    qr_payload: qr,
    my_ephemeral_private_key: ecdh.privateKey
  });
  return { hostId: qr.device_id, scannerId: self.device_id };
}

describe('Security, Delete-vs-Edit, 4-Device Convergence & 1,000-Txn Scale', () => {
  it('handles Case D (Delete vs Edit conflict) and Case G (Concurrent Transfers) without silent data loss', async () => {
    const winA = await startNode('Windows-A');
    const andB = await startNode('Android-B');

    try {
      const { scannerId: bId } = await pair(winA, andB);

      const created = await winA.api('POST', '/api/transactions', {
        type: 'Expense', category: 'Food', amount: 300, wallet: 'UPI', memo: 'dinner'
      });
      await winA.api('POST', `/api/sync/peer/${bId}`);

      const txnA = created.body;
      const txnB = (await andB.api('GET', '/api/transactions')).body.transactions[0];

      // A deletes offline while B edits amount offline
      await winA.api('DELETE', `/api/transactions/${txnA.id}`);
      await andB.api('PUT', `/api/transactions/${txnB.id}`, { ...txnB, amount: 450, memo: 'updated dinner' });

      const syncRes = await winA.api('POST', `/api/sync/peer/${bId}`);
      assert.ok(syncRes.body.conflicts_created >= 1);

      const conflicts = (await winA.api('GET', '/api/conflicts?status=Open')).body;
      assert.equal(conflicts.length, 1);
      assert.equal(conflicts[0].conflict_type, 'DELETE_VS_EDIT');

      // Resolve by keeping remote edit (restore transaction)
      await winA.api('POST', `/api/conflicts/${conflicts[0].conflict_id}/resolve`, { choice: 'remote' });
      const activeA = (await winA.api('GET', '/api/transactions')).body;
      assert.equal(activeA.total, 1);
      assert.equal(activeA.transactions[0].amount, 450);

      // Concurrent transfers on A and B (Case G)
      await winA.api('POST', '/api/transactions', { type: 'Transfer', amount: 500, wallet: 'UPI', transfer_wallet: 'Cash', memo: 'atm' });
      await andB.api('POST', '/api/transactions', { type: 'Transfer', amount: 200, wallet: 'Cash', transfer_wallet: 'Bank Account', memo: 'deposit' });
      await winA.api('POST', `/api/sync/peer/${bId}`);

      const walA = (await winA.api('GET', '/api/wallets')).body;
      const walB = (await andB.api('GET', '/api/wallets')).body;
      assert.deepEqual(
        walA.map((w) => [w.name, w.current_balance]),
        walB.map((w) => [w.name, w.current_balance])
      );
    } finally {
      await winA.cleanup();
      await andB.cleanup();
    }
  });

  it('converges across 4 devices syncing out-of-order (Windows-A, Android-B, Android-C, Windows-D)', async () => {
    const winA = await startNode('Windows-A');
    const andB = await startNode('Android-B');
    const andC = await startNode('Android-C');
    const winD = await startNode('Windows-D');

    try {
      const { scannerId: bOnA } = await pair(winA, andB);
      const { scannerId: cOnB } = await pair(andB, andC);
      const { scannerId: dOnC } = await pair(andC, winD);

      await winA.api('POST', '/api/transactions', { type: 'Expense', category: 'Food', amount: 111.10, wallet: 'UPI', memo: 'from-A' });
      await andB.api('POST', '/api/transactions', { type: 'Expense', category: 'Personal', amount: 222.20, wallet: 'Cash', memo: 'from-B' });
      await andC.api('POST', '/api/transactions', { type: 'Income', category: 'Work', amount: 5000.00, wallet: 'UPI', memo: 'from-C' });
      await winD.api('POST', '/api/transactions', { type: 'Expense', category: 'Bills', amount: 333.30, wallet: 'UPI', memo: 'from-D' });

      // Chain propagation: A<->B, B<->C, C<->D, then back C<->B, B<->A
      await winA.api('POST', `/api/sync/peer/${bOnA}`);
      await andB.api('POST', `/api/sync/peer/${cOnB}`);
      await andC.api('POST', `/api/sync/peer/${dOnC}`);
      await andB.api('POST', `/api/sync/peer/${cOnB}`);
      await winA.api('POST', `/api/sync/peer/${bOnA}`);

      const sums = await Promise.all([
        winA.api('GET', '/api/summary'),
        andB.api('GET', '/api/summary'),
        andC.api('GET', '/api/summary'),
        winD.api('GET', '/api/summary')
      ]);

      for (const s of sums) {
        assert.equal(s.body.totalIncome, 5000);
        assert.equal(s.body.totalExpense, 666.6);
        assert.equal(s.body.netBalance, 4333.4);
      }
    } finally {
      await winA.cleanup();
      await andB.cleanup();
      await andC.cleanup();
      await winD.cleanup();
    }
  });

  it('blocks replay nonces, tampered checksums, and safely handles SQL injection payloads', async () => {
    const winA = await startNode('Windows-A');
    const andB = await startNode('Android-B');

    try {
      const { scannerId: bId } = await pair(winA, andB);
      const dev = winA.db.prepare('SELECT * FROM devices WHERE device_id = ?').get(bId);

      // Replay nonce protection
      const ts = String(Date.now());
      const nonce = 'fixed-replay-nonce-123';
      const bodyStr = JSON.stringify({ protocol_version: 1, vector: {} });
      const sig = signSyncRequest(dev.shared_secret, {
        method: 'POST',
        path: '/api/sync/handshake',
        timestamp: ts,
        nonce,
        body: bodyStr
      });

      const first = await winA.api('POST', '/api/sync/handshake', bodyStr, {
        'X-Device-Id': bId, 'X-Timestamp': ts, 'X-Nonce': nonce, 'X-Signature': sig
      });
      assert.equal(first.status, 200);

      const replay = await winA.api('POST', '/api/sync/handshake', bodyStr, {
        'X-Device-Id': bId, 'X-Timestamp': ts, 'X-Nonce': nonce, 'X-Signature': sig
      });
      assert.equal(replay.status, 401);
      assert.equal(replay.body.code, 'REPLAY_DETECTED');

      // Tampered operation checksum must be rejected
      const badOp = {
        operation_id: 'tampered-op-1',
        entity_type: 'transaction',
        entity_id: 'tampered-txn-1',
        operation_type: 'CREATE',
        origin_device_id: bId,
        origin_sequence: 1,
        schema_version: 1,
        base_revision: 0,
        changed_fields: ['amount_paise'],
        payload: { amount_paise: 999999, type: 'Income', category: 'Work', wallet: 'UPI', date: new Date().toISOString() },
        created_at: new Date().toISOString(),
        checksum: '0'.repeat(64)
      };
      const pushBody = JSON.stringify({ operations: [badOp] });
      const pushNonce = 'nonce-tamper-check';
      const pushTs = String(Date.now());
      const pushSig = signSyncRequest(dev.shared_secret, {
        method: 'POST', path: '/api/sync/push', timestamp: pushTs, nonce: pushNonce, body: pushBody
      });
      const pushRes = await winA.api('POST', '/api/sync/push', pushBody, {
        'X-Device-Id': bId, 'X-Timestamp': pushTs, 'X-Nonce': pushNonce, 'X-Signature': pushSig
      });
      assert.equal(pushRes.status, 200);
      assert.equal(pushRes.body.rejected, 1);
      assert.equal(pushRes.body.applied, 0);

      // SQL injection payload in memo & search
      const sqli = "'; DROP TABLE transactions; --";
      const sqliRes = await winA.api('POST', '/api/transactions', {
        type: 'Expense', category: 'Food', amount: 25, wallet: 'UPI', memo: sqli
      });
      assert.equal(sqliRes.status, 201);
      const searchRes = await winA.api('GET', `/api/transactions?search=${encodeURIComponent(sqli)}`);
      assert.equal(searchRes.status, 200);
      assert.equal(searchRes.body.total, 1);
    } finally {
      await winA.cleanup();
      await andB.cleanup();
    }
  });

  it('syncs 1,000 transactions in batches cleanly with exact paise convergence', async () => {
    const winA = await startNode('Windows-A');
    const andB = await startNode('Android-B');

    try {
      const { scannerId: bId } = await pair(winA, andB);

      // Insert 1,000 transactions via model inside a single transaction for speed
      const { createTransactionModel } = require('../../src/models/transactionModel');
      const model = createTransactionModel(winA.db);
      winA.db.exec('BEGIN IMMEDIATE');
      for (let i = 0; i < 1000; i++) {
        model.create({
          date: '2026-11-01T10:00:00.000Z',
          type: 'Expense',
          category: 'Food',
          amount: 10.25,
          currency: 'INR',
          memo: `bulk-${i}`,
          wallet: 'UPI'
        });
      }
      winA.db.exec('COMMIT');

      const syncRes = await winA.api('POST', `/api/sync/peer/${bId}`);
      assert.equal(syncRes.status, 200);
      assert.equal(syncRes.body.pushed, 500);

      // Pull remaining 500 from B's side
      const bDevices = (await andB.api('GET', '/api/devices')).body;
      await andB.api('POST', `/api/sync/peer/${bDevices[0].device_id}`);

      const sumA = (await winA.api('GET', '/api/summary')).body;
      const sumB = (await andB.api('GET', '/api/summary')).body;
      assert.equal(sumA.totalExpense, 10250);
      assert.equal(sumB.totalExpense, 10250);
    } finally {
      await winA.cleanup();
      await andB.cleanup();
    }
  });
});
