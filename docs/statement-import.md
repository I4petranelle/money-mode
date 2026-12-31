# Bank statement import

## Status and scope

The importer accepts text-based PDF statements and currently recognizes only the Republic Bank Limited Trinidad & Tobago profile. Statement layouts can vary, so review and reconciliation remain required. Its automated fixture is synthetic and sanitized; it does not contain a customer statement or account identifiers. Scanned/image-only PDFs are rejected with an OCR-not-supported message. OCR and other bank profiles are not implemented.

The upload limit is 3,500,000 bytes (3.5 MB), 50 pages, 500 extracted transactions, and 500,000 extracted text characters. This leaves headroom below Vercel's default 4.5 MB Function request-body limit. The API requires a `.pdf` filename, `application/pdf` request content type, and a valid PDF signature/structure.

The parser uses Mozilla's `pdfjs-dist` 5.4.624 (Node.js 22.3+ compatible) and `@napi-rs/canvas` for its Node.js graphics primitives. The PDF.js worker is explicitly included for serverless deployments. The normal static build does not measure the deployed serverless function bundle.

The 3.5 MB application limit is enforced in the browser and server, keeping uploaded PDF bodies below Vercel's default request-body limit without requiring large-request-body platform configuration.

## Request flow

1. `POST /api/statement-import/upload` sends the PDF as the raw request body. The API authenticates the existing application session, checks the exact application origin and privacy acknowledgment, reads the PDF in memory, extracts its text, detects the bank, normalizes transactions, fetches FX rates if needed, checks duplicates, and validates balances.
2. The response includes a review model and an opaque encrypted review token. The token is AES-GCM encrypted with the existing key ring and bound to the authenticated Google subject. It expires after 15 minutes. Its encrypted payload contains only the parsed review model, not the PDF or the full extracted text.
3. `POST /api/statement-import/review` accepts the token and current user edits, then rechecks duplicates against the current Sheet data and recomputes validation and converted amounts.
4. `POST /api/statement-import/prepare` reserves the import after explicit confirmation. `POST /api/statement-import/approve` validates the edited fields again, blocks unresolved statement errors and unresolved duplicates, and saves the selected rows in chunks of 100 within one atomic Google Sheets batch request. When importing without individual review, the user explicitly accepts the risk and duplicate warnings cannot be overridden. Approval checks that duplicate results match those shown before confirmation. The writer retains its profile-currency check, write lock, request-ID idempotency, and read-back confirmation.
5. The browser reads `/api/records` after approval to confirm saved IDs and refresh the existing Transactions page.

The importer does not store PDFs, extracted statement text, or review payloads in PostgreSQL, Google Sheets, public directories, logs, or analytics. During an import, PostgreSQL temporarily stores only its random ID, random transaction IDs, phase, and start time alongside the existing account connection; these are cleared after recovery or completion. Stateless encrypted tokens avoid relying on a particular Vercel function instance. The browser keeps the token only in page memory; refreshing or leaving the review requires a new upload. Server requests use `Cache-Control: no-store`; responses and failures do not include statement contents. Review tokens are user-bound and rejected after expiry. Sensitive statement content is never sent to an AI service.

An interrupted batch is checked against the Sheet when the account opens or the user selects **Check again**. A confirmed batch is released immediately. If no rows are found after an uncertain send, recovery waits five minutes before allowing another write; this exceeds the import function's 60-second limit plus the Sheets API's 180-second processing limit. A partial result remains blocked for support review instead of being retried automatically.

There is no application-specific rate limiter in the existing API infrastructure. Request size, page, text, and transaction limits are enforced; deployment-level rate limiting should be enabled before broad release.

## Republic Bank profile

The profile recognizes Republic Bank branding and extracts the statement date and period, currency, statement number when present, opening and closing balances, credit/debit totals, transaction dates, descriptions, amounts, running balances, and numeric cheque/reference fields where discernible. It handles DD/MM/YYYY and DD/MM dates, the date under a periodic statement heading, dated beginning/ending balance summaries, year-crossing periods, unsigned transactions classified by balance movement, separate debit/credit columns, common thousands/decimal separators, and descriptions wrapped across lines. Users can enter or correct the statement date during review; the importer does not infer it from the balance date.

When the bank name is an image rather than selectable text, the user can explicitly select Republic Bank before upload. This does not perform OCR or certify the layout: extracted transactions are flagged, and reconciliation still blocks approval when statement values do not match. The user can review them or explicitly accept the risks of importing eligible transactions without individual review.

Balances and amounts are represented as integer minor units. The validator requires the statement summary fields, checks `opening + credits - debits = closing`, transaction totals, transaction dates/currency, and every running balance. It does not repair inconsistent values. Unclear direction, missing information, or failed reconciliation is surfaced for review and blocks approval until resolved.

Categories are suggestions from categories already present in the application. Unknown or ambiguous descriptions default to the existing `Other` or `Other income` category and require review; transfers/deposits are not automatically treated as salary. Categories and transaction values remain editable.

After upload, users can review transactions or import eligible transactions without reviewing each one. The latter requires an in-app summary confirmation and excludes duplicate warnings and transactions needing information; it does not mark transactions as individually reviewed or override duplicates. On small screens, the review shows transactions in pages of 20 with expandable details. Select all applies across pages, and edits and selections remain when changing pages. The flagged count includes all pages, whether selected or not. Selecting transactions does not itself mark them reviewed: a single final confirmation acknowledges review of selected rows. Exact duplicates also require their separate explicit override.

## Currency conversion

The importer reads the profile currency from the existing Sheet. Matching currencies are not converted, and the review hides the exchange-rate column. For USD/TTD differences, it requests historical daily reference rates from [Frankfurter](https://frankfurter.dev/) in one date-range request per currency pair. Requests include only currencies and dates, not statement or transaction text. The provider aggregates reference rates from central banks and other official sources; it is not the bank's settlement rate or a guarantee of the rate applied to a card or transfer.

For non-publication days, the latest available rate on or before the transaction date is used only when it is no more than seven days old. Automatic conversion is limited to statement periods of 366 days or less. Missing, invalid, stale, or unavailable rates and wider periods are shown for manual review; there is no 1:1 fallback. Conversion uses integer arithmetic with rounded minor units. The exact rate string, published rate date, and source are frozen inside the encrypted 15-minute review token. FX metadata is temporary and is not written to the existing Google Sheets schema. The profile currency is rechecked at review and approval so a change after upload cannot reinterpret frozen amounts.

## Duplicate detection and validation

Exact matches compare date, converted profile-currency amount, currency, type/direction, and normalized description; a bank reference is used for statement-internal matching when available. Similar descriptions with matching date, amount, and direction are warnings only. Equal amounts on the same day without matching descriptions are not enough to mark duplicates. Exact duplicates start unselected; importing one requires an explicit override. A user can exclude any row.

There is no persisted statement fingerprint, so the importer cannot independently identify a re-upload of a statement whose individual rows have since been edited or removed. Existing transactions and duplicates within the current uploaded statement are checked.

## Adding a bank profile

Add a profile under `server/statement-import/profiles/` with an `identify(text)` function and a `parseStatementText(text)` function returning the normalized statement shape. Register it in `server/statement-import/engine/bank-detector.cjs`. Keep bank-specific layout and direction rules in the profile; keep PDF extraction, normalization, currency conversion, duplicate detection, and validation bank-independent. Add sanitized synthetic tests for layout variations, wrapped descriptions, dates, amount columns, and balance movement. Do not commit original statements or identifying data.

## Tests

The synthetic PDF and importer workflow/security coverage live in `tests/statement-import.test.cjs` and `tests/http-statement-import.test.cjs`. Run the full suite with `npm test` and the build with `npm run build`. Preview builds change the database only when explicitly passed `MONEY_MODE_APPLY_PREVIEW_SCHEMA=1`; confirm the preview database is separate from production before using this one-time build flag. Production builds apply their database schema and seed steps.
