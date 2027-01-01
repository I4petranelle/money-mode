const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');

if (!GlobalFonts.registerFromPath(require.resolve('pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf'), 'Social Regular') ||
    !GlobalFonts.registerFromPath(require.resolve('pdfjs-dist/standard_fonts/LiberationSans-Bold.ttf'), 'Social Bold')) {
  throw new Error('Social image fonts could not be loaded.');
}

const cards = [
  ['home', 'A clearer view', 'of your money', 'Spending, budgets, balances, and goals.'],
  ['app', 'Your finances,', 'in focus', 'Explore the InBalance app.'],
  ['privacy', 'Your information', 'and InBalance', 'Read our privacy notice.'],
  ['terms', 'Using', 'InBalance', 'Read our terms of use.'],
  ['trip', 'The shared', 'trip budget', 'Plan the adventure together.'],
  ['admin', 'InBalance', 'administration', 'For authorized administrators.']
];

function generateSocialImages(output) {
  for (const [name, first, second, caption] of cards) {
    const canvas = createCanvas(1200, 630);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f7f9fb';
    ctx.fillRect(0, 0, 1200, 630);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(32, 32, 1136, 566, 28);
    ctx.fill();
    ctx.fillStyle = '#172b3a';
    ctx.font = '33px "Social Bold"';
    ctx.fillText('In', 85, 105);
    const width = ctx.measureText('In').width;
    ctx.fillStyle = '#0757b8';
    ctx.fillText('Balance', 85 + width, 105);
    ctx.fillStyle = '#0757b8';
    ctx.font = '18px "Social Bold"';
    ctx.fillText('PERSONAL FINANCE', 85, 199);
    ctx.fillStyle = '#172b3a';
    ctx.font = '54px "Social Bold"';
    ctx.fillText(first, 85, 281);
    ctx.fillText(second, 85, 349);
    ctx.fillStyle = '#687887';
    ctx.font = '24px "Social Regular"';
    ctx.fillText(caption, 85, 413);
    ctx.fillStyle = '#edf5fb';
    ctx.beginPath();
    ctx.roundRect(765, 157, 320, 300, 24);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(807, 211, 236, 177, 14);
    ctx.fill();
    ctx.fillStyle = '#c9ddeb';
    ctx.fillRect(830, 235, 80, 8);
    ctx.fillStyle = '#edf5fb';
    ctx.fillRect(830, 267, 98, 89);
    ctx.strokeStyle = '#397fc7';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(842, 336);
    ctx.lineTo(861, 317);
    ctx.lineTo(880, 325);
    ctx.lineTo(912, 292);
    ctx.stroke();
    ctx.fillStyle = '#eaf2fb';
    ctx.fillRect(944, 267, 75, 35);
    ctx.fillStyle = '#eff8f2';
    ctx.fillRect(944, 316, 75, 35);
    ctx.fillStyle = '#687887';
    ctx.font = '18px "Social Regular"';
    ctx.fillText('INBALANCE', 85, 531);
    writeFileSync(join(output, `social-${name}.png`), canvas.toBuffer('image/png'));
  }
}

module.exports = { generateSocialImages };
