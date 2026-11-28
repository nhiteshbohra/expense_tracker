'use strict';

require('dotenv').config();
const os = require('os');
const path = require('path');
const { createApp } = require('./src/app');
const { createDiscoveryService } = require('./src/services/discoveryService');
const { syncWithPeer } = require('./src/services/syncEngineService');
const { runDailyAutoBackup } = require('./src/services/backupService');

function getLocalIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return 'localhost';
}

function startServer({
  port = process.env.PORT || 3000,
  host = process.env.HOST || '0.0.0.0',
  dbPath = process.env.DB_PATH || path.join(__dirname, 'expenses.db'),
  csvPath = process.env.CSV_PATH,
  seed = true
} = {}) {
  const { app, db, close } = createApp({ dbPath, csvPath, seed });

  const server = app.listen(port, host, () => {
    const address = server.address();
    const activePort = address && typeof address === 'object' ? address.port : port;
    const localIp = getLocalIp();
    console.log('\n============================================================');
    console.log('⚡ Money Manager PWA & API Server running:');
    console.log(`💻 PC Access:     http://localhost:${activePort}`);
    console.log(`📱 Phone (Wi-Fi): http://${localIp}:${activePort}`);
    console.log('============================================================\n');

    if (process.env.ENABLE_DISCOVERY !== 'false') {
      const inFlightSyncs = new Set();
      const discovery = createDiscoveryService({
        db,
        servicePort: activePort,
        onPeerDiscovered: (peer) => {
          if (!peer || !peer.device_id || inFlightSyncs.has(peer.device_id)) return;
          inFlightSyncs.add(peer.device_id);
          syncWithPeer(db, peer.device_id)
            .catch(() => {})
            .finally(() => inFlightSyncs.delete(peer.device_id));
        }
      });
      discovery.start();
      server.once('close', () => discovery.stop());
    }

    if (process.env.ENABLE_AUTO_BACKUP !== 'false') {
      const backupPass = process.env.AUTO_BACKUP_PASSPHRASE || 'local-auto-backup-key';
      const backupDir = path.join(__dirname, 'backups');
      try {
        runDailyAutoBackup(db, { backupDir, passphrase: backupPass, retentionCount: 7 });
      } catch (_) {}
      const backupTimer = setInterval(() => {
        try {
          runDailyAutoBackup(db, { backupDir, passphrase: backupPass, retentionCount: 7 });
        } catch (_) {}
      }, 24 * 60 * 60 * 1000);
      if (backupTimer.unref) backupTimer.unref();
      server.once('close', () => clearInterval(backupTimer));
    }
  });

  let shuttingDown = false;
  function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    server.close(() => {
      close();
      process.exit(0);
    });
    setTimeout(() => {
      close();
      process.exit(0);
    }, 3000).unref();
  }

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  return { app, db, server, close, shutdown };
}

if (require.main === module) {
  startServer();
}

module.exports = { startServer, getLocalIp };
