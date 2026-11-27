'use strict';

require('dotenv').config();
const os = require('os');
const path = require('path');
const { createApp } = require('./src/app');
const { createDiscoveryService } = require('./src/services/discoveryService');
const { syncWithPeer } = require('./src/services/syncEngineService');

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
    console.log(`🌐 Public Tunnel: Run 'cloudflared tunnel --url http://localhost:${activePort}'`);
    console.log('============================================================\n');

    if (process.env.ENABLE_DISCOVERY !== 'false') {
      const discovery = createDiscoveryService({
        db,
        servicePort: activePort,
        onPeerDiscovered: (peer) => {
          syncWithPeer(db, peer.device_id).catch(() => {});
        }
      });
      discovery.start();
      server.once('close', () => discovery.stop());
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
