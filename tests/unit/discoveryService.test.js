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
