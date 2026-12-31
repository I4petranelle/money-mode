# Google Sheets setup

The app has Google OAuth, spreadsheet provisioning, record reading, and
financial-record write routes. The local demo still uses sample data. Live
Google and PostgreSQL validation has not been completed, so do not use real
financial data until the release checks below have passed.

## Google Cloud

1. Create a Google Cloud project and enable the Google Sheets and Google Drive APIs.
2. Configure the OAuth consent screen and create a Web application OAuth client.
   Update the Google consent screen's app name to InBalance separately; existing
   spreadsheet names and Google connection records are not renamed automatically.
   Use `info@gopetranelle.com` as the app's support contact.
3. In the OAuth client's **Authorized redirect URIs**, add the exact callback
   URL for each environment. The current app URL is
   `https://money-mode-five.vercel.app`, so its callback is
   `https://money-mode-five.vercel.app/api/auth/callback`. Add pilot accounts
   as test users if required.
4. In **Google Auth Platform > Data Access**, add
   `https://www.googleapis.com/auth/drive.file`. The app also requests the
   OpenID Connect scopes `openid`, `email`, and `profile` during sign-in. Do not
   add the broader Drive scope; `drive.file` lets the app create and access only
   files it uses rather than requesting access to the user's entire Drive.
5. Complete any Google OAuth verification and publishing steps needed for the
   pilot. Google testing-mode refresh tokens can expire after seven days.

The public homepage is `https://money-mode-five.vercel.app`; the app is at
`https://money-mode-five.vercel.app/app`, the privacy notice is at
`https://money-mode-five.vercel.app/privacy`, and Terms of Use are at
`https://money-mode-five.vercel.app/terms`. The Vercel URL is
suitable for hosting and testing. Google OAuth brand verification requires
ownership verification of authorized domains. The `vercel.app` domain is shared
and is not owned by this project, so it cannot be submitted as an owned
production domain. A custom domain is needed before completing Google brand
verification for a public production app.

## Connection metadata

Provision separate managed PostgreSQL instances for staging and production.
Check the provider's cost, region, access controls, retention and backup settings
before provisioning. Apply `server/schema.sql` to each instance using an
authorized database administrator. The schema contains connection metadata,
encrypted refresh tokens, short-lived OAuth attempts and sessions. User-specific
financial records stay in Google Sheets. A separate shared trip budget is stored
in Neon for the public trip page; it is group-planning data, not an account's
personal budget.

Preview builds do not run database migrations or trip-budget seeds unless the
one-time preview schema flag is explicitly set. The staging schema must already be compatible with
the app; any schema changes require a separate, reviewed database operation.
Production builds apply the schema and initialize a missing trip budget using
only `DATABASE_URL`; a failed migration or initialization stops the deployment.
Existing trip settings and items are preserved, even if seed markers are missing;
any changes to an existing trip require a separately reviewed operation.

The connection record also stores the timestamp and running count of successful
sign-ins. It does not store an email address or name, and it does not retain a
per-login event history. A verified Google email is encrypted in the session for
trip roster matching; existing sessions must sign in again to show the trip.
Apply the schema before serving this change;
existing connections start at zero and are counted on their next successful
sign-in. The privacy notice version was updated, so existing users will be asked
to acknowledge it again before viewing or changing financial records. Deleting
an InBalance account also deletes its login count and last-login timestamp.

The private `/admin` view requires an authenticated session created from a
verified Google email in the server-only `MONEY_MODE_ADMIN_EMAILS` environment
variable. Add only trusted admin addresses, comma-separated, separately for
Preview and Production. Admin access is set on sign-in, so an admin must sign
out and sign in again after the allowlist changes. If the variable is empty,
all accounts are denied admin access.

The public `/trip-budget` page shows the Florida and Royal Caribbean 2027 group
estimate without requiring an InBalance account. Admins signed in with an
allowlisted Google account can change the traveler count, exchange rate,
contingency, budget items, and departure flight airline, cities, date and time
from that page. Flight edits update the countdown without rewriting budget
items. Apply the schema before serving this change to add the flight fields
without changing existing trip details. The initial estimate is seeded
once from the supplied trip plan; future deployments do not restore items that
an admin deletes. Only signed-in users whose verified Google email is on the
traveler list see its link and flight countdown on their dashboard. The trip page
itself remains public and can be shared directly.

Calendar dates are stored and exchanged in ISO format and displayed with month
names. Native date pickers may follow the user's device format. Free-form trip
item labels that cannot be interpreted unambiguously remain as entered. Republic
Bank statement dates are interpreted according to that bank's statement format.

To review aggregate sign-ins from a restricted database console:

```sql
SELECT
  COUNT(*) FILTER (WHERE last_login_at >= NOW() - INTERVAL '24 hours') AS accounts_logged_in_24h,
  COALESCE(SUM(login_count), 0) AS sign_ins_for_existing_accounts
FROM google_connections;
```

To review account-level activity, use the stable opaque Google subject only in
the restricted database console. Do not put it in public analytics or logs:

```sql
SELECT google_subject AS account_reference, last_login_at, login_count
FROM google_connections
WHERE last_login_at IS NOT NULL
ORDER BY last_login_at DESC;
```

Set these server-side environment variables separately for each environment:

- `APP_ORIGIN`: exact HTTPS origin without a trailing slash.
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: that environment's OAuth client.
- `MONEY_MODE_DATABASE_URL`: the staging branch's PostgreSQL connection string,
  configured as a Preview-only secret. Preview refuses to use `DATABASE_URL`.
- `DATABASE_URL`: the separate production PostgreSQL connection string.
- `TOKEN_ENCRYPTION_CURRENT_KEY`: identifier of the active key, such as `v1`.
- `TOKEN_ENCRYPTION_KEYS`: JSON object mapping key identifiers to 32-byte keys
  encoded as unpadded base64url, for example `{"v1":"<key>"}`.

Generate encryption keys using a secure random generator, keep them separate
from the database, and enter secrets directly into the deployment provider's
secret settings. Never commit, log, or send secret values through chat. Keep old
keys available during key rotation until their tokens have been re-encrypted.

After profile setup, users must acknowledge the privacy notice before the app
returns or changes financial records. The connection table stores the notice
version and acknowledgment time, not the contents of the notice or financial
records. The notice is also available at `/privacy`. Apply the updated
schema before deploying the privacy flow to any environment.

The legal operator's full identity, applicable legal requirements, and notice
text still require review before launch. The privacy URL above is publicly
reachable on the current Vercel URL, but it does not satisfy Google's ownership
verification requirement for a production brand review.

## Verification and limitations

Spreadsheet creation failures can require manual review; the service deliberately
does not retry uncertain creation attempts. No live Google or PostgreSQL tests
have been performed.

Before release, verify OAuth and spreadsheet creation with two separate accounts,
token refresh and revoked access, deleted spreadsheets, concurrent changes,
export and deletion, and that no financial records are written to PostgreSQL or
logs. A readable Google Sheet accessed by the server can be accessed by an
infrastructure operator with sufficient privileges; encrypted refresh tokens alone
do not prevent that access.
