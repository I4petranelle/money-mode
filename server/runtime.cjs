const { OAuth2Client } = require('google-auth-library');
const { sheets } = require('@googleapis/sheets');
const { Pool } = require('pg');
const { createConnectionStore } = require('./connection-store.cjs');
const { createGoogleAuth } = require('./google-auth.cjs');
const { createSheetProvisioner } = require('./sheets-provision.cjs');
const { createProfileWriter } = require('./profile-write.cjs');
const { createTransactionWriter, createImportTransactionWriter, createImportRecovery, createTransactionMutator, TransactionConflictError } = require('./transaction-write.cjs');
const { createBudgetWriter, createBudgetMutator } = require('./budget-write.cjs');
const { createBalanceWriter, createBalanceMutator } = require('./balance-write.cjs');
const { createGoalWriter, createGoalMutator } = require('./goal-write.cjs');
const { readSpreadsheet } = require('./google-sheets.cjs');
const { createTokenCipher } = require('./token-crypto.cjs');
const { createTripBudgetStore } = require('./trip-budget-store.cjs');
const { createStatementImportService } = require('./statement-import/import-review.cjs');

let runtime;

function configurationError(code) {
  const error = new Error('Invalid runtime configuration');
  error.code = code;
  return error;
}

function loadRuntimeConfig(env) {
  const { APP_ORIGIN, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, DATABASE_URL, MONEY_MODE_DATABASE_URL, TOKEN_ENCRYPTION_KEYS, TOKEN_ENCRYPTION_CURRENT_KEY } = env;
  const databaseUrl = env.VERCEL_ENV === 'preview' ? MONEY_MODE_DATABASE_URL : DATABASE_URL;
  if (!APP_ORIGIN || !GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !databaseUrl || !TOKEN_ENCRYPTION_KEYS || !TOKEN_ENCRYPTION_CURRENT_KEY) throw configurationError('MISSING_CONFIGURATION');
  let origin;
  try { origin = new URL(APP_ORIGIN); } catch { throw configurationError('INVALID_ORIGIN'); }
  if (origin.protocol !== 'https:' || origin.origin !== APP_ORIGIN || origin.username || origin.password) throw configurationError('INVALID_ORIGIN');
  let keys;
  try { keys = JSON.parse(TOKEN_ENCRYPTION_KEYS); } catch { throw configurationError('INVALID_KEY_JSON'); }
  let cipher;
  try { cipher = createTokenCipher(keys, TOKEN_ENCRYPTION_CURRENT_KEY); } catch { throw configurationError('INVALID_KEYS'); }
  return { origin: APP_ORIGIN, clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET, databaseUrl, cipher };
}

function getRuntime() {
  if (runtime) return runtime;
  const config = loadRuntimeConfig(process.env);
  const { origin, clientId, clientSecret, databaseUrl, cipher } = config;
  const pool = new Pool({ connectionString: databaseUrl, max: 2 });
  const store = createConnectionStore(pool);
  const tripBudgetStore = createTripBudgetStore(pool);
  const client = new OAuth2Client(clientId, clientSecret, `${origin}/api/auth/callback`);
  const adminEmails = new Set((process.env.MONEY_MODE_ADMIN_EMAILS || '').split(',').map(email => email.trim().toLowerCase()).filter(Boolean));
  const auth = createGoogleAuth({ client, clientId, store, cipher, adminEmails });
  const makeSheets = refreshToken => {
    const userClient = new OAuth2Client(clientId, clientSecret);
    userClient.setCredentials({ refresh_token: refreshToken });
    return sheets({ version: 'v4', auth: userClient });
  };
  const provision = createSheetProvisioner({ store, cipher, makeSheets });
  const acceptPrivacy = (subject, version) => store.acceptPrivacy(subject, version);
  const deleteAccount = subject => store.deleteConnection(subject);
  const writeProfile = createProfileWriter({ store, cipher, makeSheets });
  const writeTransaction = createTransactionWriter({ store, cipher, makeSheets });
  const changeTransaction = createTransactionMutator({ store, cipher, makeSheets });
  const writeImportTransactions = createImportTransactionWriter({ store, cipher, makeSheets });
  const reserveImport = async (subject, importId, ids) => {
    const connection = await store.claimImportWrite(subject, importId, ids);
    if (!connection) throw new TransactionConflictError('Spreadsheet is busy or unavailable');
  };
  const statementImport = createStatementImportService({ cipher, reserveImport, writeImportTransactions });
  const writeBudget = createBudgetWriter({ store, cipher, makeSheets });
  const changeBudget = createBudgetMutator({ store, cipher, makeSheets });
  const writeBalance = createBalanceWriter({ store, cipher, makeSheets });
  const changeBalance = createBalanceMutator({ store, cipher, makeSheets });
  const writeGoal = createGoalWriter({ store, cipher, makeSheets });
  const changeGoal = createGoalMutator({ store, cipher, makeSheets });
  const readRecords = async subject => {
    const connection = await store.getReadyConnection(subject);
    if (!connection) return null;
    const token = cipher.decrypt(connection.encrypted_refresh_token, subject);
    return readSpreadsheet(makeSheets(token), connection.spreadsheet_id);
  };
  const recoverImport = createImportRecovery({ store, readRecords });
  runtime = { auth, provision, readRecords, claimStatementUpload: subject => store.claimStatementUpload(subject), getLoginStats: () => store.getLoginStats(), tripBudgetStore, acceptPrivacy, deleteAccount, writeProfile, writeTransaction, changeTransaction, writeBudget, changeBudget, writeBalance, changeBalance, writeGoal, changeGoal, statementImport, recoverImport, origin };
  return runtime;
}

module.exports = { getRuntime, loadRuntimeConfig };
