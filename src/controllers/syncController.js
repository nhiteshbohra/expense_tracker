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
  const createPairing = asyncHandler((req, res) => {
    const { host, port } = req.body || {};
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
    const result = await syncEngineService.syncWithPeer(db, req.params.deviceId);
    sseService.broadcast('sync_completed', result);
    res.json({ ok: true, ...result });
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
    handshake,
    pullOperations,
    pushOperations,
    triggerSyncWithPeer,
    listConflicts,
    resolveConflict,
    listBackups,
    createBackup,
    previewBackup,
    restoreBackup
  };
}

module.exports = { createSyncController };
