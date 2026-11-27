'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createApp } = require('../../src/app');
const { createEncryptedBackup, runDailyAutoBackup } = require('../../src/services/backupService');

async function startNode(name) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `mm-nf-${name}-`));
  const dbPath = path.join(tmpDir, `${name}.db`);
  const { app, db, close } = createApp({ dbPath, csvPath: null, seed: true });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  async function api(method, urlPath, body) {
    const opts = { method, headers: {} };
    if (body !== undefined) {
      opts.body = JSON.stringify(body);
      opts.headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(`${baseUrl}${urlPath}`, opts);
    return { status: res.status, body: await res.json() };
  }

  async function cleanup() {
    await new Promise((r) => server.close(r));
    close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return { name, db, port, tmpDir, api, cleanup };
}

describe('Complete Feature Verification (Tags, Settings, Diagnostics, Sync Sessions, Join-Remote & Retention)', () => {
  it('supports scanner-initiated join-remote QR pairing, records sync_sessions, and returns diagnostics', async () => {
    const winA = await startNode('Windows-A');
    const andB = await startNode('Android-B');

    try {
      const inv = await winA.api('POST', '/api/pairing/create', { host: '127.0.0.1', port: winA.port });
      assert.equal(inv.status, 201);

      const joinRes = await andB.api('POST', '/api/pairing/join-remote', {
        qr_payload: inv.body.qr_payload,
        my_host: '127.0.0.1',
        my_port: andB.port
      });
      assert.equal(joinRes.status, 201);
      assert.equal(joinRes.body.status, 'Paired');

      const appRes = await winA.api('POST', `/api/pairing/${inv.body.session_id}/approve`);
      assert.equal(appRes.status, 200);
      assert.equal(appRes.body.status, 'Completed');

      const peerId = appRes.body.device.device_id;
      const syncRes = await winA.api('POST', `/api/sync/peer/${peerId}`);
      assert.equal(syncRes.status, 200);

      const sessions = (await winA.api('GET', '/api/sync/sessions')).body;
      assert.equal(sessions.length, 1);
      assert.equal(sessions[0].status, 'Success');

      const diag = (await winA.api('GET', '/api/devices/diagnostics')).body;
      assert.equal(diag.mdns_service, '_expensetracker._tcp.local');
      assert.ok(Array.isArray(diag.paired_peers) && diag.paired_peers.length === 1);
    } finally {
      await winA.cleanup();
      await andB.cleanup();
    }
  });

  it('persists tags, user_settings, and enforces daily backup retention pruning', async () => {
    const node = await startNode('Windows-Settings');
    try {
      const t1 = await node.api('POST', '/api/tags', { name: 'reimbursable', color: '#059669' });
      assert.equal(t1.status, 201);
      const tags = (await node.api('GET', '/api/tags')).body;
      assert.equal(tags.length, 1);
      assert.equal(tags[0].name, 'reimbursable');
      assert.equal((await node.api('DELETE', `/api/tags/${t1.body.id}`)).status, 200);

      const setRes = await node.api('PUT', '/api/settings', { theme: 'dark', currency: 'INR' });
      assert.equal(setRes.status, 200);
      assert.equal(setRes.body.theme, 'dark');
      const getSet = (await node.api('GET', '/api/settings')).body;
      assert.equal(getSet.theme, 'dark');

      const backupDir = path.join(node.tmpDir, 'backups');
      createEncryptedBackup(node.db, { passphrase: 'pass', backupDir });
      createEncryptedBackup(node.db, { passphrase: 'pass', backupDir });
      node.db.prepare("UPDATE backup_history SET created_at = '2020-01-01T00:00:00.000Z'").run();
      runDailyAutoBackup(node.db, { backupDir, passphrase: 'pass', retentionCount: 2 });

      const remaining = (await node.api('GET', '/api/backups')).body;
      assert.equal(remaining.length, 2);
    } finally {
      await node.cleanup();
    }
  });
});
