'use strict';

const {
  generateUuid,
  generateRandomToken,
  sha256Hex,
  generateEphemeralEcdh,
  deriveSharedSecretHex
} = require('./cryptoService');
const { AppError } = require('../utils/errors');

const PAIRING_TTL_MS = 5 * 60 * 1000; // 5 minutes
const INTERACTIVE_PAIR_TTL_MS = 2 * 60 * 1000; // 2 minutes for live pair request popups

function formatVerificationCode(sessionId) {
  const hex = sha256Hex(String(sessionId || '')).slice(0, 8);
  const num = parseInt(hex, 16) % 1000000;
  const padded = String(num).padStart(6, '0');
  return `${padded.slice(0, 3)} ${padded.slice(3)}`;
}

function getLocalIdentity(db) {
  return db.prepare('SELECT * FROM local_device_identity WHERE id = 1').get();
}

function renameLocalDevice(db, name) {
  const clean = String(name || '').trim();
  if (!clean) throw new AppError('Device name is required', 400, 'VALIDATION_ERROR');
  db.prepare('UPDATE local_device_identity SET device_name = ? WHERE id = 1').run(clean);
  return getLocalIdentity(db);
}

/**
 * Create a temporary, expiring QR pairing invitation (never includes private keys).
 */
function createPairingInvitation(db, { host, port } = {}) {
  const identity = getLocalIdentity(db);
  const sessionId = generateUuid();
  const token = generateRandomToken(24);
  const tokenHash = sha256Hex(token);
  const ecdh = generateEphemeralEcdh();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + PAIRING_TTL_MS).toISOString();

  db.prepare(`
    INSERT INTO pairing_sessions (
      session_id, token_hash, ephemeral_public_key, ephemeral_private_key,
      status, expires_at, created_at
    ) VALUES (?, ?, ?, ?, 'Pending', ?, ?)
  `).run(sessionId, tokenHash, ecdh.publicKey, ecdh.privateKey, expiresAt, now.toISOString());

  const qrPayload = {
    protocol: 'expensetracker-pair-v1',
    session_id: sessionId,
    pairing_token: token,
    device_id: identity.device_id,
    device_name: identity.device_name,
    platform: identity.platform,
    public_key: identity.public_key,
    fingerprint: identity.fingerprint,
    ephemeral_public_key: ecdh.publicKey,
    host: host || '127.0.0.1',
    port: port || 18473,
    expires_at: expiresAt
  };

  return { session_id: sessionId, expires_at: expiresAt, qr_payload: qrPayload };
}

/**
 * Remote device scans/submits QR invitation to join the pairing session.
 */
function joinPairingSession(db, { session_id, pairing_token, device_id, device_name, platform, public_key, fingerprint, ephemeral_public_key, host, port }) {
  if (!session_id || !pairing_token || !device_id || !public_key || !ephemeral_public_key) {
    throw new AppError('Incomplete pairing request', 400, 'INVALID_PAIRING_PAYLOAD');
  }

  const session = db.prepare('SELECT * FROM pairing_sessions WHERE session_id = ?').get(session_id);
  if (!session) {
    throw new AppError('Pairing session not found', 404, 'PAIRING_NOT_FOUND');
  }
  if (session.status !== 'Pending') {
    throw new AppError(`Pairing session already ${session.status.toLowerCase()}`, 409, 'PAIRING_ALREADY_USED');
  }
  if (new Date(session.expires_at).getTime() < Date.now()) {
    db.prepare("UPDATE pairing_sessions SET status = 'Expired' WHERE session_id = ?").run(session_id);
    throw new AppError('Pairing invitation has expired', 410, 'PAIRING_EXPIRED');
  }
  if (sha256Hex(pairing_token) !== session.token_hash) {
    throw new AppError('Invalid pairing token', 401, 'INVALID_PAIRING_TOKEN');
  }
  if (session.remote_device_id && session.remote_device_id !== device_id) {
    throw new AppError('Pairing session already claimed by another device', 409, 'PAIRING_CLAIMED');
  }

  const identity = getLocalIdentity(db);
  if (device_id === identity.device_id) {
    throw new AppError('Cannot pair a device with itself', 400, 'SELF_PAIRING');
  }

  db.prepare(`
    UPDATE pairing_sessions
    SET remote_device_id = ?, remote_device_name = ?, remote_platform = ?,
        remote_public_key = ?, remote_fingerprint = ?, remote_ephemeral_key = ?,
        remote_host = ?, remote_port = ?, remote_approved = 1
    WHERE session_id = ?
  `).run(
    device_id,
    device_name || 'Unknown Device',
    platform || 'Unknown',
    public_key,
    fingerprint || sha256Hex(Buffer.from(public_key, 'hex')).slice(0, 16).toUpperCase(),
    ephemeral_public_key,
    host || null,
    port || null,
    session_id
  );

  const joined = db.prepare('SELECT session_id, remote_device_id, remote_device_name, remote_platform, remote_fingerprint, local_approved, remote_approved, status, expires_at FROM pairing_sessions WHERE session_id = ?').get(session_id);

  // If local side already initiated & approved this session (e.g. Desktop -> Android UDP pair request),
  // complete ECDH key derivation and trust commitment immediately in one round-trip.
  if (joined && joined.local_approved === 1 && joined.remote_approved === 1) {
    const completed = approvePairing(db, session_id);
    return { ...joined, status: completed.status, completed: true, device: completed.device };
  }

  return joined;
}

/**
 * Approve pairing on local side; once both sides approve, derive shared secret and commit trusted device.
 */
function approvePairing(db, sessionId) {
  const session = db.prepare('SELECT * FROM pairing_sessions WHERE session_id = ?').get(sessionId);
  if (!session) throw new AppError('Pairing session not found', 404, 'PAIRING_NOT_FOUND');
  if (session.status !== 'Pending') throw new AppError(`Session is ${session.status}`, 409, 'PAIRING_NOT_PENDING');
  if (new Date(session.expires_at).getTime() < Date.now()) {
    db.prepare("UPDATE pairing_sessions SET status = 'Expired' WHERE session_id = ?").run(sessionId);
    throw new AppError('Pairing invitation expired', 410, 'PAIRING_EXPIRED');
  }

  db.prepare('UPDATE pairing_sessions SET local_approved = 1 WHERE session_id = ?').run(sessionId);
  const updated = db.prepare('SELECT * FROM pairing_sessions WHERE session_id = ?').get(sessionId);

  if (updated.local_approved === 1 && updated.remote_approved === 1 && updated.remote_ephemeral_key) {
    const sharedSecret = deriveSharedSecretHex(updated.ephemeral_private_key, updated.remote_ephemeral_key, sessionId);
    const now = new Date().toISOString();

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(`
        INSERT INTO devices (
          device_id, device_name, platform, public_key, fingerprint, shared_secret,
          host, port, status, paired_at, last_seen_at, revoked_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Paired', ?, ?, NULL)
        ON CONFLICT(device_id) DO UPDATE SET
          device_name = excluded.device_name,
          platform = excluded.platform,
          public_key = excluded.public_key,
          fingerprint = excluded.fingerprint,
          shared_secret = excluded.shared_secret,
          host = excluded.host,
          port = excluded.port,
          status = 'Paired',
          paired_at = excluded.paired_at,
          revoked_at = NULL
      `).run(
        updated.remote_device_id,
        updated.remote_device_name,
        updated.remote_platform,
        updated.remote_public_key,
        updated.remote_fingerprint,
        sharedSecret,
        updated.remote_host,
        updated.remote_port,
        now,
        now
      );

      db.prepare("UPDATE pairing_sessions SET status = 'Completed' WHERE session_id = ?").run(sessionId);
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }

    return {
      status: 'Completed',
      device: db.prepare('SELECT device_id, device_name, platform, fingerprint, host, port, status, paired_at FROM devices WHERE device_id = ?').get(updated.remote_device_id)
    };
  }

  return { status: 'Pending', local_approved: updated.local_approved, remote_approved: updated.remote_approved };
}

function rejectPairing(db, sessionId) {
  const info = db.prepare("UPDATE pairing_sessions SET status = 'Rejected' WHERE session_id = ? AND status = 'Pending'").run(sessionId);
  if (info.changes === 0) throw new AppError('Pending pairing session not found', 404, 'PAIRING_NOT_FOUND');
  return { status: 'Rejected' };
}

/**
 * Scanner side records its own trusted peer after receiving host's ephemeral key & mutual approval.
 */
function completeScannerPairing(db, { session_id, qr_payload, my_ephemeral_private_key }) {
  const sharedSecret = deriveSharedSecretHex(my_ephemeral_private_key, qr_payload.ephemeral_public_key, session_id);
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO devices (
      device_id, device_name, platform, public_key, fingerprint, shared_secret,
      host, port, status, paired_at, last_seen_at, revoked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Paired', ?, ?, NULL)
    ON CONFLICT(device_id) DO UPDATE SET
      device_name = excluded.device_name,
      platform = excluded.platform,
      public_key = excluded.public_key,
      fingerprint = excluded.fingerprint,
      shared_secret = excluded.shared_secret,
      host = excluded.host,
      port = excluded.port,
      status = 'Paired',
      paired_at = excluded.paired_at,
      revoked_at = NULL
  `).run(
    qr_payload.device_id,
    qr_payload.device_name,
    qr_payload.platform,
    qr_payload.public_key,
    qr_payload.fingerprint,
    sharedSecret,
    qr_payload.host,
    qr_payload.port,
    now,
    now
  );

  return db.prepare('SELECT device_id, device_name, platform, fingerprint, host, port, status, paired_at FROM devices WHERE device_id = ?').get(qr_payload.device_id);
}

function listDevices(db) {
  return db.prepare('SELECT device_id, device_name, platform, fingerprint, host, port, status, paired_at, last_seen_at, last_sync_at, revoked_at FROM devices ORDER BY paired_at DESC').all();
}

function renamePairedDevice(db, deviceId, name) {
  const clean = String(name || '').trim();
  if (!clean) throw new AppError('Device name is required', 400, 'VALIDATION_ERROR');
  const info = db.prepare('UPDATE devices SET device_name = ? WHERE device_id = ?').run(clean, deviceId);
  if (info.changes === 0) throw new AppError('Device not found', 404, 'NOT_FOUND');
  return db.prepare('SELECT device_id, device_name, platform, fingerprint, host, port, status, paired_at, last_seen_at, last_sync_at FROM devices WHERE device_id = ?').get(deviceId);
}

function setDeviceStatus(db, deviceId, status) {
  if (!['Paired', 'Paused', 'Revoked'].includes(status)) {
    throw new AppError('Invalid device status', 400, 'VALIDATION_ERROR');
  }
  const now = new Date().toISOString();
  const revokedAt = status === 'Revoked' ? now : null;
  const info = db.prepare('UPDATE devices SET status = ?, revoked_at = ? WHERE device_id = ?').run(status, revokedAt, deviceId);
  if (info.changes === 0) throw new AppError('Device not found', 404, 'NOT_FOUND');
  return db.prepare('SELECT device_id, device_name, platform, fingerprint, host, port, status, paired_at, last_seen_at, last_sync_at, revoked_at FROM devices WHERE device_id = ?').get(deviceId);
}

function deletePairedDevice(db, deviceId) {
  const info = db.prepare('DELETE FROM devices WHERE device_id = ?').run(deviceId);
  if (info.changes === 0) throw new AppError('Device not found', 404, 'NOT_FOUND');
  return { deleted: true, device_id: deviceId };
}

/**
 * Create a pending incoming pairing request initiated by a nearby device (Android or Desktop).
 * Local user must click "Accept & Pair" before ECDH shared secret is committed.
 */
function createIncomingPairingRequest(db, { device_id, device_name, platform, public_key, fingerprint, ephemeral_public_key, host, port }) {
  if (!device_id || !public_key || !ephemeral_public_key) {
    throw new AppError('Incomplete pairing request (device_id, public_key, ephemeral_public_key required)', 400, 'INVALID_PAIRING_PAYLOAD');
  }
  const identity = getLocalIdentity(db);
  if (device_id === identity.device_id) {
    throw new AppError('Cannot pair a device with itself', 400, 'SELF_PAIRING');
  }

  const sessionId = generateUuid();
  const token = generateRandomToken(24);
  const tokenHash = sha256Hex(token);
  const ecdh = generateEphemeralEcdh();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + INTERACTIVE_PAIR_TTL_MS).toISOString();
  const resolvedFingerprint = fingerprint || sha256Hex(Buffer.from(String(public_key))).slice(0, 16).toUpperCase();

  db.prepare(`
    INSERT INTO pairing_sessions (
      session_id, token_hash, ephemeral_public_key, ephemeral_private_key,
      remote_device_id, remote_device_name, remote_platform,
      remote_public_key, remote_fingerprint, remote_ephemeral_key,
      remote_host, remote_port, local_approved, remote_approved,
      status, expires_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 'Pending', ?, ?)
  `).run(
    sessionId,
    tokenHash,
    ecdh.publicKey,
    ecdh.privateKey,
    device_id,
    device_name || 'Nearby Device',
    platform || 'Unknown',
    public_key,
    resolvedFingerprint,
    ephemeral_public_key,
    host || null,
    port ? Number(port) : null,
    expiresAt,
    now.toISOString()
  );

  return {
    session_id: sessionId,
    verification_code: formatVerificationCode(sessionId),
    status: 'Pending',
    expires_at: expiresAt,
    remote: {
      device_id,
      device_name: device_name || 'Nearby Device',
      platform: platform || 'Unknown',
      fingerprint: resolvedFingerprint,
      host: host || null,
      port: port ? Number(port) : null
    }
  };
}

/**
 * Create an outgoing pairing session pre-approved on the local Desktop side (local_approved = 1)
 * to send as a live notification to an Android device over LAN UDP.
 */
function createOutgoingUdpPairing(db, { host, port } = {}) {
  const identity = getLocalIdentity(db);
  const sessionId = generateUuid();
  const token = generateRandomToken(24);
  const tokenHash = sha256Hex(token);
  const ecdh = generateEphemeralEcdh();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + INTERACTIVE_PAIR_TTL_MS).toISOString();
  const verificationCode = formatVerificationCode(sessionId);

  db.prepare(`
    INSERT INTO pairing_sessions (
      session_id, token_hash, ephemeral_public_key, ephemeral_private_key,
      local_approved, remote_approved, status, expires_at, created_at
    ) VALUES (?, ?, ?, ?, 1, 0, 'Pending', ?, ?)
  `).run(sessionId, tokenHash, ecdh.publicKey, ecdh.privateKey, expiresAt, now.toISOString());

  return {
    session_id: sessionId,
    verification_code: verificationCode,
    expires_at: expiresAt,
    payload: {
      protocol: 'expensetracker-pair-v1',
      session_id: sessionId,
      pairing_token: token,
      verification_code: verificationCode,
      device_id: identity.device_id,
      device_name: identity.device_name,
      platform: identity.platform,
      public_key: identity.public_key,
      fingerprint: identity.fingerprint,
      ephemeral_public_key: ecdh.publicKey,
      host: host || '127.0.0.1',
      port: Number(port) || 18473,
      expires_at: expiresAt
    }
  };
}

function listPendingIncomingRequests(db) {
  const nowIso = new Date().toISOString();
  db.prepare("UPDATE pairing_sessions SET status = 'Expired' WHERE status = 'Pending' AND expires_at < ?").run(nowIso);
  const rows = db.prepare(`
    SELECT session_id, remote_device_id, remote_device_name, remote_platform,
           remote_fingerprint, remote_host, remote_port, expires_at, created_at
    FROM pairing_sessions
    WHERE status = 'Pending' AND remote_approved = 1 AND local_approved = 0 AND remote_device_id IS NOT NULL
    ORDER BY created_at DESC
  `).all();
  return rows.map((r) => ({
    session_id: r.session_id,
    verification_code: formatVerificationCode(r.session_id),
    device_id: r.remote_device_id,
    device_name: r.remote_device_name || 'Nearby Device',
    platform: r.remote_platform || 'Unknown',
    fingerprint: r.remote_fingerprint || '',
    host: r.remote_host || '',
    port: r.remote_port || 0,
    expires_at: r.expires_at,
    created_at: r.created_at
  }));
}

function getPairingRequestStatus(db, sessionId) {
  const session = db.prepare('SELECT * FROM pairing_sessions WHERE session_id = ?').get(sessionId);
  if (!session) throw new AppError('Pairing session not found', 404, 'PAIRING_NOT_FOUND');

  if (session.status === 'Pending' && new Date(session.expires_at).getTime() < Date.now()) {
    db.prepare("UPDATE pairing_sessions SET status = 'Expired' WHERE session_id = ?").run(sessionId);
    return { session_id: sessionId, status: 'Expired' };
  }

  if (session.status === 'Completed') {
    const identity = getLocalIdentity(db);
    return {
      session_id: sessionId,
      status: 'Completed',
      verification_code: formatVerificationCode(sessionId),
      ephemeral_public_key: session.ephemeral_public_key,
      device: {
        device_id: identity.device_id,
        device_name: identity.device_name,
        platform: identity.platform,
        public_key: identity.public_key,
        fingerprint: identity.fingerprint
      }
    };
  }

  return {
    session_id: sessionId,
    status: session.status,
    verification_code: formatVerificationCode(sessionId)
  };
}

module.exports = {
  getLocalIdentity,
  renameLocalDevice,
  formatVerificationCode,
  createPairingInvitation,
  createIncomingPairingRequest,
  createOutgoingUdpPairing,
  listPendingIncomingRequests,
  getPairingRequestStatus,
  joinPairingSession,
  approvePairing,
  rejectPairing,
  completeScannerPairing,
  listDevices,
  renamePairedDevice,
  setDeviceStatus,
  deletePairedDevice
};
