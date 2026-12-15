const { createSpreadsheet } = require('./google-sheets.cjs');

function createSheetProvisioner({ store, cipher, makeSheets }) {
  return async function provision(subject) {
    const claim = await store.claimProvision(subject);
    if (!claim) {
      const status = await store.getProvisionStatus(subject);
      if (!status) throw new Error('Connection not found');
      if (status.provisioning_status === 'ready' && status.spreadsheet_id) {
        return { status: 'ready', spreadsheetId: status.spreadsheet_id };
      }
      return { status: status.provisioning_status };
    }
    try {
      const refreshToken = cipher.decrypt(claim.encrypted_refresh_token, subject);
      const sheets = makeSheets(refreshToken);
      const { spreadsheetId } = await createSpreadsheet(sheets);
      await store.completeProvision(subject, spreadsheetId);
      return { status: 'ready', spreadsheetId };
    } catch (error) {
      await store.markProvisionUncertain(subject).catch(() => {});
      throw error;
    }
  };
}

module.exports = { createSheetProvisioner };