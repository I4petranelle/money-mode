const assert = require('node:assert/strict');
const test = require('node:test');
const { createAdminHandler } = require('../server/http-admin.cjs');

function response() {
  return { headers: {}, setHeader(name, value) { this.headers[name] = value; }, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}

test('admin sign-in activity is denied without a session or admin role', async () => {
  let reads = 0;
  const handler = createAdminHandler({ auth: { getSession: async token => token === 'admin' ? { is_admin: true } : token === 'member' ? { is_admin: false } : null }, getLoginStats: async () => { reads++; return {}; }, tripBudgetStore: { async listTravelers() { return []; } }, origin: 'https://staging.example' });
  const anonymous = response(); await handler({ method: 'GET', headers: {} }, anonymous);
  const member = response(); await handler({ method: 'GET', headers: { cookie: '__Host-mm_session=member' } }, member);
  assert.equal(anonymous.statusCode, 401); assert.equal(member.statusCode, 403); assert.equal(reads, 0);
  assert.equal(member.headers['Cache-Control'], 'no-store'); assert.equal(member.headers['X-Robots-Tag'], 'noindex, nofollow');
});

test('admin view returns aggregate stats and pseudonymous account references only', async () => {
  const handler = createAdminHandler({ auth: { getSession: async () => ({ is_admin: true }) }, getLoginStats: async () => ({ summary: { connected_accounts: 2, accounts_logged_in_24h: 1, sign_ins_for_existing_accounts: '5' }, accounts: [{ google_subject: 'sensitive-google-subject', last_login_at: '2026-12-23T18:00:00.000Z', login_count: '3' }] }), tripBudgetStore: { async listTravelers() { return [{ email: 'guest@example.com', created_at: '2026-12-24T10:00:00.000Z' }]; } }, origin: 'https://staging.example' });
  const res = response(); await handler({ method: 'GET', headers: { cookie: '__Host-mm_session=admin' } }, res);
  assert.equal(res.statusCode, 200); assert.equal(res.body.accounts[0].accountReference.length, 12);
  assert.equal(JSON.stringify(res.body).includes('sensitive-google-subject'), false);
  assert.equal(res.body.accounts[0].loginCount, '3');
  assert.deepEqual(res.body.travelers.map(traveler => traveler.email), ['guest@example.com']);
});
