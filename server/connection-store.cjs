function createConnectionStore(pool) {
  return {
    async createAttempt({ stateHash, browserHash, nonce, codeVerifier, expiresAt }) {
      await pool.query(
        'INSERT INTO oauth_attempts (state_hash, browser_hash, nonce, code_verifier, expires_at) VALUES ($1, $2, $3, $4, $5)',
        [stateHash, browserHash, nonce, codeVerifier, expiresAt]
      );
    },
    async consumeAttempt(stateHash, browserHash) {
      const result = await pool.query(
        'DELETE FROM oauth_attempts WHERE state_hash = $1 AND browser_hash = $2 AND expires_at > NOW() RETURNING nonce, code_verifier',
        [stateHash, browserHash]
      );
      return result.rows[0] || null;
    },
    async saveConnection(subject, encryptedToken) {
      if (encryptedToken) {
        await pool.query(
          'INSERT INTO google_connections (google_subject, encrypted_refresh_token) VALUES ($1, $2) ON CONFLICT (google_subject) DO UPDATE SET encrypted_refresh_token = EXCLUDED.encrypted_refresh_token, updated_at = NOW()',
          [subject, JSON.stringify(encryptedToken)]
        );
        return;
      }
      const existing = await pool.query('SELECT google_subject FROM google_connections WHERE google_subject = $1', [subject]);
      if (!existing.rows.length) throw new Error('Google did not provide a refresh token');
    },
    async createSession(sessionHash, subject, expiresAt) {
      await pool.query('INSERT INTO user_sessions (session_hash, google_subject, expires_at) VALUES ($1, $2, $3)', [sessionHash, subject, expiresAt]);
    },
    async getSession(sessionHash) {
      const result = await pool.query('SELECT user_sessions.google_subject, google_connections.privacy_version FROM user_sessions JOIN google_connections ON google_connections.google_subject = user_sessions.google_subject WHERE user_sessions.session_hash = $1 AND user_sessions.expires_at > NOW()', [sessionHash]);
      return result.rows[0] || null;
    },
    async acceptPrivacy(subject, version) {
      const result = await pool.query('UPDATE google_connections SET privacy_version = $2, privacy_accepted_at = NOW(), updated_at = NOW() WHERE google_subject = $1 RETURNING google_subject', [subject, version]);
      if (!result.rows.length) throw new Error('Connection not found');
    },
    async deleteSession(sessionHash) {
      await pool.query('DELETE FROM user_sessions WHERE session_hash = $1', [sessionHash]);
    },
    async deleteConnection(subject) {
      const result = await pool.query('DELETE FROM google_connections WHERE google_subject = $1', [subject]);
      return result.rowCount === 1;
    },
    async getProvisionStatus(subject) {
      const result = await pool.query('SELECT provisioning_status, spreadsheet_id FROM google_connections WHERE google_subject = $1', [subject]);
      return result.rows[0] || null;
    },
    async getReadyConnection(subject) {
      const result = await pool.query("SELECT spreadsheet_id, encrypted_refresh_token FROM google_connections WHERE google_subject = $1 AND provisioning_status = 'ready' AND spreadsheet_id IS NOT NULL", [subject]);
      return result.rows[0] || null;
    },
    async claimWrite(subject) {
      const result = await pool.query("UPDATE google_connections SET write_status = 'in_progress', updated_at = NOW() WHERE google_subject = $1 AND provisioning_status = 'ready' AND write_status = 'ready' AND spreadsheet_id IS NOT NULL RETURNING spreadsheet_id, encrypted_refresh_token", [subject]);
      return result.rows[0] || null;
    },
    async finishWrite(subject) {
      const result = await pool.query("UPDATE google_connections SET write_status = 'ready', updated_at = NOW() WHERE google_subject = $1 AND write_status = 'in_progress'", [subject]);
      if (result.rowCount !== 1) throw new Error('Spreadsheet write could not be finalized');
    },
    async markWriteUncertain(subject) {
      await pool.query("UPDATE google_connections SET write_status = 'needs_review', updated_at = NOW() WHERE google_subject = $1 AND write_status = 'in_progress'", [subject]);
    },
    async claimProvision(subject) {
      const result = await pool.query("UPDATE google_connections SET provisioning_status = 'in_progress', updated_at = NOW() WHERE google_subject = $1 AND provisioning_status = 'not_started' RETURNING encrypted_refresh_token", [subject]);
      return result.rows[0] || null;
    },
    async completeProvision(subject, spreadsheetId) {
      const result = await pool.query("UPDATE google_connections SET spreadsheet_id = $2, provisioning_status = 'ready', updated_at = NOW() WHERE google_subject = $1 AND provisioning_status = 'in_progress'", [subject, spreadsheetId]);
      if (result.rowCount !== 1) throw new Error('Spreadsheet connection could not be finalized');
    },
    async markProvisionUncertain(subject) {
      await pool.query("UPDATE google_connections SET provisioning_status = 'needs_review', updated_at = NOW() WHERE google_subject = $1 AND provisioning_status = 'in_progress'", [subject]);
    }
  };
}

module.exports = { createConnectionStore };
