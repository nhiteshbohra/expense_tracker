'use strict';

const express = require('express');
const { createSyncController } = require('../controllers/syncController');

function createSyncRoutes({ db, sseService }) {
  const router = express.Router();
  const ctrl = createSyncController({ db, sseService });

  // Device Management & Diagnostics
  router.get('/devices/self', ctrl.getCurrentDevice);
  router.put('/devices/self', ctrl.renameCurrentDevice);
  router.get('/devices/diagnostics', ctrl.getDiagnostics);
  router.get('/devices/nearby', ctrl.discoverNearby);
  router.get('/devices', ctrl.listDevices);
  router.put('/devices/:id', ctrl.renameDevice);
  router.post('/devices/:id/revoke', ctrl.revokeDevice);
  router.post('/devices/:id/pause', ctrl.pauseDevice);
  router.post('/devices/:id/resume', ctrl.resumeDevice);
  router.delete('/devices/:id', ctrl.deleteDevice);

  // Port-Based Mutual-Approval Pairing (& internal session routes)
  router.post('/pairing/create', ctrl.createPairing);
  router.post('/pairing/request', ctrl.receivePairingRequest);
  router.get('/pairing/pending', ctrl.listPendingPairingRequests);
  router.get('/pairing/request/:sessionId/status', ctrl.getPairingRequestStatus);
  router.post('/pairing/request/:sessionId/decision', ctrl.decideIncomingPairing);
  router.post('/pairing/request/:sessionId/exchange', ctrl.exchangePairingKeys);
  router.post('/pairing/initiate', ctrl.initiatePairing);
  router.post('/pairing/outgoing/:sessionId/decision', ctrl.decideOutgoingPairing);
  router.get('/pairing/outgoing/:sessionId/poll', ctrl.pollOutgoingPairing);
  router.post('/pairing/join', ctrl.joinPairing);
  router.post('/pairing/join-remote', ctrl.joinRemotePairing);
  router.post('/pairing/pair-nearby', ctrl.pairNearby);
  router.post('/pairing/:sessionId/approve', ctrl.approvePairing);
  router.post('/pairing/:sessionId/reject', ctrl.rejectPairing);
  router.post('/pairing/complete-scanner', ctrl.completeScannerPairing);

  // Authenticated Peer-to-Peer Sync Protocol
  router.post('/sync/handshake', ctrl.handshake);
  router.post('/sync/pull', ctrl.pullOperations);
  router.post('/sync/push', ctrl.pushOperations);
  router.post('/sync/peer/:deviceId', ctrl.triggerSyncWithPeer);
  router.post('/sync/client-ack', ctrl.recordClientAck);
  router.get('/sync/sessions', ctrl.listSyncSessions);

  // Conflict Detection & Resolution
  router.get('/conflicts', ctrl.listConflicts);
  router.post('/conflicts/:id/resolve', ctrl.resolveConflict);

  // Encrypted Backups & Restore
  router.get('/backups', ctrl.listBackups);
  router.post('/backups', ctrl.createBackup);
  router.post('/backups/preview', ctrl.previewBackup);
  router.post('/backups/restore', ctrl.restoreBackup);

  // Tags & User Settings
  router.get('/tags', ctrl.listTags);
  router.post('/tags', ctrl.createTag);
  router.delete('/tags/:id', ctrl.deleteTag);
  router.get('/settings', ctrl.getSettings);
  router.put('/settings', ctrl.updateSettings);

  return router;
}

module.exports = { createSyncRoutes };
