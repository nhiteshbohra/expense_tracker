'use strict';

const { asyncHandler } = require('../utils/errors');
const pairingService = require('../services/pairingService');
const syncEngineService = require('../services/syncEngineService');
const operationLogService = require('../services/operationLogService');
const backupService = require('../services/backupService');

function createSyncController({ db, sseService }) {
  // ── Device Management ─────────────────────────────────────────────────────
  const getCurrentDevice = asyncHandler((req, res) => {
    const identity = pairingService.getLocalIdentity(db);
    res.json({
      device_id: identity.device_id,
      device_name: identity.device_name,
      platform: identity.platform,
      fingerprint: identity.fingerprint,
      next_sequence: identity.next_sequence,
      created_at: identity.created_at
    });
  });

  const renameCurrentDevice = asyncHandler((req, res) => {
    const updated = pairingService.renameLocalDevice(db, req.body && req.body.device_name);
    res.json({
      device_id: updated.device_id,
      device_name: updated.device_name,
      platform: updated.platform,
      fingerprint: updated.fingerprint
    });
  });

  const listDevices = asyncHandler((req, res) => {
    res.json(pairingService.listDevices(db));
  });

  const renameDevice = asyncHandler((req, res) => {
    const updated = pairingService.renamePairedDevice(db, req.params.id, req.body && req.body.device_name);
    sseService.broadcast('device_updated', updated);
    res.json(updated);
  });

  const revokeDevice = asyncHandler((req, res) => {
    const updated = pairingService.setDeviceStatus(db, req.params.id, 'Revoked');
    sseService.broadcast('device_revoked', updated);
    res.json(updated);
  });

  const pauseDevice = asyncHandler((req, res) => {
    const updated = pairingService.setDeviceStatus(db, req.params.id, 'Paused');
    sseService.broadcast('device_paused', updated);
    res.json(updated);
  });

  const resumeDevice = asyncHandler((req, res) => {
    const updated = pairingService.setDeviceStatus(db, req.params.id, 'Paired');
    sseService.broadcast('device_resumed', updated);
    res.json(updated);
  });

  const deleteDevice = asyncHandler((req, res) => {
    const result = pairingService.deletePairedDevice(db, req.params.id);
    sseService.broadcast('device_deleted', result);
    res.json(result);
  });

  // ── QR-Based One-Time Pairing ─────────────────────────────────────────────
  const resolveLanIp = () => {
    const os = require('os');
    const nets = os.networkInterfaces();
    const candidates = [];
    for (const [name, addrs] of Object.entries(nets)) {
      for (const net of addrs || []) {
        if (net.family === 'IPv4' && !net.internal) {
          candidates.push({ name, address: net.address });
        }
      }
    }
    const preferred = candidates.find((c) => !c.name.startsWith('docker') && !c.address.startsWith('172.17.'));
    return (preferred || candidates[0] || { address: '127.0.0.1' }).address;
  };

  const createPairing = asyncHandler((req, res) => {
    let { host, port } = req.body || {};
    if (!host || host === 'localhost' || host === '::1') {
      host = resolveLanIp();
    }
    const invitation = pairingService.createPairingInvitation(db, { host, port });
    res.status(201).json(invitation);
  });

  const joinPairing = asyncHandler((req, res) => {
    const session = pairingService.joinPairingSession(db, req.body || {});
    sseService.broadcast('pairing_joined', session);
    res.json(session);
  });

  const approvePairing = asyncHandler((req, res) => {
    const result = pairingService.approvePairing(db, req.params.sessionId);
    sseService.broadcast('pairing_approved', result);
    res.json(result);
  });

  const rejectPairing = asyncHandler((req, res) => {
    const result = pairingService.rejectPairing(db, req.params.sessionId);
    res.json(result);
  });

  const completeScannerPairing = asyncHandler((req, res) => {
    const device = pairingService.completeScannerPairing(db, req.body || {});
    sseService.broadcast('pairing_completed', device);
    res.status(201).json(device);
  });

  // ── Authenticated Peer-to-Peer Sync Protocol ──────────────────────────────
  const handshake = asyncHandler((req, res) => {
    syncEngineService.authenticatePeerRequest(db, req);
    const identity = pairingService.getLocalIdentity(db);
    res.json({
      ok: true,
      protocol_version: 1,
      device_id: identity.device_id,
      vector: operationLogService.getSyncVector(db)
    });
  });

  const pullOperations = asyncHandler((req, res) => {
    syncEngineService.authenticatePeerRequest(db, req);
    const { vector = {}, limit = 100 } = req.body || {};
    const operations = operationLogService.getMissingOperations(db, vector, limit);
    res.json({ ok: true, operations });
  });

  const pushOperations = asyncHandler((req, res) => {
    const peer = syncEngineService.authenticatePeerRequest(db, req);
    const { operations = [] } = req.body || {};
    const result = operationLogService.applyIncomingOperations(db, peer.device_id, operations);
    if (result.applied > 0 || result.conflictsCreated > 0) {
      sseService.broadcast('sync_applied', result);
    }
    res.json({ ok: true, ...result });
  });

  const triggerSyncWithPeer = asyncHandler(async (req, res) => {
    const peer = db.prepare('SELECT device_name FROM devices WHERE device_id = ?').get(req.params.deviceId);
    const result = await syncEngineService.syncWithPeer(db, req.params.deviceId);
    sseService.broadcast('sync_completed', { ...result, peer_name: peer ? peer.device_name : 'Peer' });
    res.json({ ok: true, ...result });
  });

  const recordClientAck = asyncHandler((req, res) => {
    const { device_id, pulled = 0, pushed = 0 } = req.body || {};
    if (!device_id) {
      return res.status(400).json({ ok: false, error: 'device_id is required', code: 'VALIDATION_ERROR' });
    }
    const peer = db.prepare('SELECT * FROM devices WHERE device_id = ?').get(device_id);
    if (!peer || peer.status !== 'Paired') {
      return res.status(403).json({ ok: false, error: 'Device not paired', code: 'UNPAIRED_DEVICE' });
    }
    const now = new Date().toISOString();
    const sessionId = require('../services/cryptoService').generateUuid();
    db.prepare('UPDATE devices SET last_sync_at = ?, last_seen_at = ? WHERE device_id = ?').run(now, now, device_id);
    db.prepare(`
      INSERT INTO sync_sessions (session_id, peer_device_id, started_at, ended_at, pulled_count, pushed_count, conflicts_count, status)
      VALUES (?, ?, ?, ?, ?, ?, 0, 'Success')
    `).run(sessionId, device_id, now, now, Number(pulled) || 0, Number(pushed) || 0);
    sseService.broadcast('sync_completed', { device_id, peer_name: peer.device_name, pulled, pushed });
    res.json({ ok: true, synced_at: now });
  });

  // ── Conflicts ─────────────────────────────────────────────────────────────
  const listConflicts = asyncHandler((req, res) => {
    res.json(operationLogService.listConflicts(db, req.query.status || 'Open'));
  });

  const resolveConflict = asyncHandler((req, res) => {
    const resolved = operationLogService.resolveConflict(db, req.params.id, req.body || {});
    if (!resolved) {
      return res.status(404).json({ ok: false, error: 'Conflict not found', code: 'NOT_FOUND' });
    }
    sseService.broadcast('conflict_resolved', resolved);
    res.json(resolved);
  });

  // ── Encrypted Backups ─────────────────────────────────────────────────────
  const listBackups = asyncHandler((req, res) => {
    res.json(backupService.listBackups(db));
  });

  const createBackup = asyncHandler((req, res) => {
    const { passphrase, backupDir } = req.body || {};
    const result = backupService.createEncryptedBackup(db, { passphrase, backupDir });
    res.status(201).json(result);
  });

  const previewBackup = asyncHandler((req, res) => {
    const { encrypted_data, passphrase } = req.body || {};
    res.json(backupService.previewEncryptedBackup(encrypted_data, passphrase));
  });

  const restoreBackup = asyncHandler((req, res) => {
    const { encrypted_data, passphrase } = req.body || {};
    const result = backupService.restoreEncryptedBackup(db, encrypted_data, passphrase);
    sseService.broadcast('backup_restored', result);
    res.json(result);
  });

  // ── Network Diagnostics & Sync Sessions ───────────────────────────────────
  const getDiagnostics = asyncHandler((req, res) => {
    res.json(syncEngineService.getNetworkDiagnostics(db));
  });

  const listSyncSessions = asyncHandler((req, res) => {
    res.json(db.prepare('SELECT * FROM sync_sessions ORDER BY started_at DESC LIMIT 50').all());
  });

  // ── Scanner-Initiated Join via QR Payload ─────────────────────────────────
  const joinRemotePairing = asyncHandler(async (req, res) => {
    const { qr_payload, my_host, my_port } = req.body || {};
    if (!qr_payload || !qr_payload.host || !qr_payload.port) {
      return res.status(400).json({ ok: false, error: 'Valid qr_payload with host and port required', code: 'INVALID_QR' });
    }
    const { generateEphemeralEcdh } = require('../services/cryptoService');
    const identity = pairingService.getLocalIdentity(db);
    const ecdh = generateEphemeralEcdh();

    const targetUrl = `http://${qr_payload.host}:${qr_payload.port}/api/pairing/join`;
    const joinRes = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: qr_payload.session_id,
        pairing_token: qr_payload.pairing_token,
        device_id: identity.device_id,
        device_name: identity.device_name,
        platform: identity.platform,
        public_key: identity.public_key,
        fingerprint: identity.fingerprint,
        ephemeral_public_key: ecdh.publicKey,
        host: my_host || '127.0.0.1',
        port: my_port || 18473
      })
    });
    const joinJson = await joinRes.json();
    if (!joinRes.ok) {
      return res.status(joinRes.status).json(joinJson);
    }

    const device = pairingService.completeScannerPairing(db, {
      session_id: qr_payload.session_id,
      qr_payload,
      my_ephemeral_private_key: ecdh.privateKey
    });
    sseService.broadcast('pairing_completed', device);
    res.status(201).json({ status: 'Paired', device, remote_session: joinJson });
  });

  // ── Tags & User Settings ──────────────────────────────────────────────────
  const listTags = asyncHandler((req, res) => {
    res.json(db.prepare('SELECT * FROM tags ORDER BY name ASC').all());
  });

  const createTag = asyncHandler((req, res) => {
    const name = String((req.body && req.body.name) || '').trim();
    const color = (req.body && req.body.color) || '#059669';
    if (!name) return res.status(400).json({ ok: false, error: 'Tag name is required', code: 'VALIDATION_ERROR' });
    const now = new Date().toISOString();
    db.prepare('INSERT OR IGNORE INTO tags (name, color, created_at) VALUES (?, ?, ?)').run(name, color, now);
    const tag = db.prepare('SELECT * FROM tags WHERE name = ?').get(name);
    res.status(201).json(tag);
  });

  const deleteTag = asyncHandler((req, res) => {
    db.prepare('DELETE FROM transaction_tags WHERE tag_id = ?').run(req.params.id);
    db.prepare('DELETE FROM tags WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  });

  const getSettings = asyncHandler((req, res) => {
    const rows = db.prepare('SELECT key, value FROM user_settings').all();
    const out = {};
    for (const r of rows) out[r.key] = r.value;
    res.json(out);
  });

  const updateSettings = asyncHandler((req, res) => {
    const entries = Object.entries(req.body || {});
    const now = new Date().toISOString();
    const stmt = db.prepare(`
      INSERT INTO user_settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);
    for (const [k, v] of entries) {
      stmt.run(String(k), String(v), now);
    }
    const rows = db.prepare('SELECT key, value FROM user_settings').all();
    const out = {};
    for (const r of rows) out[r.key] = r.value;
    res.json(out);
  });

  return {
    getCurrentDevice,
    renameCurrentDevice,
    listDevices,
    renameDevice,
    revokeDevice,
    pauseDevice,
    resumeDevice,
    deleteDevice,
    createPairing,
    joinPairing,
    approvePairing,
    rejectPairing,
    completeScannerPairing,
    joinRemotePairing,
    handshake,
    pullOperations,
    pushOperations,
    triggerSyncWithPeer,
    recordClientAck,
    listConflicts,
    resolveConflict,
    listBackups,
    createBackup,
    previewBackup,
    restoreBackup,
    getDiagnostics,
    listSyncSessions,
    listTags,
    createTag,
    deleteTag,
    getSettings,
    updateSettings
  };
}

module.exports = { createSyncController };
