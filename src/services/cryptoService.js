'use strict';

const crypto = require('crypto');

function generateUuid() {
  return crypto.randomUUID();
}

function generateRandomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

function sha256Hex(data) {
  const input = typeof data === 'string' ? data : JSON.stringify(data);
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function generateDeviceKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'der' }
  });
  const pubHex = publicKey.toString('hex');
  const privHex = privateKey.toString('hex');
  const fingerprint = sha256Hex(publicKey).slice(0, 16).toUpperCase();
  return { publicKey: pubHex, privateKey: privHex, fingerprint };
}

function generateEphemeralEcdh() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    publicKey: ecdh.getPublicKey('hex'),
    privateKey: ecdh.getPrivateKey('hex')
  };
}

function deriveSharedSecret(myPrivateKeyHex, theirPublicKeyHex, saltStr = 'expensetracker-sync-v1') {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(Buffer.from(myPrivateKeyHex, 'hex'));
  const rawSecret = ecdh.computeSecret(Buffer.from(theirPublicKeyHex, 'hex'));
  return crypto.hkdfSync('sha256', rawSecret, Buffer.from(saltStr, 'utf8'), Buffer.from('sync-hmac-key', 'utf8'), 32);
}

function deriveSharedSecretHex(myPrivateKeyHex, theirPublicKeyHex, saltStr) {
  const keyBuf = Buffer.from(deriveSharedSecret(myPrivateKeyHex, theirPublicKeyHex, saltStr));
  return keyBuf.toString('hex');
}

function computeOperationChecksum(op) {
  const canonical = JSON.stringify({
    operation_id: op.operation_id,
    entity_type: op.entity_type,
    entity_id: op.entity_id,
    operation_type: op.operation_type,
    origin_device_id: op.origin_device_id,
    origin_sequence: op.origin_sequence,
    schema_version: op.schema_version || 1,
    base_revision: op.base_revision || 0,
    changed_fields: op.changed_fields || [],
    payload: op.payload || {},
    created_at: op.created_at
  });
  return sha256Hex(canonical);
}

function signSyncRequest(sharedSecretHex, { method, path, timestamp, nonce, body }) {
  const bodyHash = sha256Hex(body ? (typeof body === 'string' ? body : JSON.stringify(body)) : '');
  const message = `${method.toUpperCase()}|${path}|${timestamp}|${nonce}|${bodyHash}`;
  return crypto.createHmac('sha256', Buffer.from(sharedSecretHex, 'hex')).update(message, 'utf8').digest('hex');
}

function verifySyncSignature(sharedSecretHex, { method, path, timestamp, nonce, body, signature }) {
  if (!sharedSecretHex || !signature) return false;
  const expected = signSyncRequest(sharedSecretHex, { method, path, timestamp, nonce, body });
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(String(signature), 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function encryptBackupData(plaintextJson, passphrase) {
  if (!passphrase || String(passphrase).length < 4) {
    throw new Error('Passphrase must be at least 4 characters');
  }
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(String(passphrase), salt, 100000, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintextJson, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return JSON.stringify({
    format: 'expensetracker-encrypted-backup-v1',
    kdf: 'pbkdf2-sha256',
    iterations: 100000,
    cipher: 'aes-256-gcm',
    salt: salt.toString('hex'),
    iv: iv.toString('hex'),
    tag: tag.toString('hex'),
    ciphertext: encrypted.toString('hex')
  });
}

function decryptBackupData(envelopeJson, passphrase) {
  const env = typeof envelopeJson === 'string' ? JSON.parse(envelopeJson) : envelopeJson;
  if (!env || env.format !== 'expensetracker-encrypted-backup-v1') {
    throw new Error('Unsupported or corrupted backup format');
  }
  const salt = Buffer.from(env.salt, 'hex');
  const iv = Buffer.from(env.iv, 'hex');
  const tag = Buffer.from(env.tag, 'hex');
  const ciphertext = Buffer.from(env.ciphertext, 'hex');
  const key = crypto.pbkdf2Sync(String(passphrase), salt, env.iterations || 100000, 32, 'sha256');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

module.exports = {
  generateUuid,
  generateRandomToken,
  sha256Hex,
  generateDeviceKeys,
  generateEphemeralEcdh,
  deriveSharedSecretHex,
  computeOperationChecksum,
  signSyncRequest,
  verifySyncSignature,
  encryptBackupData,
  decryptBackupData
};
