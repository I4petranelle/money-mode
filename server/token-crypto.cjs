const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');

function createTokenCipher(encodedKeys, currentKeyId) {
  const keys = new Map();
  for (const [id, encoded] of Object.entries(encodedKeys)) {
    if (!/^[A-Za-z0-9_-]+$/.test(id) || typeof encoded !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(encoded)) {
      throw new Error('Invalid encryption key configuration');
    }
    const key = Buffer.from(encoded, 'base64url');
    if (key.length !== 32 || key.toString('base64url') !== encoded) {
      throw new Error('Invalid encryption key configuration');
    }
    keys.set(id, key);
  }
  if (!keys.has(currentKeyId)) throw new Error('Current encryption key is unavailable');

  function associatedData(userId, keyId) {
    if (typeof userId !== 'string' || !userId) throw new Error('User ID is required');
    return Buffer.from(JSON.stringify(['money-mode-refresh-token', 1, keyId, userId]));
  }

  return {
    encrypt(token, userId) {
      if (typeof token !== 'string' || !token) throw new Error('Token is required');
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', keys.get(currentKeyId), nonce);
      cipher.setAAD(associatedData(userId, currentKeyId));
      const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
      return {
        version: 1,
        keyId: currentKeyId,
        nonce: nonce.toString('base64url'),
        ciphertext: ciphertext.toString('base64url'),
        tag: cipher.getAuthTag().toString('base64url')
      };
    },
    decrypt(record, userId) {
      if (!record || record.version !== 1 || !keys.has(record.keyId) || typeof record.nonce !== 'string' || typeof record.ciphertext !== 'string' || typeof record.tag !== 'string') {
        throw new Error('Invalid encrypted token');
      }
      const nonce = Buffer.from(record.nonce, 'base64url');
      const tag = Buffer.from(record.tag, 'base64url');
      const ciphertext = Buffer.from(record.ciphertext, 'base64url');
      if (nonce.length !== 12 || tag.length !== 16 || !ciphertext.length || nonce.toString('base64url') !== record.nonce || tag.toString('base64url') !== record.tag || ciphertext.toString('base64url') !== record.ciphertext) {
        throw new Error('Invalid encrypted token');
      }
      const decipher = createDecipheriv('aes-256-gcm', keys.get(record.keyId), nonce);
      decipher.setAAD(associatedData(userId, record.keyId));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    }
  };
}

module.exports = { createTokenCipher };