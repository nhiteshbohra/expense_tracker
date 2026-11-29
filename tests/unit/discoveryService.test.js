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

test('Strict two-sided deferred-key mutual pairing: BOTH devices must Allow before any encryption key is shared; Deny shares nothing', async () => {
  const crypto = require('crypto');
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
    // 1. Device A clicks Pair on Device B -> sends live pairing alert (ZERO ECDH keys sent yet!)
    const initRes = await fetch(`http://127.0.0.1:${portA}/api/pairing/initiate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host: '127.0.0.1', port: portB, device_name: 'Laptop-B', platform: 'Linux', can_accept_http: true })
    });
    assert.equal(initRes.status, 201);
    const initJson = await initRes.json();
    assert.equal(initJson.status, 'Pending');
    assert.match(initJson.verification_code, /^\d{3} \d{3}$/);

    // Verify ZERO encryption keys exist on A or B right after initiate
    const sessOnB = instB.db.prepare('SELECT ephemeral_public_key, remote_ephemeral_key, local_approved, remote_approved FROM pairing_sessions WHERE session_id = ?').get(initJson.session_id);
    assert.equal(sessOnB.ephemeral_public_key, '');
    assert.equal(sessOnB.remote_ephemeral_key, null);
    assert.equal(sessOnB.local_approved, 0);
    assert.equal(sessOnB.remote_approved, 0);
    assert.equal(instA.db.prepare('SELECT COUNT(*) AS c FROM devices').get().c, 0);
    assert.equal(instB.db.prepare('SELECT COUNT(*) AS c FROM devices').get().c, 0);

    // 2. Device B sees the incoming notification in /api/pairing/pending with the EXACT SAME 6-digit code
    const pendingRes = await fetch(`http://127.0.0.1:${portB}/api/pairing/pending`);
    const pendingList = await pendingRes.json();
    assert.equal(pendingList.length, 1);
    assert.equal(pendingList[0].session_id, initJson.session_id);
    assert.equal(pendingList[0].verification_code, initJson.verification_code);

    // 3. Responder B clicks "Allow & Share Key" FIRST -> STILL Pending until Initiator A also clicks Allow!
    const bAllowRes = await fetch(`http://127.0.0.1:${portB}/api/pairing/request/${initJson.session_id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'responder', approved: true })
    });
    assert.equal(bAllowRes.status, 200);
    const bAllowJson = await bAllowRes.json();
    assert.equal(bAllowJson.status, 'Pending');
    assert.equal(bAllowJson.responder_approved, true);
    assert.equal(bAllowJson.initiator_approved, false);

    // Still ZERO paired devices on both sides!
    assert.equal(instA.db.prepare('SELECT COUNT(*) AS c FROM devices').get().c, 0);
    assert.equal(instB.db.prepare('SELECT COUNT(*) AS c FROM devices').get().c, 0);

    // Initiator A polls -> sees Pending + responder_approved=true, still NO keys shared
    const pollMid = await (await fetch(`http://127.0.0.1:${portA}/api/pairing/outgoing/${initJson.session_id}/poll`)).json();
    assert.equal(pollMid.status, 'Pending');
    assert.equal(pollMid.responder_approved, true);

    // 4. Now Initiator A clicks "Allow & Share Key" -> BOTH allowed -> ECDH key exchange completes!
    const aAllowRes = await fetch(`http://127.0.0.1:${portA}/api/pairing/outgoing/${initJson.session_id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approved: true })
    });
    assert.equal(aAllowRes.status, 200);
    const aAllowJson = await aAllowRes.json();
    assert.equal(aAllowJson.status, 'Completed');
    assert.ok(aAllowJson.device.device_id);

    // 5. Verify both A and B derived the EXACT SAME ECDH P-256 HKDF-SHA256 shared secret
    const peerBOnA = instA.db.prepare('SELECT shared_secret, status FROM devices WHERE device_id = ?').get(aAllowJson.device.device_id);
    const selfA = await (await fetch(`http://127.0.0.1:${portA}/api/devices/self`)).json();
    const peerAOnB = instB.db.prepare('SELECT shared_secret, status FROM devices WHERE device_id = ?').get(selfA.device_id);
    assert.equal(peerBOnA.status, 'Paired');
    assert.equal(peerAOnB.status, 'Paired');
    assert.equal(peerBOnA.shared_secret, peerAOnB.shared_secret, 'Both devices must derive identical ECDH P-256 shared secrets');

    // 6. Verify authenticated HMAC sync succeeds immediately using the exchanged key
    const syncRes = await fetch(`http://127.0.0.1:${portA}/api/sync/peer/${encodeURIComponent(aAllowJson.device.device_id)}`, { method: 'POST' });
    assert.equal(syncRes.status, 200);

    // 7. Test Responder Deny AFTER Initiator Allow -> Rejected & ZERO keys stored!
    const init2 = await (await fetch(`http://127.0.0.1:${portA}/api/pairing/initiate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host: '127.0.0.1', port: portB, device_name: 'Laptop-B', platform: 'Linux', can_accept_http: true })
    })).json();
    await fetch(`http://127.0.0.1:${portA}/api/pairing/outgoing/${init2.session_id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approved: true })
    });
    await fetch(`http://127.0.0.1:${portB}/api/pairing/request/${init2.session_id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'responder', approved: false })
    });
    const pollRej = await (await fetch(`http://127.0.0.1:${portA}/api/pairing/outgoing/${init2.session_id}/poll`)).json();
    assert.equal(pollRej.status, 'Rejected');

    // 8. Test Initiator Deny AFTER Responder Allow -> Responder sees Rejected & ZERO keys stored!
    const init3 = await (await fetch(`http://127.0.0.1:${portA}/api/pairing/initiate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host: '127.0.0.1', port: portB, device_name: 'Laptop-B', platform: 'Linux', can_accept_http: true })
    })).json();
    await fetch(`http://127.0.0.1:${portB}/api/pairing/request/${init3.session_id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'responder', approved: true })
    });
    await fetch(`http://127.0.0.1:${portA}/api/pairing/outgoing/${init3.session_id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approved: false })
    });
    const bPoll3 = await (await fetch(`http://127.0.0.1:${portB}/api/pairing/request/${init3.session_id}/status`)).json();
    assert.equal(bPoll3.status, 'Rejected');
    assert.equal(instA.db.prepare('SELECT COUNT(*) AS c FROM devices').get().c, 1);
    assert.equal(instB.db.prepare('SELECT COUNT(*) AS c FROM devices').get().c, 1);

    // 9. Verify RFC-5869 WebCrypto HKDF-SHA256 matches Node crypto.hkdfSync byte-for-byte
    const e1 = crypto.createECDH('prime256v1'); e1.generateKeys();
    const e2 = crypto.createECDH('prime256v1'); e2.generateKeys();
    const rawSecret = e1.computeSecret(e2.getPublicKey());
    const salt = Buffer.from(initJson.session_id, 'utf8');
    const info = Buffer.from('sync-hmac-key', 'utf8');
    const nodeHkdf = Buffer.from(crypto.hkdfSync('sha256', rawSecret, salt, info, 32)).toString('hex');
    const prk = crypto.createHmac('sha256', salt).update(rawSecret).digest();
    const okm = crypto.createHmac('sha256', prk).update(Buffer.concat([info, Buffer.from([1])])).digest('hex');
    assert.equal(okm, nodeHkdf, 'RFC-5869 1-block HMAC-SHA256 extraction+expansion must match Node hkdfSync');
  } finally {
    await new Promise((r) => srvA.close(r));
    await new Promise((r) => srvB.close(r));
    instA.close();
    instB.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Paired devices are excluded from Find Nearby Devices scan and auto-sync transactions when seen', async () => {
  const { scanLanPeers } = require('../../src/services/discoveryService');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-paired-exclude-'));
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

  const udpPortA = 41988;
  const discA = createDiscoveryService({ db: instA.db, servicePort: portA, discoveryPort: udpPortA });
  discA.start();

  try {
    await new Promise((r) => setTimeout(r, 60));

    // Pair A -> B
    const pairRes = await fetch(`http://127.0.0.1:${portA}/api/pairing/pair-nearby`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host: '127.0.0.1', port: portB })
    });
    assert.equal(pairRes.status, 201);
    const { device: devB } = await pairRes.json();

    // Simulate UDP announce from B on a LAN IP (10.99.99.5) and another unpaired peer C (10.99.99.6)
    const selfB = await (await fetch(`http://127.0.0.1:${portB}/api/devices/self`)).json();
    const sock = dgram.createSocket('udp4');
    await new Promise((resolve) => {
      const sendMsg = (obj, cb) => {
        const b = Buffer.from(JSON.stringify(obj), 'utf8');
        sock.send(b, 0, b.length, udpPortA, '127.0.0.1', cb);
      };
      sendMsg({
        service: SERVICE_TYPE,
        protocol_version: 1,
        type: 'announce',
        device_id: selfB.device_id,
        device_name: selfB.device_name,
        platform: selfB.platform,
        port: portB,
        can_accept_http: true,
        fingerprint: selfB.fingerprint
      }, () => {
        sendMsg({
          service: SERVICE_TYPE,
          protocol_version: 1,
          type: 'announce',
          device_id: 'unpaired-device-c',
          device_name: 'Unpaired-Phone',
          platform: 'Android',
          port: 18473,
          can_accept_http: true,
          fingerprint: 'UNPAIRED1'
        }, () => {
          sock.close();
          resolve();
        });
      });
    });

    await new Promise((r) => setTimeout(r, 60));

    // Ensure default wallet & category exist on clean DBs
    instA.db.prepare("INSERT OR IGNORE INTO wallets (name, color, icon, initial_balance) VALUES ('UPI', '#059669', 'smartphone', 0)").run();
    instA.db.prepare("INSERT OR IGNORE INTO categories (name, type, color) VALUES ('Food', 'Expense', '#f59e0b')").run();
    instB.db.prepare("INSERT OR IGNORE INTO wallets (name, color, icon, initial_balance) VALUES ('UPI', '#059669', 'smartphone', 0)").run();
    instB.db.prepare("INSERT OR IGNORE INTO categories (name, type, color) VALUES ('Food', 'Expense', '#f59e0b')").run();

    // Create a transaction on A BEFORE scanning/syncing
    const createRes = await fetch(`http://127.0.0.1:${portA}/api/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: '2026-11-30T10:00:00.000Z',
        type: 'Expense',
        category: 'Food',
        amount: 250,
        wallet: 'UPI',
        memo: 'Auto-synced coffee'
      })
    });
    assert.equal(createRes.status, 201);

    // 1. discovery.getNearbyPeers() excludes paired B and returns ONLY unpaired C
    const nearbyUnpaired = discA.getNearbyPeers();
    assert.equal(nearbyUnpaired.some((p) => p.device_id === devB.device_id), false, 'Already-paired peer B must NOT appear in Find Nearby');
    assert.equal(nearbyUnpaired.some((p) => p.device_id === 'unpaired-device-c'), true, 'Unpaired peer C must appear in Find Nearby');

    // 2. scanLanPeers excludes paired B from results AND invokes onPairedPeerSeen for B
    const seenPairedIds = [];
    const scanned = await scanLanPeers({
      db: instA.db,
      servicePort: portA,
      discovery: discA,
      skipSubnetScan: true,
      onPairedPeerSeen: (peer) => seenPairedIds.push(peer.device_id)
    });
    assert.equal(scanned.some((p) => p.device_id === devB.device_id), false, 'scanLanPeers must filter out paired peer B');
    assert.equal(scanned.some((p) => p.device_id === 'unpaired-device-c'), true);
    assert.equal(seenPairedIds.includes(devB.device_id), true, 'scanLanPeers must trigger onPairedPeerSeen callback for paired peer B');

    // 3. Auto-sync triggered for paired B pushes A's transaction onto B cleanly
    const { syncWithPeer } = require('../../src/services/syncEngineService');
    const syncOutcome = await syncWithPeer(instA.db, devB.device_id);
    assert.equal(syncOutcome.pushed, 1);

    const bTxns = await (await fetch(`http://127.0.0.1:${portB}/api/transactions`)).json();
    assert.equal(bTxns.transactions.length, 1);
    assert.equal(bTxns.transactions[0].memo, 'Auto-synced coffee');
    assert.equal(bTxns.transactions[0].amount, 250);
  } finally {
    discA.stop();
    await new Promise((r) => srvA.close(r));
    await new Promise((r) => srvB.close(r));
    instA.close();
    instB.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
