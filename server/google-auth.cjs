const { createHash, randomBytes } = require('node:crypto');

const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const OAUTH_LIFETIME_MS = 10 * 60 * 1000;
const SESSION_LIFETIME_MS = 12 * 60 * 60 * 1000;

function randomToken() {
  return randomBytes(32).toString('base64url');
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('base64url');
}

function isRandomToken(token) {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
}

function createGoogleAuth({ client, clientId, store, cipher, adminEmails = new Set() }) {
  return {
    async start() {
      const state = randomToken();
      const browserToken = randomToken();
      const nonce = randomToken();
      const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
      await store.createAttempt({
        stateHash: hashToken(state),
        browserHash: hashToken(browserToken),
        nonce,
        codeVerifier,
        expiresAt: new Date(Date.now() + OAUTH_LIFETIME_MS)
      });
      const authorizationUrl = client.generateAuthUrl({
        access_type: 'offline',
        prompt: 'consent',
        scope: ['openid', 'email', 'profile', DRIVE_FILE_SCOPE],
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256'
      });
      return { authorizationUrl, browserToken };
    },
    async complete({ state, browserToken, code }) {
      if (!isRandomToken(state) || !isRandomToken(browserToken) || typeof code !== 'string' || !code || code.length > 4096) {
        throw new Error('Invalid authorization response');
      }
      const attempt = await store.consumeAttempt(hashToken(state), hashToken(browserToken));
      if (!attempt) throw new Error('Authorization attempt expired or already used');
      const { tokens } = await client.getToken({ code, codeVerifier: attempt.code_verifier });
      if (!tokens.id_token || typeof tokens.scope !== 'string' || !tokens.scope.split(' ').includes(DRIVE_FILE_SCOPE)) {
        throw new Error('Google Sheets access was not granted');
      }
      const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
      const identity = ticket.getPayload();
      if (!identity || typeof identity.sub !== 'string' || !identity.sub || identity.nonce !== attempt.nonce) {
        throw new Error('Google identity could not be verified');
      }
      const encryptedToken = tokens.refresh_token ? cipher.encrypt(tokens.refresh_token, identity.sub) : null;
      await store.saveConnection(identity.sub, encryptedToken);
      const sessionToken = randomToken();
      const expiresAt = new Date(Date.now() + SESSION_LIFETIME_MS);
      const email = typeof identity.email === 'string' ? identity.email.trim().toLowerCase() : '';
      const isAdmin = identity.email_verified === true && adminEmails.has(email);
      const sessionHash = hashToken(sessionToken);
      const encryptedEmail = identity.email_verified === true && email && email.length <= 254
        ? cipher.encrypt(email, `session-email:${identity.sub}:${sessionHash}`) : null;
      await store.createSession(sessionHash, identity.sub, expiresAt, isAdmin, encryptedEmail);
      return { sessionToken, expiresAt };
    },
    async getSession(sessionToken) {
      if (!isRandomToken(sessionToken)) return null;
      return store.getSession(hashToken(sessionToken));
    },
    async isTripTraveler(session, sessionToken) {
      if (!session.encrypted_verified_email || !isRandomToken(sessionToken)) return false;
      const email = cipher.decrypt(session.encrypted_verified_email, `session-email:${session.google_subject}:${hashToken(sessionToken)}`);
      return store.isTripTraveler(email);
    },
    async signOut(sessionToken) {
      if (isRandomToken(sessionToken)) await store.deleteSession(hashToken(sessionToken));
    }
  };
}

module.exports = { createGoogleAuth, DRIVE_FILE_SCOPE, OAUTH_LIFETIME_MS, SESSION_LIFETIME_MS };
