const SUPPORTED_CURRENCIES = new Set(['TTD', 'USD']);

function parseMinorUnits(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  let text = String(value).trim().replace(/\s/g, '').replace(/^(?:TTD|USD|\$)/i, '').replace(/(?:TTD|USD|\$)$/i, '');
  if (!text) return null;
  const negative = text.startsWith('-') || (text.startsWith('(') && text.endsWith(')'));
  text = text.replace(/[()+-]/g, '');
  if (!/^\d[\d.,]*$/.test(text)) return null;
  const comma = text.lastIndexOf(','), dot = text.lastIndexOf('.');
  let decimal = '';
  if (comma >= 0 && dot >= 0) {
    const decimalAt = Math.max(comma, dot);
    decimal = text.slice(decimalAt + 1);
    const integer = text.slice(0, decimalAt), groupingSeparator = comma > dot ? '.' : ',';
    const validGrouping = new RegExp('^\\d{1,3}(?:' + (groupingSeparator === '.' ? '\\.' : ',') + '\\d{3})+$');
    if (decimal.length < 1 || decimal.length > 2 || (integer.includes(groupingSeparator) && !validGrouping.test(integer))) return null;
    text = integer.replace(/[.,]/g, '') + '.' + decimal;
  } else if (comma >= 0 || dot >= 0) {
    const separator = comma >= 0 ? ',' : '.';
    const parts = text.split(separator);
    const tail = parts[parts.length - 1];
    if (parts.length === 2 && tail.length <= 2) {
      text = parts[0] + '.' + tail;
    } else if (new RegExp('^\\d{1,3}(?:' + (separator === '.' ? '\\.' : ',') + '\\d{3})+$').test(text)) {
      text = parts.join('');
    } else return null;
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  const minor = BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2));
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(minor) * (negative ? -1 : 1);
}

function parseCalendarDate(value, yearHint) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  let year, month, day;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (match) [, year, month, day] = match;
  else {
    match = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(text);
    if (!match) return null;
    [, day, month] = match;
    year = match[3] || yearHint;
    if (!year) return null;
    if (String(year).length === 2) year = Number(year) >= 70 ? '19' + year : '20' + year;
  }
  const iso = String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
  const date = new Date(iso + 'T00:00:00.000Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

function minorUnitsToDecimal(value) {
  if (!Number.isSafeInteger(value)) throw new TypeError('Expected safe integer minor units');
  return (value < 0 ? '-' : '') + String(Math.floor(Math.abs(value) / 100)) + '.' + String(Math.abs(value) % 100).padStart(2, '0');
}

module.exports = { SUPPORTED_CURRENCIES, parseMinorUnits, parseCalendarDate, minorUnitsToDecimal };
