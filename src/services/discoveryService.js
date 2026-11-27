'use strict';

const dgram = require('dgram');

const SERVICE_TYPE = '_expensetracker._tcp.local';
const MULTICAST_ADDR = '224.0.0.251';
const DEFAULT_DISCOVERY_PORT = 41234;

/**
 * Local-network UDP/mDNS-style peer discovery service.
 * Advertises ONLY device identity & public fingerprint — never financial data.
 */
function createDiscoveryService({ db, servicePort, discoveryPort = DEFAULT_DISCOVERY_PORT, onPeerDiscovered }) {
  let socket = null;
  let interval = null;

  function buildAnnouncement() {
    const identity = db.prepare('SELECT device_id, device_name, platform, fingerprint FROM local_device_identity WHERE id = 1').get();
    if (!identity) return null;
    return JSON.stringify({
      service: SERVICE_TYPE,
      protocol_version: 1,
      device_id: identity.device_id,
      device_name: identity.device_name,
      platform: identity.platform,
      port: servicePort,
      fingerprint: identity.fingerprint
    });
  }

  function start() {
    if (socket) return;
    try {
      socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

      socket.on('error', () => {
        // Gracefully tolerate restricted/isolated network interfaces
      });

      socket.on('message', (msg, rinfo) => {
        try {
          const data = JSON.parse(msg.toString('utf8'));
          if (data.service !== SERVICE_TYPE || !data.device_id) return;

          const identity = db.prepare('SELECT device_id FROM local_device_identity WHERE id = 1').get();
          if (identity && data.device_id === identity.device_id) return;

          // Only trust previously paired devices
          const paired = db.prepare("SELECT * FROM devices WHERE device_id = ? AND status = 'Paired'").get(data.device_id);
          if (!paired) return;

          const now = new Date().toISOString();
          db.prepare('UPDATE devices SET host = ?, port = ?, last_seen_at = ? WHERE device_id = ?')
            .run(rinfo.address, data.port, now, data.device_id);

          if (onPeerDiscovered) {
            onPeerDiscovered({ ...paired, host: rinfo.address, port: data.port });
          }
        } catch (_) {}
      });

      socket.bind(discoveryPort, () => {
        try {
          socket.addMembership(MULTICAST_ADDR);
          socket.setMulticastTTL(1);
        } catch (_) {}
        broadcastOnce();
      });

      interval = setInterval(broadcastOnce, 15000);
      if (interval.unref) interval.unref();
    } catch (_) {}
  }

  function broadcastOnce() {
    if (!socket) return;
    const payload = buildAnnouncement();
    if (!payload) return;
    try {
      const buf = Buffer.from(payload, 'utf8');
      socket.send(buf, 0, buf.length, discoveryPort, MULTICAST_ADDR);
    } catch (_) {}
  }

  function stop() {
    if (interval) {
      clearInterval(interval);
      interval = null;
    }
    if (socket) {
      try {
        socket.close();
      } catch (_) {}
      socket = null;
    }
  }

  return { start, stop, broadcastOnce, buildAnnouncement };
}

module.exports = { createDiscoveryService, SERVICE_TYPE };
