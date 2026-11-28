'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../../src/app');
const { generateEphemeralEcdh } = require('../../src/services/cryptoService');

async function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-cdr-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const { app, close } = createApp({ dbPath, csvPath: null, seed: true });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    async request(p, opts = {}) {
      const res = await fetch(`${baseUrl}${p}`, {
        method: opts.method || 'GET',
        headers: { 'Content-Type': 'application/json' },
        body: opts.body ? JSON.stringify(opts.body) : undefined
      });
      return { status: res.status, body: await res.json() };
    },
    async cleanup() {
      await new Promise((r) => server.close(r));
      close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  };
}

describe('Multi-cycle Connect / Disconnect / Reconnect Pairing & Sync', () => {
  it('survives 3 consecutive pair -> sync -> revoke/delete -> re-pair -> sync cycles cleanly', async (t) => {
    const laptop = await startTestServer();
    t.after(() => laptop.cleanup());

    const phoneId = 'android-cycle-test';
    const ecdh = generateEphemeralEcdh();

    async function pairPhone() {
      const createRes = await laptop.request('/api/pairing/create', {
        method: 'POST',
        body: { host: '127.0.0.1', port: 3000 }
      });
      assert.equal(createRes.status, 201);
      const qr = createRes.body.qr_payload;

      const joinRes = await laptop.request('/api/pairing/join', {
        method: 'POST',
        body: {
          session_id: qr.session_id,
          pairing_token: qr.pairing_token,
          device_id: phoneId,
          device_name: 'OPPO CPH2239',
          platform: 'Android',
          public_key: `apk-${phoneId}`,
          fingerprint: 'TEST1234',
          ephemeral_public_key: ecdh.publicKey,
          host: null,
          port: null
        }
      });
      assert.equal(joinRes.status, 200);

      const approveRes = await laptop.request(`/api/pairing/${qr.session_id}/approve`, { method: 'POST' });
      assert.equal(approveRes.status, 200);
      assert.equal(approveRes.body.status, 'Completed');
    }

    // Cycle 1: Connect -> Sync -> Verify mobile guard -> Revoke (Disconnect)
    await pairPhone();
    const ack1 = await laptop.request('/api/sync/client-ack', {
      method: 'POST',
      body: { device_id: phoneId, pulled: 5, pushed: 1 }
    });
    assert.equal(ack1.status, 200);
    assert.equal(ack1.body.ok, true);

    const mobileSyncGuard = await laptop.request(`/api/sync/peer/${phoneId}`, { method: 'POST' });
    assert.equal(mobileSyncGuard.status, 400);
    assert.equal(mobileSyncGuard.body.code, 'MOBILE_CLIENT_INITIATED');

    const revokeRes = await laptop.request(`/api/devices/${phoneId}/revoke`, { method: 'POST' });
    assert.equal(revokeRes.status, 200);

    const ackBlocked = await laptop.request('/api/sync/client-ack', {
      method: 'POST',
      body: { device_id: phoneId, pulled: 0, pushed: 0 }
    });
    assert.equal(ackBlocked.status, 403);

    // Cycle 2: Reconnect after Revoke -> Sync -> Delete (Disconnect)
    await pairPhone();
    const ack2 = await laptop.request('/api/sync/client-ack', {
      method: 'POST',
      body: { device_id: phoneId, pulled: 2, pushed: 3 }
    });
    assert.equal(ack2.status, 200);

    const delRes = await laptop.request(`/api/devices/${phoneId}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);

    // Cycle 3: Reconnect after Delete -> Sync
    await pairPhone();
    const ack3 = await laptop.request('/api/sync/client-ack', {
      method: 'POST',
      body: { device_id: phoneId, pulled: 1, pushed: 1 }
    });
    assert.equal(ack3.status, 200);

    const sessions = await laptop.request('/api/sync/sessions');
    assert.equal(sessions.status, 200);
    assert.ok(sessions.body.length >= 3);
  });
});
