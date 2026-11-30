'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_API_URL = 'https://traffic-light-system-automation-1.onrender.com';
const configuredApiUrl = new URL(process.env.API_URL || DEFAULT_API_URL);

if (
  configuredApiUrl.protocol !== 'https:' ||
  configuredApiUrl.username ||
  configuredApiUrl.password ||
  configuredApiUrl.pathname !== '/' ||
  configuredApiUrl.search ||
  configuredApiUrl.hash
) {
  throw new Error('API_URL must be an HTTPS origin without credentials, path, query, or fragment.');
}

const frontendDirectory = path.join(__dirname, '..', 'frontend');
const outputDirectory = path.join(__dirname, '..', 'dist');
const publicFiles = ['index.html', 'app.js', 'style.css'];

fs.rmSync(outputDirectory, { recursive: true, force: true });
fs.mkdirSync(outputDirectory, { recursive: true });

for (const file of publicFiles) {
  fs.copyFileSync(path.join(frontendDirectory, file), path.join(outputDirectory, file));
}

fs.writeFileSync(
  path.join(outputDirectory, 'config.js'),
  `window.__APP_CONFIG__ = ${JSON.stringify({ API_URL: configuredApiUrl.origin })};\n`,
  'utf8'
);
