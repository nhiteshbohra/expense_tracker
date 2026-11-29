'use strict';

require('dotenv').config();
const os = require('os');
const path = require('path');
const { createApp } = require('./src/app');
const { createDiscoveryService } = require('./src/services/discoveryService');
const { syncWithPeer } = require('./src/services/syncEngineService');
const { runDailyAutoBackup } = require('./src/services/backupService');
const { createRecurringService } = require('./src/services/recurringService');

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
  port = process.env.PORT || 18473,
  host = process.env.HOST || '0.0.0.0',
  dbPath = process.env.DB_PATH || path.join(__dirname, 'expenses.db'),
  csvPath = process.env.CSV_PATH,
  seed = true
} = {}) {
  const { app, db, close } = createApp({ dbPath, csvPath, seed });

  const server = app.listen(port, host, () => {
    const address = server.address();
    const activePort = address && typeof address === 'object' ? address.port : port;
    app.locals.servicePort = activePort;
    const localIp = getLocalIp();
    console.log('\n============================================================');
    console.log('⚡ RupeeTrack Desktop & Sync Engine running:');
    console.log(`🌐 LAN Sync Endpoint: http://${localIp}:${activePort}`);
    console.log('============================================================\n');

    const { sseService } = app.locals;
    const inFlightSyncs = new Set();
    let autoSyncTimer = null;

    const syncOnePeer = (peerDeviceId, peerName = 'Peer') => {
      if (!peerDeviceId || inFlightSyncs.has(peerDeviceId)) return;
      inFlightSyncs.add(peerDeviceId);
      syncWithPeer(db, peerDeviceId)
        .then((result) => {
          if (sseService && result && (result.pulled > 0 || result.pushed > 0 || result.conflicts_created > 0)) {
            sseService.broadcast('sync_completed', { ...result, peer_name: peerName });
          }
        })
        .catch(() => {})
        .finally(() => inFlightSyncs.delete(peerDeviceId));
    };

    const triggerPairedAutoSync = (delayMs = 250) => {
      if (autoSyncTimer) clearTimeout(autoSyncTimer);
      autoSyncTimer = setTimeout(() => {
        autoSyncTimer = null;
        try {
          const pairedPeers = db.prepare(
            "SELECT device_id, device_name, host, port FROM devices WHERE status = 'Paired' AND host IS NOT NULL AND host != '' AND port > 0"
          ).all();
          for (const p of pairedPeers) {
            syncOnePeer(p.device_id, p.device_name);
          }
        } catch (_) {}
      }, delayMs);
      if (autoSyncTimer.unref) autoSyncTimer.unref();
    };
    app.locals.triggerPairedAutoSync = triggerPairedAutoSync;
    server.once('close', () => {
      if (autoSyncTimer) clearTimeout(autoSyncTimer);
    });

    if (process.env.ENABLE_DISCOVERY !== 'false') {
      const discovery = createDiscoveryService({
        db,
        servicePort: activePort,
        onPeerDiscovered: (peer) => {
          syncOnePeer(peer && peer.device_id, (peer && peer.device_name) || 'Peer');
        }
      });
      app.locals.discovery = discovery;
      discovery.start();
      server.once('close', () => discovery.stop());
      triggerPairedAutoSync(1500);
    }

    if (process.env.ENABLE_AUTO_BACKUP !== 'false') {
      const backupPass = process.env.AUTO_BACKUP_PASSPHRASE || 'local-auto-backup-key';
      const backupDir = path.join(path.dirname(dbPath), 'backups');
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

    // Auto-post due recurring bills on startup and every hour
    const recurringSvc = createRecurringService(db);
    try {
      recurringSvc.processDueAutoPost();
    } catch (_) {}
    const recurringTimer = setInterval(() => {
      try {
        recurringSvc.processDueAutoPost();
      } catch (_) {}
    }, 60 * 60 * 1000);
    if (recurringTimer.unref) recurringTimer.unref();
    server.once('close', () => clearInterval(recurringTimer));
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
