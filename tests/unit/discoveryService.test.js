'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('dgram');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createApp } = require('../../src/app');
const {
  createDiscoveryService,
  computeBroadcastAddress,
  SERVICE_TYPE
} = require('../../src/services/discoveryService');

test('computeBroadcastAddress calculates subnet broadcast accurately', () => {
  assert.equal(computeBroadcastAddress('192.168.1.53', '255.255.255.0'), '192.168.1.255');
  assert.equal(computeBroadcastAddress('10.0.4.12', '255.255.0.0'), '10.0.255.255');
  assert.equal(computeBroadcastAddress('invalid', '255.255.255.0'), null);
});

test('discoveryService caches unpaired peers and replies immediately to UDP discover probes', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-disc-'));
  const dbPath = path.join(tmpDir, 'disc.db');
  const { db, close } = createApp({ dbPath, seed: false });
  const testUdpPort = 41987;
  const discovery = createDiscoveryService({ db, servicePort: 18473, discoveryPort: testUdpPort });
  discovery.start();

  const probeSock = dgram.createSocket('udp4');
  try {
    await new Promise((r) => setTimeout(r, 80));

    const replyPromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('No UDP reply to discover probe')), 1500);
      probeSock.once('message', (msg) => {
        clearTimeout(timer);
        resolve(JSON.parse(msg.toString('utf8')));
      });
    });

    const probeMsg = Buffer.from(JSON.stringify({
      service: SERVICE_TYPE,
      protocol_version: 1,
      type: 'discover',
      device_id: 'android-test-phone',
      device_name: 'Pixel-Test',
      platform: 'Android',
      port: 0,
      can_accept_http: false,
      fingerprint: 'ABCD1234'
    }));

    await new Promise((resolve, reject) => {
      probeSock.send(probeMsg, 0, probeMsg.length, testUdpPort, '127.0.0.1', (err) => (err ? reject(err) : resolve()));
    });

    const reply = await replyPromise;
    assert.equal(reply.service, SERVICE_TYPE);
    assert.equal(reply.type, 'announce');
    assert.equal(reply.port, 18473);
    assert.equal(reply.can_accept_http, true);

    const nearby = discovery.getNearbyPeers();
    const phone = nearby.find((p) => p.device_id === 'android-test-phone');
    assert.ok(phone, 'Unpaired Android peer should be tracked in nearbyPeers');
    assert.equal(phone.device_name, 'Pixel-Test');
    assert.equal(phone.platform, 'Android');
    assert.equal(phone.can_accept_http, false);
    assert.equal(phone.paired, false);
  } finally {
    probeSock.close();
    discovery.stop();
    close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('GET /api/devices/self returns lan_ips & port, GET /api/devices/nearby works, and POST /api/pairing/pair-nearby pairs two live Desktop instances', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-pair-nearby-'));
  const instA = createApp({ dbPath: path.join(tmpDir, 'a.db'), seed: false });
  const instB = createApp({ dbPath: path.join(tmpDir, 'b.db'), seed: false });

  const srvA = await new Promise((resolve) => {
    const s = instA.app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const srvB = await new Promise((resolve) => {
    const s = instB.app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const portA = srvA.address().port;
  const portB = srvB.address().port;
  instA.app.locals.servicePort = portA;
  instB.app.locals.servicePort = portB;

  try {
    // 1. /api/devices/self includes lan_ips & active port
    const selfRes = await fetch(`http://127.0.0.1:${portA}/api/devices/self`);
    assert.equal(selfRes.status, 200);
    const selfJson = await selfRes.json();
    assert.ok(Array.isArray(selfJson.lan_ips));
    assert.equal(selfJson.port, portA);

    // 2. /api/devices/nearby?quick=1 returns ok + peers array
    const nearbyRes = await fetch(`http://127.0.0.1:${portA}/api/devices/nearby?quick=1`);
    assert.equal(nearbyRes.status, 200);
    const nearbyJson = await nearbyRes.json();
    assert.equal(nearbyJson.ok, true);
    assert.ok(Array.isArray(nearbyJson.peers));
    assert.equal(nearbyJson.port, portA);

    // 3. Pair Desktop A -> Desktop B via /api/pairing/pair-nearby
    const pairRes = await fetch(`http://127.0.0.1:${portA}/api/pairing/pair-nearby`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host: '127.0.0.1', port: portB })
    });
    assert.equal(pairRes.status, 201);
    const pairJson = await pairRes.json();
    assert.equal(pairJson.status, 'Paired');
    assert.equal(pairJson.device.host, '127.0.0.1');
    assert.equal(pairJson.device.port, portB);

    // Verify both A and B now list each other as Paired
    const listA = await (await fetch(`http://127.0.0.1:${portA}/api/devices`)).json();
    const listB = await (await fetch(`http://127.0.0.1:${portB}/api/devices`)).json();
    assert.equal(listA.length, 1);
    assert.equal(listA[0].status, 'Paired');
    assert.equal(listB.length, 1);
    assert.equal(listB[0].status, 'Paired');
  } finally {
    await new Promise((r) => srvA.close(r));
    await new Promise((r) => srvB.close(r));
    instA.close();
    instB.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Mutual-approval ECDH pairing flow: initiate -> pending notification -> Accept -> matching shared secrets & live sync, plus Decline flow', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-mutual-pair-'));
  const instA = createApp({ dbPath: path.join(tmpDir, 'a.db'), seed: false });
  const instB = createApp({ dbPath: path.join(tmpDir, 'b.db'), seed: false });

  const srvA = await new Promise((resolve) => {
    const s = instA.app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const srvB = await new Promise((resolve) => {
    const s = instB.app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const portA = srvA.address().port;
  const portB = srvB.address().port;
  instA.app.locals.servicePort = portA;
  instB.app.locals.servicePort = portB;

  try {
    // 1. Device A clicks Pair on Device B -> sends live pairing request
    const initRes = await fetch(`http://127.0.0.1:${portA}/api/pairing/initiate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host: '127.0.0.1', port: portB, device_name: 'Laptop-B', platform: 'Linux', can_accept_http: true })
    });
    assert.equal(initRes.status, 201);
    const initJson = await initRes.json();
    assert.equal(initJson.status, 'Pending');
    assert.match(initJson.verification_code, /^\d{3} \d{3}$/);

    // 2. Device B sees the incoming notification in /api/pairing/pending with the EXACT SAME 6-digit code
    const pendingRes = await fetch(`http://127.0.0.1:${portB}/api/pairing/pending`);
    const pendingList = await pendingRes.json();
    assert.equal(pendingList.length, 1);
    assert.equal(pendingList[0].session_id, initJson.session_id);
    assert.equal(pendingList[0].verification_code, initJson.verification_code);

    // 3. Before Device B accepts, Device A polls and still sees Pending
    const pollPending = await (await fetch(`http://127.0.0.1:${portA}/api/pairing/outgoing/${initJson.session_id}/poll`)).json();
    assert.equal(pollPending.status, 'Pending');

    // 4. Device B clicks "Accept & Pair"
    const approveRes = await fetch(`http://127.0.0.1:${portB}/api/pairing/${initJson.session_id}/approve`, { method: 'POST' });
    assert.equal(approveRes.status, 200);
    const approveJson = await approveRes.json();
    assert.equal(approveJson.status, 'Completed');

    // 5. Device A polls -> receives B's ephemeral key & derives the EXACT SAME ECDH shared secret!
    const pollDone = await (await fetch(`http://127.0.0.1:${portA}/api/pairing/outgoing/${initJson.session_id}/poll`)).json();
    assert.equal(pollDone.status, 'Completed');
    assert.ok(pollDone.device.device_id);

    const devOnA = instA.db.prepare('SELECT shared_secret, status FROM devices WHERE device_id = ?').get(pollDone.device.device_id);
    const devOnB = instB.db.prepare('SELECT shared_secret, status FROM devices WHERE device_id = ?').get(approveJson.device.device_id);
    assert.equal(devOnA.status, 'Paired');
    assert.equal(devOnB.status, 'Paired');
    assert.equal(devOnA.shared_secret, devOnB.shared_secret, 'Both devices must derive identical ECDH P-256 shared secrets');

    // 6. Verify authenticated HMAC sync succeeds immediately using the exchanged key
    const syncRes = await fetch(`http://127.0.0.1:${portA}/api/sync/peer/${encodeURIComponent(pollDone.device.device_id)}`, { method: 'POST' });
    assert.equal(syncRes.status, 200);

    // 7. Test Decline flow: Device A sends another request, Device B clicks Decline
    const init2 = await (await fetch(`http://127.0.0.1:${portA}/api/pairing/initiate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host: '127.0.0.1', port: portB, device_name: 'Laptop-B', platform: 'Linux', can_accept_http: true })
    })).json();
    await fetch(`http://127.0.0.1:${portB}/api/pairing/${init2.session_id}/reject`, { method: 'POST' });
    const pollRej = await (await fetch(`http://127.0.0.1:${portA}/api/pairing/outgoing/${init2.session_id}/poll`)).json();
    assert.equal(pollRej.status, 'Rejected');

    // 8. Test Desktop -> Android UDP pre-approved session completes atomically on /api/pairing/join
    const pairingService = require('../../src/services/pairingService');
    const { generateEphemeralEcdh } = require('../../src/services/cryptoService');
    const udpOut = pairingService.createOutgoingUdpPairing(instA.db, { host: '127.0.0.1', port: portA });
    const phoneEcdh = generateEphemeralEcdh();
    const joinRes = await fetch(`http://127.0.0.1:${portA}/api/pairing/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: udpOut.session_id,
        pairing_token: udpOut.payload.pairing_token,
        device_id: 'android-udp-test',
        device_name: 'My-Android',
        platform: 'Android',
        public_key: 'apk-android-udp-test',
        fingerprint: 'ANDROID1',
        ephemeral_public_key: phoneEcdh.publicKey
      })
    });
    assert.equal(joinRes.status, 200);
    const joinJson = await joinRes.json();
    assert.equal(joinJson.status, 'Completed');
    assert.equal(joinJson.completed, true);
  } finally {
    await new Promise((r) => srvA.close(r));
    await new Promise((r) => srvB.close(r));
    instA.close();
    instB.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
