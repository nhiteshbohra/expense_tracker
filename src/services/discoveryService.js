'use strict';

const dgram = require('dgram');
const http = require('http');
const os = require('os');

const SERVICE_TYPE = '_expensetracker._tcp.local';
const MULTICAST_ADDR = '224.0.0.251';
const BROADCAST_ADDR = '255.255.255.255';
const DEFAULT_DISCOVERY_PORT = 41234;
const NEARBY_TTL_MS = 90 * 1000;

function isVirtualInterface(name, address) {
  const lower = String(name || '').toLowerCase();
  if (
    lower.startsWith('docker') ||
    lower.startsWith('br-') ||
    lower.startsWith('veth') ||
    lower.startsWith('virbr') ||
    lower.startsWith('vmnet') ||
    lower.startsWith('vboxnet') ||
    lower.startsWith('tailscale') ||
    lower.startsWith('wg') ||
    lower.startsWith('tun') ||
    lower.startsWith('zt')
  ) {
    return true;
  }
  return String(address || '').startsWith('169.254.');
}

function ipToInt(ip) {
  const parts = String(ip).split('.').map((n) => parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return null;
  return (((parts[0] << 24) >>> 0) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function intToIp(num) {
  return [(num >>> 24) & 255, (num >>> 16) & 255, (num >>> 8) & 255, num & 255].join('.');
}

function computeBroadcastAddress(address, netmask) {
  const ipInt = ipToInt(address);
  const maskInt = ipToInt(netmask || '255.255.255.0');
  if (ipInt === null || maskInt === null) return null;
  const bcast = (ipInt | (~maskInt >>> 0)) >>> 0;
  return intToIp(bcast);
}

function getLocalLanInterfaces() {
  const nets = os.networkInterfaces();
  const physical = [];
  const fallback = [];
  for (const [name, addrs] of Object.entries(nets)) {
    for (const net of addrs || []) {
      if (net.family !== 'IPv4' || net.internal) continue;
      const entry = {
        interface: name,
        address: net.address,
        netmask: net.netmask || '255.255.255.0',
        broadcast: computeBroadcastAddress(net.address, net.netmask)
      };
      if (isVirtualInterface(name, net.address)) {
        fallback.push(entry);
      } else {
        physical.push(entry);
      }
    }
  }
  return physical.length > 0 ? physical : fallback;
}

/**
 * Local-network UDP multicast + broadcast peer discovery service.
 * Advertises ONLY device identity & public fingerprint — never financial data.
 * Tracks ALL nearby devices (paired & unpaired) in memory for instant Find Nearby,
 * while ONLY auto-syncing already-Paired devices.
 */
function createDiscoveryService({ db, servicePort, discoveryPort = DEFAULT_DISCOVERY_PORT, onPeerDiscovered }) {
  let socket = null;
  let interval = null;
  const nearbyPeers = new Map();

  function buildPayload(type = 'announce') {
    const identity = db.prepare('SELECT device_id, device_name, platform, fingerprint FROM local_device_identity WHERE id = 1').get();
    if (!identity) return null;
    return JSON.stringify({
      service: SERVICE_TYPE,
      protocol_version: 1,
      type,
      device_id: identity.device_id,
      device_name: identity.device_name,
      platform: identity.platform,
      port: servicePort,
      can_accept_http: true,
      fingerprint: identity.fingerprint
    });
  }

  function buildAnnouncement() {
    return buildPayload('announce');
  }

  function sendToTargets(payload) {
    if (!socket || !payload) return;
    const buf = Buffer.from(payload, 'utf8');
    const targets = new Set([MULTICAST_ADDR, BROADCAST_ADDR]);
    for (const iface of getLocalLanInterfaces()) {
      if (iface.broadcast) targets.add(iface.broadcast);
    }
    for (const addr of targets) {
      try {
        socket.send(buf, 0, buf.length, discoveryPort, addr);
      } catch (_) {}
    }
  }

  function pruneStaleNearby() {
    const cutoff = Date.now() - NEARBY_TTL_MS;
    for (const [id, entry] of nearbyPeers.entries()) {
      if (entry._seen_ms < cutoff) nearbyPeers.delete(id);
    }
  }

  function getNearbyPeers({ includePaired = false } = {}) {
    pruneStaleNearby();
    const pairedIds = new Set(
      db.prepare("SELECT device_id FROM devices WHERE status = 'Paired'").all().map((r) => r.device_id)
    );
    const out = [];
    for (const entry of nearbyPeers.values()) {
      const isPaired = pairedIds.has(entry.device_id);
      if (isPaired && !includePaired) continue;
      const { _seen_ms, ...peer } = entry;
      out.push({ ...peer, paired: isPaired });
    }
    return out;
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

          const identity = db.prepare('SELECT device_id, fingerprint FROM local_device_identity WHERE id = 1').get();
          if (identity && (data.device_id === identity.device_id || (data.fingerprint && data.fingerprint === identity.fingerprint))) return;
          const selfIps = new Set(getLocalLanInterfaces().map((i) => i.address));
          const peerPort = Number(data.port) || 0;
          if (rinfo && (selfIps.has(rinfo.address) || rinfo.address === '127.0.0.1') && peerPort === Number(servicePort)) return;

          const nowIso = new Date().toISOString();
          const canAcceptHttp = data.can_accept_http !== undefined ? Boolean(data.can_accept_http) : peerPort > 0;

          // Record ALL discovered peers (paired or unpaired) in memory for Find Nearby
          nearbyPeers.set(data.device_id, {
            device_id: data.device_id,
            device_name: data.device_name || 'RupeeTrack Device',
            platform: data.platform || 'Desktop',
            fingerprint: data.fingerprint || '',
            host: rinfo.address,
            port: peerPort,
            can_accept_http: canAcceptHttp,
            last_seen_at: nowIso,
            _seen_ms: Date.now()
          });

          // If the sender is actively discovering peers, reply immediately via unicast
          if (data.type === 'discover') {
            const reply = buildPayload('announce');
            if (reply && socket) {
              const buf = Buffer.from(reply, 'utf8');
              try {
                socket.send(buf, 0, buf.length, rinfo.port || discoveryPort, rinfo.address);
              } catch (_) {}
              if (rinfo.port && rinfo.port !== discoveryPort) {
                try {
                  socket.send(buf, 0, buf.length, discoveryPort, rinfo.address);
                } catch (_) {}
              }
            }
          }

          // Only auto-update & auto-sync previously paired devices
          const paired = db.prepare("SELECT * FROM devices WHERE device_id = ? AND status = 'Paired'").get(data.device_id);
          if (!paired) return;

          if (peerPort > 0) {
            db.prepare('UPDATE devices SET host = ?, port = ?, last_seen_at = ? WHERE device_id = ?')
              .run(rinfo.address, peerPort, nowIso, data.device_id);
          } else {
            db.prepare('UPDATE devices SET last_seen_at = ? WHERE device_id = ?')
              .run(nowIso, data.device_id);
          }

          if (onPeerDiscovered && peerPort > 0) {
            onPeerDiscovered({ ...paired, host: rinfo.address, port: peerPort });
          }
        } catch (_) {}
      });

      socket.bind(discoveryPort, () => {
        try {
          socket.setBroadcast(true);
        } catch (_) {}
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
    sendToTargets(buildPayload('announce'));
  }

  function sendDiscoverProbe() {
    sendToTargets(buildPayload('discover'));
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

  return { start, stop, broadcastOnce, sendDiscoverProbe, buildAnnouncement, getNearbyPeers };
}

function probeHttpPeer(host, port, timeoutMs = 400) {
  return new Promise((resolve) => {
    const req = http.get(
      { host, port, path: '/api/devices/self', timeout: timeoutMs },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve(null);
          return;
        }
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          raw += chunk;
          if (raw.length > 16384) {
            req.destroy();
            resolve(null);
          }
        });
        res.on('end', () => {
          try {
            const dev = JSON.parse(raw);
            if (dev && dev.device_id) {
              resolve({
                device_id: dev.device_id,
                device_name: dev.device_name || 'RupeeTrack Device',
                platform: dev.platform || 'Desktop',
                fingerprint: dev.fingerprint || '',
                host,
                port,
                can_accept_http: true,
                last_seen_at: new Date().toISOString()
              });
              return;
            }
          } catch (_) {}
          resolve(null);
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.on('error', () => resolve(null));
  });
}

/**
 * Active LAN scan combining UDP multicast/broadcast probe + fast parallel /24 HTTP scan.
 */
async function scanLanPeers({ db, servicePort = 18473, discovery = null, timeoutMs = 400, skipSubnetScan = false, onPairedPeerSeen = null } = {}) {
  const selfIdentity = db.prepare('SELECT device_id, fingerprint FROM local_device_identity WHERE id = 1').get();
  const selfId = selfIdentity ? selfIdentity.device_id : null;
  const selfFp = selfIdentity ? selfIdentity.fingerprint : null;
  const pairedIds = new Set(
    db.prepare("SELECT device_id FROM devices WHERE status = 'Paired'").all().map((r) => r.device_id)
  );

  const ifaces = getLocalLanInterfaces();
  const selfIps = new Set(ifaces.map((i) => i.address));
  const peerMap = new Map();
  const seenPaired = new Set();
  const isSelfPeer = (p) => {
    if (!p || !p.device_id) return true;
    if (p.device_id === selfId || (selfFp && p.fingerprint === selfFp)) return true;
    const peerPort = Number(p.port) || 0;
    const samePort = peerPort === Number(servicePort);
    if (p.host && (selfIps.has(p.host) || p.host === '127.0.0.1') && (!peerPort || samePort)) return true;
    if (Array.isArray(p.lan_ips) && p.lan_ips.some((ip) => selfIps.has(ip)) && (!peerPort || samePort)) return true;
    return false;
  };
  const handleCandidate = (p) => {
    if (isSelfPeer(p)) return;
    if (pairedIds.has(p.device_id)) {
      const pPort = Number(p.port) || 0;
      const nowIso = new Date().toISOString();
      try {
        if (p.host && pPort > 0) {
          db.prepare("UPDATE devices SET host = ?, port = ?, last_seen_at = ? WHERE device_id = ? AND status = 'Paired'")
            .run(p.host, pPort, nowIso, p.device_id);
        } else {
          db.prepare("UPDATE devices SET last_seen_at = ? WHERE device_id = ? AND status = 'Paired'")
            .run(nowIso, p.device_id);
        }
      } catch (_) {}
      if (!seenPaired.has(p.device_id)) {
        seenPaired.add(p.device_id);
        if (typeof onPairedPeerSeen === 'function') {
          try { onPairedPeerSeen(p); } catch (_) {}
        }
      }
      return;
    }
    if (!peerMap.has(p.device_id)) {
      peerMap.set(p.device_id, { ...p, paired: false });
    }
  };

  // 1. Trigger active UDP discover probe (instant response from Desktops + Android phones)
  const udpWait = (async () => {
    if (discovery && typeof discovery.sendDiscoverProbe === 'function') {
      discovery.sendDiscoverProbe();
      await new Promise((r) => setTimeout(r, 450));
      for (const p of discovery.getNearbyPeers({ includePaired: true })) {
        handleCandidate(p);
      }
    }
  })();

  // 2. Active parallel /24 HTTP scan across unique physical LAN subnets
  const httpScan = (async () => {
    if (skipSubnetScan) return;
    const subnets = new Set();
    for (const iface of ifaces) {
      const parts = iface.address.split('.');
      if (parts.length === 4) subnets.add(`${parts[0]}.${parts[1]}.${parts[2]}`);
    }
    const hosts = [];
    for (const prefix of subnets) {
      for (let i = 1; i <= 254; i += 1) {
        const ip = `${prefix}.${i}`;
        if (!selfIps.has(ip)) hosts.push(ip);
      }
    }
    const concurrency = 64;
    let cursor = 0;
    const worker = async () => {
      while (cursor < hosts.length) {
        const ip = hosts[cursor++];
        const peer = await probeHttpPeer(ip, servicePort, timeoutMs);
        if (peer) handleCandidate(peer);
      }
    };
    const workers = [];
    for (let w = 0; w < Math.min(concurrency, hosts.length); w += 1) {
      workers.push(worker());
    }
    await Promise.all(workers);
  })();

  await Promise.all([udpWait, httpScan]);

  // Also include any UDP peers that replied while HTTP scan was running
  if (discovery && typeof discovery.getNearbyPeers === 'function') {
    for (const p of discovery.getNearbyPeers({ includePaired: true })) {
      handleCandidate(p);
    }
  }

  return Array.from(peerMap.values());
}

function sendUdpUnicastBurst(targetHost, payloadObj, targetPort = DEFAULT_DISCOVERY_PORT, { bursts = 3, intervalMs = 120 } = {}) {
  if (!targetHost || !payloadObj) return;
  const buf = Buffer.from(JSON.stringify({ service: SERVICE_TYPE, protocol_version: 1, ...payloadObj }), 'utf8');
  let sock;
  try {
    sock = dgram.createSocket('udp4');
  } catch (_) {
    return;
  }
  let sent = 0;
  const sendOne = () => {
    if (!sock) return;
    try {
      sock.send(buf, 0, buf.length, targetPort, targetHost, () => {
        sent += 1;
        if (sent >= bursts) {
          try { sock.close(); } catch (_) {}
          sock = null;
        }
      });
    } catch (_) {
      try { sock.close(); } catch (_) {}
      sock = null;
    }
  };
  sendOne();
  for (let i = 1; i < bursts; i += 1) {
    const t = setTimeout(sendOne, i * intervalMs);
    if (t.unref) t.unref();
  }
}

module.exports = {
  createDiscoveryService,
  getLocalLanInterfaces,
  computeBroadcastAddress,
  scanLanPeers,
  probeHttpPeer,
  sendUdpUnicastBurst,
  SERVICE_TYPE,
  MULTICAST_ADDR,
  DEFAULT_DISCOVERY_PORT
};
