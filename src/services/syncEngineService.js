'use strict';

const { generateRandomToken, signSyncRequest, verifySyncSignature } = require('./cryptoService');
const { getSyncVector, getMissingOperations, applyIncomingOperations } = require('./operationLogService');
const { AppError } = require('../utils/errors');

const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

/**
 * Middleware verifying mutual HMAC authentication and replay protection on /api/sync/* routes.
 */
function authenticatePeerRequest(db, req) {
  const deviceId = req.get('x-device-id');
  const timestamp = Number(req.get('x-timestamp'));
  const nonce = req.get('x-nonce');
  const signature = req.get('x-signature');

  if (!deviceId || !timestamp || !nonce || !signature) {
    throw new AppError('Missing sync authentication headers', 401, 'UNAUTHORIZED_SYNC');
  }

  if (Math.abs(Date.now() - timestamp) > MAX_CLOCK_SKEW_MS) {
    throw new AppError('Sync request timestamp outside allowed skew window', 401, 'STALE_TIMESTAMP');
  }

  const device = db.prepare('SELECT * FROM devices WHERE device_id = ?').get(deviceId);
  if (!device) {
    throw new AppError('Unknown or unpaired device', 403, 'UNPAIRED_DEVICE');
  }
  if (device.status === 'Revoked') {
    throw new AppError('Device access has been revoked', 403, 'REVOKED_DEVICE');
  }
  if (device.status === 'Paused') {
    throw new AppError('Synchronization is paused for this device', 403, 'SYNC_PAUSED');
  }

  // Replay protection
  const existingNonce = db.prepare('SELECT nonce FROM sync_nonces WHERE nonce = ?').get(nonce);
  if (existingNonce) {
    throw new AppError('Replay detected: nonce already used', 401, 'REPLAY_DETECTED');
  }

  const valid = verifySyncSignature(device.shared_secret, {
    method: req.method,
    path: req.originalUrl,
    timestamp,
    nonce,
    body: req.body && Object.keys(req.body).length > 0 ? req.body : '',
    signature
  });

  if (!valid) {
    throw new AppError('Invalid sync request signature', 401, 'INVALID_SIGNATURE');
  }

  const nowMs = Date.now();
  db.prepare('DELETE FROM sync_nonces WHERE expires_at < ?').run(nowMs);
  db.prepare('INSERT INTO sync_nonces (nonce, device_id, expires_at) VALUES (?, ?, ?)').run(
    nonce,
    deviceId,
    nowMs + MAX_CLOCK_SKEW_MS
  );
  db.prepare('UPDATE devices SET last_seen_at = ? WHERE device_id = ?').run(new Date().toISOString(), deviceId);

  return device;
}

/**
 * Execute an authenticated HTTP request to a paired peer.
 */
async function sendPeerRequest(db, peerDevice, urlPath, body) {
  const identity = db.prepare('SELECT device_id FROM local_device_identity WHERE id = 1').get();
  const timestamp = String(Date.now());
  const nonce = generateRandomToken(16);
  const bodyStr = body ? JSON.stringify(body) : '';
  const signature = signSyncRequest(peerDevice.shared_secret, {
    method: 'POST',
    path: urlPath,
    timestamp,
    nonce,
    body: bodyStr
  });

  const targetUrl = `http://${peerDevice.host}:${peerDevice.port}${urlPath}`;
  const res = await fetch(targetUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Device-Id': identity.device_id,
      'X-Timestamp': timestamp,
      'X-Nonce': nonce,
      'X-Signature': signature
    },
    body: bodyStr
  });

  const json = await res.json();
  if (!res.ok) {
    throw new AppError(json.error || `Peer sync failed (${res.status})`, res.status, json.code || 'PEER_SYNC_ERROR');
  }
  return json;
}

/**
 * Perform full bidirectional & transitive synchronization with a paired peer.
 */
async function syncWithPeer(db, peerDeviceId) {
  const peer = db.prepare('SELECT * FROM devices WHERE device_id = ?').get(peerDeviceId);
  if (!peer) throw new AppError('Paired device not found', 404, 'NOT_FOUND');
  if (peer.status !== 'Paired') throw new AppError(`Cannot sync: device is ${peer.status}`, 403, 'DEVICE_NOT_ACTIVE');
  if (!peer.host || !peer.port) throw new AppError('Peer address unknown — waiting for discovery', 400, 'PEER_UNREACHABLE');

  const localVector = getSyncVector(db);

  // 1. Handshake
  const handshake = await sendPeerRequest(db, peer, '/api/sync/handshake', {
    protocol_version: 1,
    vector: localVector
  });

  // 2. Pull missing operations from peer (including transitive ops!)
  let totalPulled = 0;
  let totalConflicts = 0;
  let pullMore = true;
  let pullCursor = { ...localVector };

  while (pullMore) {
    const pullRes = await sendPeerRequest(db, peer, '/api/sync/pull', {
      vector: pullCursor,
      limit: 100
    });
    const ops = pullRes.operations || [];
    if (ops.length === 0) break;

    const outcome = applyIncomingOperations(db, peer.device_id, ops);
    totalPulled += outcome.applied;
    totalConflicts += outcome.conflictsCreated;

    for (const op of ops) {
      pullCursor[op.origin_device_id] = Math.max(pullCursor[op.origin_device_id] || 0, op.origin_sequence);
    }
    pullMore = ops.length === 100;
  }

  // 3. Push missing operations to peer (including transitive ops!)
  const peerVector = handshake.vector || {};
  const toPush = getMissingOperations(db, peerVector, 500);
  let totalPushed = 0;
  if (toPush.length > 0) {
    const pushRes = await sendPeerRequest(db, peer, '/api/sync/push', {
      operations: toPush
    });
    totalPushed = pushRes.applied || 0;
    totalConflicts += pushRes.conflictsCreated || 0;
  }

  // 4. Acknowledge & update last_sync_at
  const now = new Date().toISOString();
  db.prepare('UPDATE devices SET last_sync_at = ?, last_seen_at = ? WHERE device_id = ?').run(now, now, peer.device_id);

  return {
    peer_device_id: peer.device_id,
    pulled: totalPulled,
    pushed: totalPushed,
    conflicts_created: totalConflicts,
    synced_at: now
  };
}

module.exports = {
  authenticatePeerRequest,
  syncWithPeer
};
