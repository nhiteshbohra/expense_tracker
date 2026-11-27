'use strict';

const express = require('express');
const { createSyncController } = require('../controllers/syncController');

function createSyncRoutes({ db, sseService }) {
  const router = express.Router();
  const ctrl = createSyncController({ db, sseService });

  // Device Management
  router.get('/devices/self', ctrl.getCurrentDevice);
  router.put('/devices/self', ctrl.renameCurrentDevice);
  router.get('/devices', ctrl.listDevices);
  router.put('/devices/:id', ctrl.renameDevice);
  router.post('/devices/:id/revoke', ctrl.revokeDevice);
  router.post('/devices/:id/pause', ctrl.pauseDevice);
  router.post('/devices/:id/resume', ctrl.resumeDevice);
  router.delete('/devices/:id', ctrl.deleteDevice);

  // QR Pairing
  router.post('/pairing/create', ctrl.createPairing);
  router.post('/pairing/join', ctrl.joinPairing);
  router.post('/pairing/:sessionId/approve', ctrl.approvePairing);
  router.post('/pairing/:sessionId/reject', ctrl.rejectPairing);
  router.post('/pairing/complete-scanner', ctrl.completeScannerPairing);

  // Authenticated Peer-to-Peer Sync Protocol
  router.post('/sync/handshake', ctrl.handshake);
  router.post('/sync/pull', ctrl.pullOperations);
  router.post('/sync/push', ctrl.pushOperations);
  router.post('/sync/peer/:deviceId', ctrl.triggerSyncWithPeer);

  // Conflict Detection & Resolution
  router.get('/conflicts', ctrl.listConflicts);
  router.post('/conflicts/:id/resolve', ctrl.resolveConflict);

  // Encrypted Backups & Restore
  router.get('/backups', ctrl.listBackups);
  router.post('/backups', ctrl.createBackup);
  router.post('/backups/preview', ctrl.previewBackup);
  router.post('/backups/restore', ctrl.restoreBackup);

  return router;
}

module.exports = { createSyncRoutes };
