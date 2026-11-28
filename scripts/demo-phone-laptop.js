'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../src/app');
const { createDiscoveryService } = require('../src/services/discoveryService');
const { syncWithPeer } = require('../src/services/syncEngineService');

const laptopDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-demo-laptop-'));
const phoneDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-demo-phone-'));

const laptop = createApp({ dbPath: path.join(laptopDir, 'laptop.db'), seed: true });
const phone = createApp({ dbPath: path.join(phoneDir, 'phone.db'), csvPath: null, seed: true });

laptop.db.prepare("UPDATE local_device_identity SET device_name = 'Hitesh-Laptop', platform = 'Windows' WHERE id = 1").run();
phone.db.prepare("UPDATE local_device_identity SET device_name = 'Dummy-Phone', platform = 'Android' WHERE id = 1").run();

const s1 = laptop.app.listen(18473, '0.0.0.0', () => {
  console.log('💻 Laptop node running at:      http://0.0.0.0:18473');
});
const s2 = phone.app.listen(3001, '0.0.0.0', () => {
  console.log('📱 Dummy Phone node running at: http://localhost:3001');
  console.log('Open both URLs in your browser to test QR Pairing & Live P2P Sync!');
});

const d1 = createDiscoveryService({
  db: laptop.db,
  servicePort: 18473,
  onPeerDiscovered: (peer) => syncWithPeer(laptop.db, peer.device_id).catch(() => {})
});
const d2 = createDiscoveryService({
  db: phone.db,
  servicePort: 3001,
  onPeerDiscovered: (peer) => syncWithPeer(phone.db, peer.device_id).catch(() => {})
});
d1.start();
d2.start();

process.on('SIGINT', () => {
  d1.stop();
  d2.stop();
  s1.close();
  s2.close();
  laptop.close();
  phone.close();
  process.exit(0);
});
