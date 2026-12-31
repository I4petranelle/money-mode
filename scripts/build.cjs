const { copyFileSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..');
mkdirSync(join(root, 'public'), { recursive: true });
const html = readFileSync(join(root, 'money-mode.html'), 'utf8');
const environment = process.env.VERCEL_ENV === 'production' ? 'production' : 'preview';
writeFileSync(join(root, 'public', 'money-mode.html'), html.replace('data-deployment="preview"', `data-deployment="${environment}"`));
copyFileSync(join(root, 'assets', 'money-mode-icon.png'), join(root, 'public', 'money-mode-icon.png'));
copyFileSync(join(root, 'assets', 'republic-bank-logo.jpg'), join(root, 'public', 'republic-bank-logo.jpg'));
copyFileSync(join(root, 'assets', 'inbalance-icon.svg'), join(root, 'public', 'inbalance-icon.svg'));
copyFileSync(join(root, 'assets', 'inbalance-icon-180.png'), join(root, 'public', 'inbalance-icon-180.png'));
copyFileSync(join(root, 'assets', 'inbalance-icon-192.png'), join(root, 'public', 'inbalance-icon-192.png'));
copyFileSync(join(root, 'assets', 'inbalance-icon-512.png'), join(root, 'public', 'inbalance-icon-512.png'));
copyFileSync(join(root, 'assets', 'inbalance-icon-maskable-512.png'), join(root, 'public', 'inbalance-icon-maskable-512.png'));
copyFileSync(join(root, 'assets', 'manifest.webmanifest'), join(root, 'public', 'manifest.webmanifest'));
copyFileSync(join(root, 'admin.html'), join(root, 'public', 'admin.html'));
copyFileSync(join(root, 'trip-budget.html'), join(root, 'public', 'trip-budget.html'));
