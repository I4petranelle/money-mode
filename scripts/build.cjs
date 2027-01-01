const { copyFileSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { generateSocialImages } = require('./social-images.cjs');

const root = join(__dirname, '..');
mkdirSync(join(root, 'public'), { recursive: true });
const html = readFileSync(join(root, 'money-mode.html'), 'utf8');
const environment = process.env.VERCEL_ENV === 'production' ? 'production' : 'preview';
const appHtml = html.replace('data-deployment="preview"', `data-deployment="${environment}"`);
const metadataPattern = /<!-- page metadata -->[\s\S]*?<!-- end page metadata -->/;
if (!metadataPattern.test(appHtml)) throw new Error('App metadata markers are missing.');
const privacyMetadata = `<!-- page metadata -->
<title>Privacy Notice | InBalance</title>
<meta name="description" content="Learn how InBalance handles your financial information and account data.">
<link rel="canonical" href="https://money-mode-five.vercel.app/privacy">
<meta property="og:type" content="website">
<meta property="og:title" content="Privacy Notice | InBalance">
<meta property="og:description" content="Learn how InBalance handles your financial information and account data.">
<meta property="og:url" content="https://money-mode-five.vercel.app/privacy">
<meta property="og:image" content="https://money-mode-five.vercel.app/social-privacy.png">
<meta property="og:image:alt" content="InBalance privacy notice">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<!-- end page metadata -->`;
writeFileSync(join(root, 'public', 'money-mode.html'), appHtml);
writeFileSync(join(root, 'public', 'privacy.html'), appHtml.replace(metadataPattern, privacyMetadata));
generateSocialImages(join(root, 'public'));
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
