const republicBank = require('../profiles/republic-bank-tt.cjs');

const profiles = [republicBank];

function detectBank(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  return profiles.find(profile => profile.identify(text)) || null;
}

module.exports = { detectBank, profiles };
