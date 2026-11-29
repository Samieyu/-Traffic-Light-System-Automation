const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..', '..');

function requireProjectModule(name) {
  try {
    return require(name);
  } catch {
    return require(path.join(projectRoot, 'backend', 'node_modules', name));
  }
}

requireProjectModule('dotenv').config({ path: path.join(projectRoot, '.env') });

const { Pool } = requireProjectModule('pg');
const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error('DATABASE_URL is not configured in environment variables or .env.');
}

function loadCaCertificate() {
  if (process.env.SUPABASE_CA_CERT && process.env.SUPABASE_CA_CERT.trim()) {
    return process.env.SUPABASE_CA_CERT.replace(/\\n/g, '\n');
  }

  const caPath = process.env.SUPABASE_CA_CERT_PATH
    ? path.resolve(process.env.SUPABASE_CA_CERT_PATH)
    : path.join(projectRoot, 'certs', 'supabase-ca.crt');

  if (!fs.existsSync(caPath) || fs.statSync(caPath).size === 0) {
    throw new Error('The configured Supabase CA certificate is missing or empty.');
  }

  return fs.readFileSync(caPath, 'utf8');
}

const caCert = loadCaCertificate();

let connectionUrl;
try {
  connectionUrl = new URL(connectionString);
} catch {
  throw new Error('DATABASE_URL is not a valid PostgreSQL connection URI.');
}

if (!['postgres:', 'postgresql:'].includes(connectionUrl.protocol)) {
  throw new Error('DATABASE_URL must use the postgres or postgresql protocol.');
}

for (const option of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert']) {
  connectionUrl.searchParams.delete(option);
}

const pool = new Pool({
  connectionString: connectionUrl.toString(),
  ssl: {
    ca: caCert,
    rejectUnauthorized: true
  },
  max: Number(process.env.PG_POOL_MAX) || 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

pool.on('error', error => {
  console.error('Unexpected PostgreSQL pool error', {
    code: error.code || 'CONNECTION_ERROR'
  });
});

module.exports = pool;
