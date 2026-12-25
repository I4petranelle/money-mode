const { copyFileSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..');
mkdirSync(join(root, 'public'), { recursive: true });
const html = readFileSync(join(root, 'money-mode.html'), 'utf8');
const environment = process.env.VERCEL_ENV === 'production' ? 'production' : 'preview';
writeFileSync(join(root, 'public', 'money-mode.html'), html.replace('data-deployment="preview"', `data-deployment="${environment}"`));
copyFileSync(join(root, 'assets', 'money-mode-icon.png'), join(root, 'public', 'money-mode-icon.png'));
copyFileSync(join(root, 'assets', 'inbalance-icon.svg'), join(root, 'public', 'inbalance-icon.svg'));
copyFileSync(join(root, 'admin.html'), join(root, 'public', 'admin.html'));
copyFileSync(join(root, 'trip-budget.html'), join(root, 'public', 'trip-budget.html'));
