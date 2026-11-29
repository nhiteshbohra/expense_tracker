'use strict';

const { asyncHandler } = require('../utils/errors');
const pairingService = require('../services/pairingService');
const syncEngineService = require('../services/syncEngineService');
const operationLogService = require('../services/operationLogService');
const backupService = require('../services/backupService');
const { getLocalLanInterfaces, scanLanPeers } = require('../services/discoveryService');

function createSyncController({ db, sseService }) {
  const outgoingSessions = new Map();
  const pruneOutgoing = () => {
    const now = Date.now();
    for (const [k, v] of outgoingSessions.entries()) {
      if (v.expiresAtMs < now) outgoingSessions.delete(k);
    }
  };
  const resolveLanIp = () => {
    const ifaces = getLocalLanInterfaces();
    return (ifaces[0] && ifaces[0].address) || '127.0.0.1';
  };

  // ── Device Management ─────────────────────────────────────────────────────
  const getCurrentDevice = asyncHandler((req, res) => {
    const identity = pairingService.getLocalIdentity(db);
    const lanIps = getLocalLanInterfaces().map((i) => i.address);
    const activePort = Number(req.app.locals.servicePort || (req.socket && req.socket.localPort) || process.env.PORT || 18473);
    res.json({
      device_id: identity.device_id,
      device_name: identity.device_name,
      platform: identity.platform,
      fingerprint: identity.fingerprint,
      next_sequence: identity.next_sequence,
      created_at: identity.created_at,
      lan_ips: lanIps,
      port: activePort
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
    let { host, port } = req.body || {};
    if (!host || host === 'localhost' || host === '::1') {
      host = resolveLanIp();
    }
    const activePort = Number(port || req.app.locals.servicePort || (req.socket && req.socket.localPort) || process.env.PORT || 18473);
    const invitation = pairingService.createPairingInvitation(db, { host, port: activePort });
    res.status(201).json(invitation);
  });

  const joinPairing = asyncHandler((req, res) => {
    const session = pairingService.joinPairingSession(db, req.body || {});
    if (session && session.completed) {
      sseService.broadcast('pairing_approved', { session_id: session.session_id, status: 'Completed', device: session.device });
    } else {
      sseService.broadcast('pairing_joined', session);
    }
    res.json(session);
  });

  const approvePairing = asyncHandler((req, res) => {
    const result = pairingService.approvePairing(db, req.params.sessionId);
    sseService.broadcast('pairing_approved', { ...result, session_id: req.params.sessionId });
    res.json(result);
  });

  const rejectPairing = asyncHandler((req, res) => {
    const result = pairingService.rejectPairing(db, req.params.sessionId);
    sseService.broadcast('pairing_rejected', { ...result, session_id: req.params.sessionId });
    res.json(result);
  });

  const receivePairingRequest = asyncHandler((req, res) => {
    const remoteIp = String(req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
    const body = req.body || {};
    const created = pairingService.createIncomingPairingRequest(db, {
      ...body,
      host: body.host || remoteIp || null
    });
    sseService.broadcast('pairing_request', {
      session_id: created.session_id,
      verification_code: created.verification_code,
      expires_at: created.expires_at,
      ...created.remote
    });
    res.status(201).json(created);
  });

  const listPendingPairingRequests = asyncHandler((req, res) => {
    res.json(pairingService.listPendingIncomingRequests(db));
  });

  const getPairingRequestStatus = asyncHandler((req, res) => {
    res.json(pairingService.getPairingRequestStatus(db, req.params.sessionId));
  });

  const decideIncomingPairing = asyncHandler((req, res) => {
    const { role = 'responder', approved } = req.body || {};
    const result = pairingService.recordSessionDecision(db, req.params.sessionId, {
      role: role === 'initiator' ? 'initiator' : 'responder',
      approved: Boolean(approved)
    });
    if (result.status === 'Rejected' || result.status === 'Expired') {
      sseService.broadcast('pairing_rejected', result);
    } else {
      sseService.broadcast('pairing_updated', result);
    }
    res.json(result);
  });

  const exchangePairingKeys = asyncHandler((req, res) => {
    const result = pairingService.exchangeSessionKeys(db, req.params.sessionId, req.body || {});
    sseService.broadcast('pairing_approved', {
      session_id: req.params.sessionId,
      status: 'Completed',
      device: result.peer_device
    });
    sseService.broadcast('pairing_completed', result.peer_device);
    if (req.app?.locals?.triggerPairedAutoSync) req.app.locals.triggerPairedAutoSync(300);
    res.json(result);
  });

  async function executeInitiatorKeyExchange(sessionId, tracked) {
    if (tracked.inFlightExchange) return tracked.inFlightExchange;
    tracked.inFlightExchange = (async () => {
      const { generateEphemeralEcdh } = require('../services/cryptoService');
      const identity = pairingService.getLocalIdentity(db);
      const ecdh = generateEphemeralEcdh();

      const resp = await fetch(`http://${tracked.host}:${tracked.port}/api/pairing/request/${encodeURIComponent(sessionId)}/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          device_id: identity.device_id,
          device_name: identity.device_name,
          platform: identity.platform,
          public_key: identity.public_key,
          fingerprint: identity.fingerprint,
          ephemeral_public_key: ecdh.publicKey,
          host: tracked.myHost,
          port: tracked.myPort
        })
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json.ephemeral_public_key || !json.device) {
        const err = new Error(json.error || 'Key exchange failed');
        err.statusCode = resp.status || 400;
        throw err;
      }

      const device = pairingService.completeScannerPairing(db, {
        session_id: sessionId,
        qr_payload: {
          ...json.device,
          ephemeral_public_key: json.ephemeral_public_key,
          host: tracked.host,
          port: tracked.port
        },
        my_ephemeral_private_key: ecdh.privateKey
      });
      outgoingSessions.delete(sessionId);
      sseService.broadcast('pairing_completed', device);
      return { status: 'Completed', session_id: sessionId, device };
    })();
    return tracked.inFlightExchange;
  }

  const initiatePairing = asyncHandler(async (req, res) => {
    pruneOutgoing();
    const { host, port, device_name, platform } = req.body || {};
    const targetHost = String(host || '').trim();
    const targetPort = Number(port) || 18473;
    const myHost = resolveLanIp();
    const myPort = Number(req.app.locals.servicePort || (req.socket && req.socket.localPort) || process.env.PORT || 18473);

    if (!targetHost) {
      return res.status(400).json({ ok: false, error: 'Target host is required', code: 'VALIDATION_ERROR' });
    }

    // Strict deferred-key flow: send ONLY identity metadata (NO ECDH keys until BOTH allow!)
    const identity = pairingService.getLocalIdentity(db);
    const resp = await fetch(`http://${targetHost}:${targetPort}/api/pairing/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: identity.device_id,
        device_name: identity.device_name,
        platform: identity.platform,
        fingerprint: identity.fingerprint,
        host: myHost,
        port: myPort
      })
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || !json.session_id) {
      return res.status(resp.status || 502).json({
        ok: false,
        error: json.error || `Could not reach RupeeTrack at ${targetHost}:${targetPort}`,
        code: 'PEER_UNREACHABLE'
      });
    }

    outgoingSessions.set(json.session_id, {
      host: targetHost,
      port: targetPort,
      myHost,
      myPort,
      initiatorApproved: false,
      inFlightExchange: null,
      expiresAtMs: Date.now() + 3 * 60 * 1000
    });

    res.status(201).json({
      mode: 'http',
      status: 'Pending',
      session_id: json.session_id,
      verification_code: json.verification_code,
      expires_at: json.expires_at,
      initiator_approved: false,
      responder_approved: false,
      target_name: device_name || targetHost,
      target_platform: platform || 'Device',
      host: targetHost,
      port: targetPort
    });
  });

  const decideOutgoingPairing = asyncHandler(async (req, res) => {
    pruneOutgoing();
    const sessionId = req.params.sessionId;
    const { approved } = req.body || {};
    const tracked = outgoingSessions.get(sessionId);
    if (!tracked) {
      return res.status(404).json({ ok: false, error: 'Pairing session expired or not found', code: 'PAIRING_NOT_FOUND' });
    }

    const resp = await fetch(`http://${tracked.host}:${tracked.port}/api/pairing/request/${encodeURIComponent(sessionId)}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'initiator', approved: Boolean(approved) })
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return res.status(resp.status).json(json);
    }

    if (!approved || json.status === 'Rejected' || json.status === 'Expired') {
      outgoingSessions.delete(sessionId);
      return res.json({ status: json.status || 'Rejected', session_id: sessionId });
    }

    tracked.initiatorApproved = true;
    if (json.status === 'Approved') {
      const done = await executeInitiatorKeyExchange(sessionId, tracked);
      return res.json(done);
    }

    res.json({
      status: 'Pending',
      session_id: sessionId,
      initiator_approved: true,
      responder_approved: Boolean(json.local_approved)
    });
  });

  const pollOutgoingPairing = asyncHandler(async (req, res) => {
    pruneOutgoing();
    const sessionId = req.params.sessionId;
    const tracked = outgoingSessions.get(sessionId);
    if (!tracked) {
      return res.json({ status: 'Expired', session_id: sessionId });
    }

    const resp = await fetch(`http://${tracked.host}:${tracked.port}/api/pairing/request/${encodeURIComponent(sessionId)}/status`);
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return res.status(resp.status).json(json);
    }

    if (json.status === 'Rejected' || json.status === 'Expired') {
      outgoingSessions.delete(sessionId);
      return res.json({ status: json.status, session_id: sessionId });
    }

    if (json.status === 'Approved' && tracked.initiatorApproved) {
      const done = await executeInitiatorKeyExchange(sessionId, tracked);
      return res.json(done);
    }

    res.json({
      status: 'Pending',
      session_id: sessionId,
      initiator_approved: Boolean(tracked.initiatorApproved),
      responder_approved: Boolean(json.local_approved)
    });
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

  // ── Network Diagnostics, Active LAN Discovery & Sync Sessions ─────────────
  const getDiagnostics = asyncHandler((req, res) => {
    res.json(syncEngineService.getNetworkDiagnostics(db));
  });

  const discoverNearby = asyncHandler(async (req, res) => {
    const activePort = Number(req.app.locals.servicePort || (req.socket && req.socket.localPort) || process.env.PORT || 18473);
    const skipSubnetScan = req.query.quick === '1';
    const peers = await scanLanPeers({
      db,
      servicePort: activePort,
      discovery: req.app.locals.discovery || null,
      skipSubnetScan,
      onPairedPeerSeen: (peer) => {
        if (!peer || !peer.device_id || !(Number(peer.port) > 0)) return;
        syncEngineService.syncWithPeer(db, peer.device_id)
          .then((result) => {
            if (result && (result.pulled > 0 || result.pushed > 0 || result.conflicts_created > 0)) {
              sseService.broadcast('sync_completed', { ...result, peer_name: peer.device_name || 'Peer' });
            }
          })
          .catch(() => {});
      }
    });
    res.json({
      ok: true,
      local_ips: getLocalLanInterfaces().map((i) => i.address),
      port: activePort,
      peers
    });
  });

  const pairNearby = asyncHandler(async (req, res) => {
    const host = String((req.body && req.body.host) || '').trim();
    const port = Number((req.body && req.body.port) || 18473);
    if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) {
      return res.status(400).json({ ok: false, error: 'Valid host and port are required', code: 'VALIDATION_ERROR' });
    }

    const baseUrl = `http://${host}:${port}`;
    const createRes = await fetch(`${baseUrl}/api/pairing/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host, port })
    });
    const inv = await createRes.json().catch(() => ({}));
    if (!createRes.ok || !inv.qr_payload) {
      return res.status(createRes.status || 502).json({
        ok: false,
        error: inv.error || `Could not reach RupeeTrack at ${host}:${port}`,
        code: 'PEER_UNREACHABLE'
      });
    }

    const { generateEphemeralEcdh } = require('../services/cryptoService');
    const identity = pairingService.getLocalIdentity(db);
    const ecdh = generateEphemeralEcdh();
    const myHost = resolveLanIp();
    const myPort = Number(req.app.locals.servicePort || (req.socket && req.socket.localPort) || process.env.PORT || 18473);

    const joinRes = await fetch(`${baseUrl}/api/pairing/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: inv.qr_payload.session_id,
        pairing_token: inv.qr_payload.pairing_token,
        device_id: identity.device_id,
        device_name: identity.device_name,
        platform: identity.platform,
        public_key: identity.public_key,
        fingerprint: identity.fingerprint,
        ephemeral_public_key: ecdh.publicKey,
        host: myHost,
        port: myPort
      })
    });
    const joinJson = await joinRes.json().catch(() => ({}));
    if (!joinRes.ok) {
      return res.status(joinRes.status).json(joinJson);
    }

    const approveRes = await fetch(`${baseUrl}/api/pairing/${encodeURIComponent(inv.session_id)}/approve`, {
      method: 'POST'
    });
    if (!approveRes.ok) {
      const errJson = await approveRes.json().catch(() => ({}));
      return res.status(approveRes.status).json(errJson);
    }

    const device = pairingService.completeScannerPairing(db, {
      session_id: inv.qr_payload.session_id,
      qr_payload: { ...inv.qr_payload, host, port },
      my_ephemeral_private_key: ecdh.privateKey
    });
    sseService.broadcast('pairing_completed', device);
    res.status(201).json({ status: 'Paired', device, remote_session: joinJson });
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
    const resolvedMyHost = (!my_host || my_host === 'localhost' || my_host === '::1')
      ? resolveLanIp()
      : my_host;
    const resolvedMyPort = Number(my_port || req.app.locals.servicePort || (req.socket && req.socket.localPort) || process.env.PORT || 18473);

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
        host: resolvedMyHost,
        port: resolvedMyPort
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
    receivePairingRequest,
    listPendingPairingRequests,
    getPairingRequestStatus,
    decideIncomingPairing,
    exchangePairingKeys,
    initiatePairing,
    decideOutgoingPairing,
    pollOutgoingPairing,
    joinPairing,
    approvePairing,
    rejectPairing,
    completeScannerPairing,
    joinRemotePairing,
    pairNearby,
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
    discoverNearby,
    listSyncSessions,
    listTags,
    createTag,
    deleteTag,
    getSettings,
    updateSettings
  };
}

module.exports = { createSyncController };
