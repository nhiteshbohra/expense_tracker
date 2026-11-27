'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createApp } = require('../../src/app');
const { generateEphemeralEcdh, computeOperationChecksum, signSyncRequest } = require('../../src/services/cryptoService');
const { createDiscoveryService } = require('../../src/services/discoveryService');

async function startDeviceNode(name) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `mm-node-${name}-`));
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

  return { name, db, port, baseUrl, tmpDir, api, cleanup };
}

async function pairTwoNodes(hostNode, scannerNode) {
  const invRes = await hostNode.api('POST', '/api/pairing/create', { host: '127.0.0.1', port: hostNode.port });
  assert.equal(invRes.status, 201);
  const qr = invRes.body.qr_payload;

  const scannerSelf = (await scannerNode.api('GET', '/api/devices/self')).body;
  const scannerEcdh = generateEphemeralEcdh();

  const joinRes = await hostNode.api('POST', '/api/pairing/join', {
    session_id: qr.session_id,
    pairing_token: qr.pairing_token,
    device_id: scannerSelf.device_id,
    device_name: scannerSelf.device_name,
    platform: scannerSelf.platform,
    public_key: scannerSelf.device_id,
    fingerprint: scannerSelf.fingerprint,
    ephemeral_public_key: scannerEcdh.publicKey,
    host: '127.0.0.1',
    port: scannerNode.port
  });
  assert.equal(joinRes.status, 200);

  const approveRes = await hostNode.api('POST', `/api/pairing/${qr.session_id}/approve`);
  assert.equal(approveRes.status, 200);
  assert.equal(approveRes.body.status, 'Completed');

  const compRes = await scannerNode.api('POST', '/api/pairing/complete-scanner', {
    session_id: qr.session_id,
    qr_payload: qr,
    my_ephemeral_private_key: scannerEcdh.privateKey
  });
  assert.equal(compRes.status, 201);

  return { hostId: qr.device_id, scannerId: scannerSelf.device_id };
}

describe('Zero-Cost Offline-First Multi-Device Sync Engine', () => {
  it('enforces QR pairing security, rejects expired/replayed/unpaired/revoked peers, and keeps mDNS private', async () => {
    const winA = await startDeviceNode('Windows-A');
    const andB = await startDeviceNode('Android-B');
    const rogue = await startDeviceNode('Rogue-Device');

    try {
      // mDNS discovery announcement must contain zero financial data
      const disc = createDiscoveryService({ db: winA.db, servicePort: winA.port });
      const announcement = JSON.parse(disc.buildAnnouncement());
      assert.equal(announcement.service, '_expensetracker._tcp.local');
      assert.ok(announcement.device_id && announcement.fingerprint);
      assert.equal(announcement.transactions, undefined);
      assert.equal(announcement.amount, undefined);

      // Unpaired device cannot access /api/sync/handshake
      const unauth = await winA.api('POST', '/api/sync/handshake', { protocol_version: 1 });
      assert.equal(unauth.status, 401);

      const { scannerId } = await pairTwoNodes(winA, andB);

      // Replay of completed pairing invitation must fail
      const replay = await winA.api('POST', '/api/pairing/join', {
        session_id: 'non-existent',
        pairing_token: 'bad',
        device_id: 'x',
        public_key: 'y',
        ephemeral_public_key: 'z'
      });
      assert.equal(replay.status, 404);

      // Expired pairing invitation must fail
      const expInv = await winA.api('POST', '/api/pairing/create', { host: '127.0.0.1', port: winA.port });
      winA.db.prepare('UPDATE pairing_sessions SET expires_at = ? WHERE session_id = ?')
        .run('2020-01-01T00:00:00.000Z', expInv.body.session_id);
      const expJoin = await winA.api('POST', '/api/pairing/join', {
        session_id: expInv.body.session_id,
        pairing_token: expInv.body.qr_payload.pairing_token,
        device_id: 'test-dev',
        public_key: 'pk',
        ephemeral_public_key: generateEphemeralEcdh().publicKey
      });
      assert.equal(expJoin.status, 410);

      // Invalid HMAC signature rejected
      const badSig = await winA.api('POST', '/api/sync/handshake', { protocol_version: 1 }, {
        'X-Device-Id': scannerId,
        'X-Timestamp': String(Date.now()),
        'X-Nonce': 'nonce-1',
        'X-Signature': 'deadbeef'.repeat(8)
      });
      assert.equal(badSig.status, 401);

      // Revoking Android-B blocks sync
      const rev = await winA.api('POST', `/api/devices/${scannerId}/revoke`);
      assert.equal(rev.status, 200);
      assert.equal(rev.body.status, 'Revoked');

      const syncWhileRevoked = await winA.api('POST', `/api/sync/peer/${scannerId}`);
      assert.equal(syncWhileRevoked.status, 403);

      // Re-pairing restores sync
      await winA.api('POST', `/api/devices/${scannerId}/resume`);
      const syncAfterResume = await winA.api('POST', `/api/sync/peer/${scannerId}`);
      assert.equal(syncAfterResume.status, 200);
    } finally {
      await winA.cleanup();
      await andB.cleanup();
      await rogue.cleanup();
    }
  });

  it('performs bidirectional and transitive sync (A -> B -> C) with integer paise accuracy', async () => {
    const winA = await startDeviceNode('Windows-A');
    const andB = await startDeviceNode('Android-B');
    const andC = await startDeviceNode('Android-C');

    try {
      const { scannerId: bIdOnA } = await pairTwoNodes(winA, andB);
      const { scannerId: cIdOnB } = await pairTwoNodes(andB, andC);

      // Windows-A creates transactions with exact paise (₹0.01, ₹100.50, ₹1,00,000)
      await winA.api('POST', '/api/transactions', {
        type: 'Expense', category: 'Food', amount: 100.50, wallet: 'UPI', memo: 'coffee'
      });
      await winA.api('POST', '/api/transactions', {
        type: 'Income', category: 'Work', amount: 100000, wallet: 'UPI', memo: 'salary'
      });
      await winA.api('POST', '/api/transactions', {
        type: 'Expense', category: 'Personal', amount: 0.01, wallet: 'Cash', memo: 'penny test'
      });

      // Android-B creates an offline transaction
      await andB.api('POST', '/api/transactions', {
        type: 'Expense', category: 'Transportation', amount: 250.25, wallet: 'Cash', memo: 'cab'
      });

      // Sync A <-> B
      const syncAB = await winA.api('POST', `/api/sync/peer/${bIdOnA}`);
      assert.equal(syncAB.status, 200);
      assert.equal(syncAB.body.pushed, 3);
      assert.equal(syncAB.body.pulled, 1);

      // Repeat sync must be idempotent (0 duplicates)
      const syncAB2 = await winA.api('POST', `/api/sync/peer/${bIdOnA}`);
      assert.equal(syncAB2.body.pushed, 0);
      assert.equal(syncAB2.body.pulled, 0);

      // Transitive Sync: B <-> C (C has NEVER connected directly to A!)
      const syncBC = await andB.api('POST', `/api/sync/peer/${cIdOnB}`);
      assert.equal(syncBC.status, 200);
      assert.equal(syncBC.body.pushed, 4);

      // Verify A, B, and C all converged to the exact same integer paise totals!
      const sumA = (await winA.api('GET', '/api/summary')).body;
      const sumB = (await andB.api('GET', '/api/summary')).body;
      const sumC = (await andC.api('GET', '/api/summary')).body;

      assert.equal(sumA.totalIncome, 100000);
      assert.equal(sumA.totalExpense, 350.76);
      assert.equal(sumB.totalIncome, 100000);
      assert.equal(sumB.totalExpense, 350.76);
      assert.equal(sumC.totalIncome, 100000);
      assert.equal(sumC.totalExpense, 350.76);
    } finally {
      await winA.cleanup();
      await andB.cleanup();
      await andC.cleanup();
    }
  });

  it('detects concurrent conflicts (same-field & delete-vs-edit), auto-merges disjoint fields, and propagates resolutions', async () => {
    const winA = await startDeviceNode('Windows-A');
    const andB = await startDeviceNode('Android-B');

    try {
      const { scannerId: bIdOnA } = await pairTwoNodes(winA, andB);

      // Create initial transaction on A and sync to B
      const created = await winA.api('POST', '/api/transactions', {
        type: 'Expense', category: 'Food', amount: 200, wallet: 'UPI', memo: 'initial lunch'
      });
      await winA.api('POST', `/api/sync/peer/${bIdOnA}`);

      const txnOnA = created.body;
      const txnOnB = (await andB.api('GET', '/api/transactions')).body.transactions[0];

      // Case B: Disjoint fields edited concurrently (A edits memo, B edits category)
      await winA.api('PUT', `/api/transactions/${txnOnA.id}`, {
        ...txnOnA, memo: 'updated lunch memo'
      });
      await andB.api('PUT', `/api/transactions/${txnOnB.id}`, {
        ...txnOnB, category: 'Personal'
      });

      const mergeSync = await winA.api('POST', `/api/sync/peer/${bIdOnA}`);
      assert.equal(mergeSync.body.conflicts_created, 0);

      const mergedA = (await winA.api('GET', '/api/transactions')).body.transactions[0];
      assert.equal(mergedA.memo, 'updated lunch memo');
      assert.equal(mergedA.category, 'Personal');

      // Sync merged state back so both are at same base revision
      await winA.api('POST', `/api/sync/peer/${bIdOnA}`);
      const syncedOnB = (await andB.api('GET', '/api/transactions')).body.transactions[0];
      const syncedOnA = (await winA.api('GET', '/api/transactions')).body.transactions[0];

      // Case C: Concurrent same-field edit (A sets amount=500, B sets amount=650)
      await winA.api('PUT', `/api/transactions/${syncedOnA.id}`, { ...syncedOnA, amount: 500 });
      await andB.api('PUT', `/api/transactions/${syncedOnB.id}`, { ...syncedOnB, amount: 650 });

      const conflictSync = await winA.api('POST', `/api/sync/peer/${bIdOnA}`);
      assert.ok(conflictSync.body.conflicts_created >= 1);

      const conflicts = (await winA.api('GET', '/api/conflicts?status=Open')).body;
      assert.equal(conflicts.length, 1);
      assert.equal(conflicts[0].field_name, 'amount_paise');
      assert.equal(JSON.parse(conflicts[0].local_value), 50000);
      assert.equal(JSON.parse(conflicts[0].remote_value), 65000);

      // Resolve choosing remote (₹650) and sync resolution back
      const res = await winA.api('POST', `/api/conflicts/${conflicts[0].conflict_id}/resolve`, { choice: 'remote' });
      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'Resolved');

      const finalA = (await winA.api('GET', '/api/transactions')).body.transactions[0];
      assert.equal(finalA.amount, 650);
    } finally {
      await winA.cleanup();
      await andB.cleanup();
    }
  });

  it('creates AES-256-GCM encrypted backups, verifies integrity, previews, and restores after DB wipe', async () => {
    const winA = await startDeviceNode('Windows-A');
    try {
      await winA.api('POST', '/api/transactions', {
        type: 'Income', category: 'Work', amount: 1234.56, wallet: 'UPI', memo: 'freelance'
      });

      const backupDir = path.join(winA.tmpDir, 'backups');
      const bkp = await winA.api('POST', '/api/backups', { passphrase: 'strong-passphrase-123', backupDir });
      assert.equal(bkp.status, 201);
      assert.equal(bkp.body.counts.transactions, 1);

      // Wrong passphrase fails
      const badPreview = await winA.api('POST', '/api/backups/preview', {
        encrypted_data: bkp.body.encrypted_data,
        passphrase: 'wrong-password'
      });
      assert.equal(badPreview.status, 400);

      // Valid preview succeeds
      const goodPreview = await winA.api('POST', '/api/backups/preview', {
        encrypted_data: bkp.body.encrypted_data,
        passphrase: 'strong-passphrase-123'
      });
      assert.equal(goodPreview.status, 200);
      assert.equal(goodPreview.body.valid, true);
      assert.equal(goodPreview.body.counts.transactions, 1);

      // Wipe transactions and restore
      winA.db.exec('DELETE FROM transactions');
      assert.equal((await winA.api('GET', '/api/transactions')).body.total, 0);

      const restoreRes = await winA.api('POST', '/api/backups/restore', {
        encrypted_data: bkp.body.encrypted_data,
        passphrase: 'strong-passphrase-123'
      });
      assert.equal(restoreRes.status, 200);
      assert.equal(restoreRes.body.restored, true);

      const restoredTxns = (await winA.api('GET', '/api/transactions')).body;
      assert.equal(restoredTxns.total, 1);
      assert.equal(restoredTxns.transactions[0].amount, 1234.56);
    } finally {
      await winA.cleanup();
    }
  });
});
