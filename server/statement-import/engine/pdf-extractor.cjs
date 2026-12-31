const { pathToFileURL } = require('node:url');

const MAX_PDF_BYTES = 3500000;
const MAX_PAGES = 50;
const MAX_EXTRACTED_CHARACTERS = 500000;

class PdfInputError extends Error {}

function groupPageItems(items) {
  const positioned = items.filter(item => item && typeof item.str === 'string' && item.str.trim()).map(item => ({
    text: item.str.trim(),
    x: Array.isArray(item.transform) ? item.transform[4] : 0,
    y: Array.isArray(item.transform) ? item.transform[5] : 0
  })).sort((first, second) => second.y - first.y || first.x - second.x);
  const lines = [];
  for (const item of positioned) {
    let line = lines.find(candidate => Math.abs(candidate.y - item.y) <= 2.5);
    if (!line) {
      line = { y: item.y, items: [] };
      lines.push(line);
    }
    line.items.push(item);
  }
  return lines.sort((first, second) => second.y - first.y).map(line => line.items.sort((first, second) => first.x - second.x).map(item => item.text).join(' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
}

async function extractPdfText(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16 || buffer.length > MAX_PDF_BYTES) throw new PdfInputError('Invalid PDF file.');
  if (!buffer.subarray(0, 8).toString('ascii').startsWith('%PDF-')) throw new PdfInputError('Invalid PDF file.');
  const canvas = require('@napi-rs/canvas');
  for (const name of ['DOMMatrix', 'ImageData', 'Path2D']) {
    if (!globalThis[name]) globalThis[name] = canvas[name];
  }
  const { getDocument, GlobalWorkerOptions, VerbosityLevel } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  GlobalWorkerOptions.workerSrc = pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')).href;
  let pdf;
  try {
    pdf = await getDocument({
      data: new Uint8Array(buffer),
      isEvalSupported: false,
      useWorkerFetch: false,
      verbosity: VerbosityLevel.ERRORS
    }).promise;
    if (!Number.isInteger(pdf.numPages) || pdf.numPages < 1 || pdf.numPages > MAX_PAGES) throw new PdfInputError('This PDF must contain between 1 and 50 pages.');
    const pages = [];
    let characterCount = 0;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent({ includeMarkedContent: false });
      const lines = groupPageItems(content.items);
      characterCount += lines.join('').replace(/\s/g, '').length;
      if (characterCount > MAX_EXTRACTED_CHARACTERS) throw new PdfInputError('This PDF contains more text than the importer can safely review.');
      pages.push(lines.join('\n'));
      page.cleanup();
    }
    const text = pages.join('\n').trim();
    if (text.replace(/[^A-Za-z0-9]/g, '').length < 20) throw new PdfInputError('This PDF contains too little selectable text. Scanned PDFs are not supported yet.');
    return { text, pageCount: pdf.numPages };
  } catch (error) {
    if (error instanceof PdfInputError) throw error;
    if (error && error.name === 'PasswordException') throw new PdfInputError('This PDF is password-protected. Upload an unlocked copy.');
    if (error && (error.name === 'InvalidPDFException' || error.name === 'FormatError')) throw new PdfInputError('The PDF could not be read. Check that it is a valid, text-based PDF.');
    throw error;
  } finally {
    if (pdf) await pdf.destroy();
  }
}

module.exports = { extractPdfText, PdfInputError, MAX_PDF_BYTES, MAX_PAGES, MAX_EXTRACTED_CHARACTERS };
