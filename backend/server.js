// ============================================================
// Traffic Light Management System — Backend (Supabase/PostgreSQL)
// ============================================================
const crypto = require('node:crypto');
const path   = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const express = require('express');
const bcrypt  = require('bcryptjs');
const jwt     = require('jsonwebtoken');
const cors    = require('cors');
const db      = require('../src/db/pool');

const app     = express();
const PORT    = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const SECRET = process.env.JWT_SECRET || (IS_PROD ? '' : 'dev-local-jwt-secret-change-me');
if (!SECRET) {
  console.error('FATAL: JWT_SECRET environment variable is required in production.');
  process.exit(1);
}

const ESP32_DEVICE_KEY = (process.env.ESP32_DEVICE_KEY || '').trim();
const ESP32_DEFAULT_DEVICE_ID = (process.env.ESP32_DEVICE_ID || 'traffic-esp32-001').trim();
const ESP32_HEARTBEAT_TIMEOUT_MS = Number(process.env.ESP32_HEARTBEAT_TIMEOUT_MS) || 30000;

const ESP32_SETTING_KEY = 'esp32_ip_address';
const ESP32_CACHE_TTL_MS = 5000;
let esp32Cache = { value: null, expiresAt: 0 };

// ---------- HELPERS ----------
function safeDbError(res, err, fallbackMessage = 'Database operation failed') {
  console.error('Database error:', { code: err?.code || 'DB_ERROR' });
  return res.status(500).json({ error: IS_PROD ? fallbackMessage : (err?.message || fallbackMessage) });
}

function validateIpv4(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /[:/?#@\s]/.test(trimmed)) return null;
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(trimmed);
  if (!match) return null;

  const octets = match.slice(1).map(part => {
    const n = Number(part);
    return String(n) === part && n >= 0 && n <= 255 ? n : -1;
  });
  if (octets.some(n => n < 0)) return null;

  const [a, b] = octets;
  if (trimmed === '0.0.0.0' || trimmed === '255.255.255.255') return null;
  if (a === 127) return null;
  if (a === 169 && b === 254) return null;
  if (a >= 224) return null;

  return trimmed;
}

function parseEnvEsp32Ip(envValue) {
  if (!envValue || typeof envValue !== 'string') return null;
  const trimmed = envValue.trim();
  if (validateIpv4(trimmed)) return trimmed;
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'http:' && (!u.port || u.port === '80') && (u.pathname === '/' || u.pathname === '')) {
      return validateIpv4(u.hostname);
    }
  } catch {
    return null;
  }
  return null;
}

function isPrivateLanIp(ip) {
  if (!ip) return false;
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

async function getEsp32Config(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && esp32Cache.value && now < esp32Cache.expiresAt) {
    return esp32Cache.value;
  }

  let config = null;
  try {
    const res = await db.query(
      'SELECT setting_value, updated_at FROM application_settings WHERE setting_key = $1 LIMIT 1',
      [ESP32_SETTING_KEY]
    );
    if (res.rows.length > 0) {
      const validIp = validateIpv4(res.rows[0].setting_value);
      if (validIp) {
        config = {
          configured: true,
          ipAddress: validIp,
          url: `http://${validIp}`,
          source: 'database',
          updatedAt: res.rows[0].updated_at,
          isPrivateLan: isPrivateLanIp(validIp)
        };
      }
    }
  } catch (err) {
    console.error('Failed to read ESP32 setting from database:', { code: err?.code || 'DB_ERROR' });
  }

  if (!config) {
    const envIp = parseEnvEsp32Ip(process.env.ESP32_URL);
    if (envIp) {
      config = {
        configured: true,
        ipAddress: envIp,
        url: `http://${envIp}`,
        source: 'env',
        updatedAt: null,
        isPrivateLan: isPrivateLanIp(envIp)
      };
    } else {
      config = {
        configured: false,
        ipAddress: null,
        url: null,
        source: 'unconfigured',
        updatedAt: null,
        isPrivateLan: false
      };
    }
  }

  esp32Cache = { value: config, expiresAt: now + ESP32_CACHE_TTL_MS };
  return config;
}

function invalidateEsp32Cache(nextConfig = null) {
  if (nextConfig) {
    esp32Cache = { value: nextConfig, expiresAt: Date.now() + ESP32_CACHE_TTL_MS };
  } else {
    esp32Cache = { value: null, expiresAt: 0 };
  }
}

function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function deviceAuth(req, res, next) {
  if (!ESP32_DEVICE_KEY) {
    return res.status(503).json({ error: 'Device authentication not configured' });
  }
  const provided = req.get('X-Device-Key') || '';
  if (!timingSafeEqualStr(provided, ESP32_DEVICE_KEY)) {
    return res.status(401).json({ error: 'Unauthorized device' });
  }
  next();
}

async function getCloudDeviceSnapshot(deviceId = ESP32_DEFAULT_DEVICE_ID) {
  const [statusRes, pendingRes, lastCmdRes] = await Promise.all([
    db.query(
      'SELECT device_id, local_ip, wifi_connected, mode, phase, countdown, last_seen_at, updated_at FROM device_status WHERE device_id = $1 LIMIT 1',
      [deviceId]
    ),
    db.query(
      "SELECT COUNT(*)::int AS c FROM esp32_commands WHERE device_id = $1 AND status = 'pending'",
      [deviceId]
    ),
    db.query(
      'SELECT id, command_type, payload, status, created_at, acked_at, error_message FROM esp32_commands WHERE device_id = $1 ORDER BY id DESC LIMIT 1',
      [deviceId]
    )
  ]);

  const row = statusRes.rows[0] || null;
  const lastSeenMs = row?.last_seen_at ? new Date(row.last_seen_at).getTime() : 0;
  const online = Boolean(row && (Date.now() - lastSeenMs) <= ESP32_HEARTBEAT_TIMEOUT_MS);

  return {
    deviceId,
    online,
    localIp: row?.local_ip || null,
    wifiConnected: row ? Boolean(row.wifi_connected) : false,
    mode: row?.mode || null,
    phase: row?.phase ?? null,
    countdown: row?.countdown ?? null,
    lastSeenAt: row?.last_seen_at || null,
    heartbeatTimeoutMs: ESP32_HEARTBEAT_TIMEOUT_MS,
    pendingCommands: pendingRes.rows[0]?.c || 0,
    lastCommand: lastCmdRes.rows[0] || null
  };
}

async function queueEsp32Command(commandType, payload, deviceId = ESP32_DEFAULT_DEVICE_ID) {
  const res = await db.query(
    `INSERT INTO esp32_commands (device_id, command_type, payload, status)
     VALUES ($1, $2, $3::jsonb, 'pending')
     RETURNING id, device_id, command_type, payload, status, created_at`,
    [deviceId, commandType, JSON.stringify(payload)]
  );
  return res.rows[0];
}

// ---------- DATABASE SEEDING ----------
async function seedDefaultAccounts() {
  const results = await db.query("SELECT 1 FROM users WHERE role='admin' LIMIT 1");
  if (results.rows.length === 0) {
    const hashAdmin = bcrypt.hashSync('admin123', 10);
    await db.query(
      'INSERT INTO users (username, password, fullname, role, active) VALUES ($1, $2, $3, $4, 1)',
      ['admin', hashAdmin, 'System Administrator', 'admin']
    );

    const interRes = await db.query(
      'INSERT INTO intersections (name, location) VALUES ($1, $2) RETURNING id',
      ['Main Junction', 'Hosanna Town Center']
    );
    if (interRes.rows.length > 0) {
      const interId = interRes.rows[0].id;
      await db.query('INSERT INTO config (intersection_id) VALUES ($1)', [interId]);

      const hashPolice = bcrypt.hashSync('police123', 10);
      await db.query(
        'INSERT INTO users (username, password, fullname, role, active, intersection_id) VALUES ($1, $2, $3, $4, 1, $5)',
        ['police1', hashPolice, 'Officer Dawit', 'police', interId]
      );
    }
  }
}

// ---------- MIDDLEWARE ----------
const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000'
];
const normalizeOrigin = (value) => String(value || '').trim().replace(/\/+$/, '');
const envOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map(normalizeOrigin)
  .filter(Boolean);
const frontendUrl = normalizeOrigin(process.env.FRONTEND_URL || '');
const allowedOrigins = new Set([
  ...DEFAULT_ALLOWED_ORIGINS,
  ...envOrigins,
  ...(frontendUrl ? [frontendUrl] : [])
]);

const corsOptions = {
  origin(origin, callback) {
    if (!origin) return callback(null, false);
    return callback(null, allowedOrigins.has(normalizeOrigin(origin)));
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Device-Key'],
  optionsSuccessStatus: 204
};
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
app.use(express.json({ limit: '32kb' }));
app.use(express.static(path.join(__dirname, '../frontend')));

function auth(roles = []) {
  return (req, res, next) => {
    const h = req.headers.authorization || '';
    const token = h.replace('Bearer ', '');
    if (!token) return res.status(401).json({ error: 'no token' });
    try {
      const payload = jwt.verify(token, SECRET);
      req.user = payload;
      if (roles.length && !roles.includes(payload.role)) {
        return res.status(403).json({ error: 'forbidden' });
      }
      next();
    } catch {
      res.status(401).json({ error: 'bad token' });
    }
  };
}

// ---------- HEALTH ----------
app.get('/health', async (req, res) => {
  try {
    await db.query('SELECT 1');
    res.status(200).json({
      status: 'ok',
      database: 'connected',
      timestamp: new Date().toISOString()
    });
  } catch {
    res.status(503).json({
      status: 'degraded',
      database: 'disconnected',
      timestamp: new Date().toISOString()
    });
  }
});

// ---------- ESP32 DEVICE CLOUD ROUTES ----------
app.post('/api/device/heartbeat', deviceAuth, async (req, res) => {
  const body = req.body || {};
  const deviceId = typeof body.device_id === 'string' ? body.device_id.trim() : '';
  if (!/^[a-zA-Z0-9_-]{3,64}$/.test(deviceId)) {
    return res.status(400).json({ error: 'Invalid device_id' });
  }

  let localIp = null;
  if (body.local_ip !== undefined && body.local_ip !== null && body.local_ip !== '') {
    localIp = validateIpv4(String(body.local_ip));
    if (!localIp) return res.status(400).json({ error: 'Invalid local_ip' });
  }

  const wifiConnected = Boolean(body.wifi_connected);
  const mode = typeof body.mode === 'string' && ['fixed', 'emergency', 'manual'].includes(body.mode)
    ? body.mode
    : null;
  const phase = Number.isInteger(body.phase) && body.phase >= 0 && body.phase <= 3 ? body.phase : null;
  const countdown = Number.isInteger(body.countdown) && body.countdown >= 0 && body.countdown <= 3600
    ? body.countdown
    : null;

  try {
    await db.query(
      `INSERT INTO device_status (device_id, local_ip, wifi_connected, mode, phase, countdown, last_seen_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())
       ON CONFLICT (device_id)
       DO UPDATE SET local_ip = COALESCE(EXCLUDED.local_ip, device_status.local_ip),
                     wifi_connected = EXCLUDED.wifi_connected,
                     mode = COALESCE(EXCLUDED.mode, device_status.mode),
                     phase = COALESCE(EXCLUDED.phase, device_status.phase),
                     countdown = COALESCE(EXCLUDED.countdown, device_status.countdown),
                     last_seen_at = NOW(),
                     updated_at = NOW()`,
      [deviceId, localIp, wifiConnected, mode, phase, countdown]
    );

    const pending = await db.query(
      `SELECT id, command_type, payload, created_at
       FROM esp32_commands
       WHERE device_id = $1 AND status = 'pending'
       ORDER BY id ASC
       LIMIT 10`,
      [deviceId]
    );

    res.json({
      ok: true,
      serverTime: new Date().toISOString(),
      commands: pending.rows
    });
  } catch (err) {
    return safeDbError(res, err, 'Failed to process device heartbeat');
  }
});

app.post('/api/device/commands/:id/ack', deviceAuth, async (req, res) => {
  const commandId = Number(req.params.id);
  if (!Number.isInteger(commandId) || commandId <= 0) {
    return res.status(400).json({ error: 'Invalid command id' });
  }

  const body = req.body || {};
  const deviceId = typeof body.device_id === 'string' ? body.device_id.trim() : '';
  if (!/^[a-zA-Z0-9_-]{3,64}$/.test(deviceId)) {
    return res.status(400).json({ error: 'Invalid device_id' });
  }

  const status = body.status;
  if (!['acked', 'failed'].includes(status)) {
    return res.status(400).json({ error: 'Invalid ack status (expected acked or failed)' });
  }

  const errorMessage = status === 'failed' && typeof body.error === 'string'
    ? body.error.trim().slice(0, 300)
    : null;

  try {
    const updated = await db.query(
      `UPDATE esp32_commands
       SET status = $1,
           acked_at = NOW(),
           error_message = $2
       WHERE id = $3 AND device_id = $4 AND status = 'pending'
       RETURNING id, device_id, command_type, status, acked_at, error_message`,
      [status, errorMessage, commandId, deviceId]
    );

    if (updated.rowCount === 0) {
      const existing = await db.query('SELECT id, device_id, status FROM esp32_commands WHERE id = $1 LIMIT 1', [commandId]);
      if (existing.rows.length === 0) {
        return res.status(404).json({ error: 'Command not found' });
      }
      if (existing.rows[0].device_id !== deviceId) {
        return res.status(403).json({ error: 'Command does not belong to this device' });
      }
      return res.status(409).json({ error: `Command already ${existing.rows[0].status}` });
    }

    res.json({ ok: true, command: updated.rows[0] });
  } catch (err) {
    return safeDbError(res, err, 'Failed to acknowledge command');
  }
});

app.get('/api/device/commands/:id', auth(['admin', 'police']), async (req, res) => {
  const commandId = Number(req.params.id);
  if (!Number.isInteger(commandId) || commandId <= 0) {
    return res.status(400).json({ error: 'Invalid command id' });
  }
  try {
    const r = await db.query(
      'SELECT id, device_id, command_type, payload, status, created_at, acked_at, error_message FROM esp32_commands WHERE id = $1 LIMIT 1',
      [commandId]
    );
    if (r.rows.length === 0) return res.status(404).json({ error: 'Command not found' });
    res.json(r.rows[0]);
  } catch (err) {
    return safeDbError(res, err, 'Failed to fetch command status');
  }
});

// ---------- ESP32 SETTINGS ----------
app.get('/api/settings/esp32', auth(['admin', 'police']), async (req, res) => {
  try {
    const [cfg, cloud] = await Promise.all([
      getEsp32Config(),
      getCloudDeviceSnapshot()
    ]);

    res.json({
      configured: cfg.configured,
      ipAddress: cfg.ipAddress,
      url: cfg.url,
      source: cfg.source,
      updatedAt: cfg.updatedAt,
      isPrivateLan: cfg.isPrivateLan,
      deviceId: cloud.deviceId,
      online: cloud.online,
      localIp: cloud.localIp,
      wifiConnected: cloud.wifiConnected,
      mode: cloud.mode,
      phase: cloud.phase,
      countdown: cloud.countdown,
      lastSeenAt: cloud.lastSeenAt,
      lastConnectedAt: cloud.lastSeenAt,
      heartbeatTimeoutMs: cloud.heartbeatTimeoutMs,
      pendingCommands: cloud.pendingCommands,
      lastCommand: cloud.lastCommand,
      networkNote: cfg.isPrivateLan
        ? 'Private LAN IPv4 saved for local reference. Cloud control uses ESP32-initiated HTTPS heartbeats and command polling.'
        : null
    });
  } catch (err) {
    return safeDbError(res, err, 'Failed to load ESP32 settings');
  }
});

app.put('/api/settings/esp32', auth(['admin']), async (req, res) => {
  const validIp = validateIpv4(req.body?.ipAddress);
  if (!validIp) {
    return res.status(400).json({
      error: 'Invalid IPv4 address. Enter a valid unicast IPv4 address such as 192.168.1.100 without http:// or ports.'
    });
  }

  try {
    const result = await db.query(
      `INSERT INTO application_settings (setting_key, setting_value, updated_at, updated_by)
       VALUES ($1, $2, NOW(), $3)
       ON CONFLICT (setting_key)
       DO UPDATE SET setting_value = EXCLUDED.setting_value,
                     updated_at = NOW(),
                     updated_by = EXCLUDED.updated_by
       RETURNING setting_value, updated_at`,
      [ESP32_SETTING_KEY, validIp, req.user.id]
    );

    const nextConfig = {
      configured: true,
      ipAddress: result.rows[0].setting_value,
      url: `http://${result.rows[0].setting_value}`,
      source: 'database',
      updatedAt: result.rows[0].updated_at,
      isPrivateLan: isPrivateLanIp(result.rows[0].setting_value)
    };
    invalidateEsp32Cache(nextConfig);

    res.json({
      success: true,
      ...nextConfig,
      networkNote: nextConfig.isPrivateLan
        ? 'Private LAN IPv4 saved. Cloud status still requires an active ESP32 HTTPS heartbeat.'
        : null
    });
  } catch (err) {
    return safeDbError(res, err, 'Failed to save ESP32 settings');
  }
});

app.post('/api/settings/esp32/test', auth(['admin']), async (req, res) => {
  try {
    const [cfg, cloud] = await Promise.all([
      getEsp32Config(true),
      getCloudDeviceSnapshot()
    ]);

    return res.json({
      online: cloud.online,
      configured: cfg.configured,
      ipAddress: cfg.ipAddress,
      url: cfg.url,
      isPrivateLan: cfg.isPrivateLan,
      deviceId: cloud.deviceId,
      localIp: cloud.localIp,
      wifiConnected: cloud.wifiConnected,
      mode: cloud.mode,
      phase: cloud.phase,
      countdown: cloud.countdown,
      lastSeenAt: cloud.lastSeenAt,
      lastConnectedAt: cloud.lastSeenAt,
      lastCheckedAt: new Date().toISOString(),
      pendingCommands: cloud.pendingCommands,
      lastCommand: cloud.lastCommand,
      testedEndpoint: '/api/device/heartbeat (cloud status)',
      error: cloud.online
        ? null
        : `No authenticated ESP32 heartbeat received within the last ${Math.round(cloud.heartbeatTimeoutMs / 1000)}s.`
    });
  } catch (err) {
    return safeDbError(res, err, 'Failed to check ESP32 cloud status');
  }
});

// ---------- AUTH ----------
app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  db.query('SELECT * FROM users WHERE username=$1', [username], (err, results) => {
    if (err) return safeDbError(res, err, 'Login failed');
    const u = results.rows[0];
    if (!u) return res.status(401).json({ error: 'invalid credentials' });
    if (!u.active) return res.status(403).json({ error: 'account deactivated' });
    if (!password || !bcrypt.compareSync(password, u.password))
      return res.status(401).json({ error: 'invalid credentials' });

    const token = jwt.sign(
      { id: u.id, username: u.username, role: u.role, intersection_id: u.intersection_id },
      SECRET, { expiresIn: '8h' }
    );
    res.json({ token, role: u.role, fullname: u.fullname, intersection_id: u.intersection_id });
  });
});

// ---------- POLICE ACCOUNTS ----------
app.get('/api/police', auth(['admin']), (req, res) => {
  db.query("SELECT id,username,fullname,active,intersection_id FROM users WHERE role='police'", (err, results) => {
    if (err) return safeDbError(res, err);
    res.json(results.rows);
  });
});

app.post('/api/police', auth(['admin']), (req, res) => {
  const { username, password, fullname, intersection_id } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'missing fields' });
  db.query('INSERT INTO users (username,password,fullname,role,active,intersection_id) VALUES ($1,$2,$3,$4,1,$5)',
    [username, bcrypt.hashSync(password, 10), fullname, 'police', intersection_id], (err) => {
    if (err) return res.status(400).json({ error: IS_PROD ? 'Could not create user' : err.message });
    res.json({ success: true });
  });
});

app.put('/api/police/:id', auth(['admin']), (req, res) => {
  const { fullname, active, intersection_id } = req.body;
  db.query(`UPDATE users SET fullname=COALESCE($1,fullname), active=COALESCE($2,active),
            intersection_id=COALESCE($3,intersection_id) WHERE id=$4 AND role='police'`,
    [fullname, active, intersection_id, req.params.id], (err) => {
    if (err) return safeDbError(res, err);
    res.json({ success: true });
  });
});

app.delete('/api/police/:id', auth(['admin']), (req, res) => {
  db.query('SELECT 1 FROM incidents WHERE user_id=$1 UNION SELECT 1 FROM problems WHERE user_id=$1',
    [req.params.id], (err, results) => {
    if (err) return safeDbError(res, err);
    if (results && results.rows.length > 0) {
      db.query('UPDATE users SET active=0 WHERE id=$1', [req.params.id], (err2) => {
        if (err2) return safeDbError(res, err2);
        res.json({ success: true, deactivated: true });
      });
    } else {
      db.query("DELETE FROM users WHERE id=$1 AND role='police'", [req.params.id], (err2) => {
        if (err2) return safeDbError(res, err2);
        res.json({ success: true });
      });
    }
  });
});

// ---------- INTERSECTIONS ----------
app.get('/api/intersections', auth(['admin', 'police']), (req, res) => {
  db.query('SELECT * FROM intersections', (err, results) => {
    if (err) return safeDbError(res, err);
    res.json(results.rows);
  });
});

app.post('/api/intersections', auth(['admin']), (req, res) => {
  const { name, location } = req.body;
  db.query('INSERT INTO intersections (name,location) VALUES ($1,$2) RETURNING id', [name, location], (err, result) => {
    if (err) return safeDbError(res, err);
    const newId = result.rows[0].id;
    db.query('INSERT INTO config (intersection_id) VALUES ($1)', [newId], (err2) => {
      if (err2) return safeDbError(res, err2);
      res.json({ success: true, id: newId });
    });
  });
});

app.put('/api/intersections/:id', auth(['admin']), (req, res) => {
  const { name, location, active } = req.body;
  db.query('UPDATE intersections SET name=COALESCE($1,name), location=COALESCE($2,location), active=COALESCE($3,active) WHERE id=$4',
    [name, location, active, req.params.id], (err) => {
    if (err) return safeDbError(res, err);
    res.json({ success: true });
  });
});

// ---------- CONFIG ----------
app.get('/api/config/:id', auth(['admin', 'police']), (req, res) => {
  db.query('SELECT * FROM config WHERE intersection_id=$1', [req.params.id], (err, results) => {
    if (err) return safeDbError(res, err);
    if (results.rows.length === 0) {
      db.query('INSERT INTO config (intersection_id) VALUES ($1)', [req.params.id], (err2) => {
        if (err2) return safeDbError(res, err2);
        return res.json({ red: 30, yellow: 5, green: 30, maxEmergency: 60 });
      });
      return;
    }
    const row = results.rows[0];
    res.json({
      ...row,
      maxEmergency: row.maxEmergency ?? row.maxemergency
    });
  });
});

app.post('/api/config/:id', auth(['admin']), async (req, res) => {
  const red = Number(req.body?.red);
  const yellow = Number(req.body?.yellow);
  const green = Number(req.body?.green);
  const maxEmergency = Number(req.body?.maxEmergency);

  if (
    !Number.isInteger(red) || !Number.isInteger(yellow) ||
    !Number.isInteger(green) || !Number.isInteger(maxEmergency) ||
    red < 5 || yellow < 2 || green < 5 || maxEmergency < 5
  ) {
    return res.status(400).json({ error: 'unsafe durations' });
  }

  try {
    await db.query(
      'UPDATE config SET red=$1,yellow=$2,green=$3,maxEmergency=$4 WHERE intersection_id=$5',
      [red, yellow, green, maxEmergency, req.params.id]
    );
    const cmd = await queueEsp32Command('config', { red, yellow, green, maxEmergency });
    res.json({
      success: true,
      queued: true,
      applied: false,
      status: cmd.status,
      commandId: cmd.id
    });
  } catch (err) {
    return safeDbError(res, err, 'Failed to save configuration');
  }
});

// ---------- MONITOR & CONTROL ----------
app.get('/api/monitor/:id', auth(['admin', 'police']), async (req, res) => {
  try {
    const cloud = await getCloudDeviceSnapshot();
    res.json({
      online: cloud.online,
      deviceId: cloud.deviceId,
      localIp: cloud.localIp,
      wifiConnected: cloud.wifiConnected,
      mode: cloud.mode || '–',
      phase: cloud.phase ?? 0,
      countdown: cloud.countdown ?? '–',
      lastSeenAt: cloud.lastSeenAt,
      pendingCommands: cloud.pendingCommands,
      lastCommand: cloud.lastCommand,
      ts: cloud.lastSeenAt ? new Date(cloud.lastSeenAt).getTime() : Date.now()
    });
  } catch (err) {
    return safeDbError(res, err, 'Failed to load monitor status');
  }
});

app.post('/api/control', auth(['admin']), async (req, res) => {
  const color = typeof req.body?.color === 'string' ? req.body.color.trim().toLowerCase() : '';
  const dir = typeof req.body?.dir === 'string' ? req.body.dir.trim().toUpperCase() : null;

  if (!['red', 'yellow', 'green'].includes(color)) {
    return res.status(400).json({ error: 'Invalid color (expected red, yellow, or green)' });
  }
  if (dir !== null && !['N', 'S', 'E', 'W'].includes(dir)) {
    return res.status(400).json({ error: 'Invalid direction (expected N, S, E, or W)' });
  }
  if (!dir && color === 'green') {
    return res.status(400).json({ error: 'Direction (N, S, E, W) is required when setting green' });
  }

  try {
    const payload = dir ? { dir, color } : { color };
    const cmd = await queueEsp32Command('control', payload);
    res.json({ success: true, queued: true, status: cmd.status, commandId: cmd.id });
  } catch (err) {
    return safeDbError(res, err, 'Failed to queue control command');
  }
});

app.post('/api/mode', auth(['admin', 'police']), async (req, res) => {
  const mode = typeof req.body?.mode === 'string' ? req.body.mode.trim().toLowerCase() : '';
  const dir = typeof req.body?.dir === 'string' ? req.body.dir.trim().toUpperCase() : null;

  if (!['fixed', 'emergency', 'manual'].includes(mode)) {
    return res.status(400).json({ error: 'Invalid mode (expected fixed, emergency, or manual)' });
  }
  if (dir !== null && !['N', 'S', 'E', 'W'].includes(dir)) {
    return res.status(400).json({ error: 'Invalid direction (expected N, S, E, or W)' });
  }

  try {
    const payload = dir ? { mode, dir } : { mode };
    const cmd = await queueEsp32Command('mode', payload);
    res.json({ success: true, queued: true, status: cmd.status, commandId: cmd.id });
  } catch (err) {
    return safeDbError(res, err, 'Failed to queue mode command');
  }
});

// ---------- EMERGENCY ----------
app.post('/api/emergency/start', auth(['police']), async (req, res) => {
  const { direction, movement } = req.body || {};
  const intersectionId = req.body?.intersection_id ?? req.user.intersection_id;
  const dirMap = { North: 'N', South: 'S', East: 'E', West: 'W', N: 'N', S: 'S', E: 'E', W: 'W' };
  const dirCode = dirMap[direction];
  if (!dirCode) {
    return res.status(400).json({ error: 'Invalid emergency direction' });
  }

  try {
    const cmd = await queueEsp32Command('mode', { mode: 'emergency', dir: dirCode });
    await db.query(
      'INSERT INTO emergency_log (user_id,intersection_id,direction,movement,start_at) VALUES ($1,$2,$3,$4,NOW())',
      [req.user.id, intersectionId, direction, movement]
    );
    res.json({ success: true, queued: true, status: cmd.status, commandId: cmd.id });
  } catch (err) {
    return safeDbError(res, err, 'Failed to start emergency priority');
  }
});

app.post('/api/emergency/end', auth(['police']), async (req, res) => {
  try {
    const cmd = await queueEsp32Command('mode', { mode: 'fixed' });
    await db.query(
      'UPDATE emergency_log SET end_at=NOW() WHERE id=(SELECT MAX(id) FROM emergency_log WHERE user_id=$1)',
      [req.user.id]
    );
    res.json({ success: true, queued: true, status: cmd.status, commandId: cmd.id });
  } catch (err) {
    return safeDbError(res, err, 'Failed to end emergency priority');
  }
});

// ---------- INCIDENTS ----------
app.post('/api/incidents', auth(['police']), (req, res) => {
  const { type, severity, description } = req.body;
  const ref = 'INC-' + Date.now();
  db.query('INSERT INTO incidents (ref,type,severity,description,user_id,intersection_id) VALUES ($1,$2,$3,$4,$5,$6)',
    [ref, type, severity, description, req.user.id, req.user.intersection_id], (err) => {
      if (err) return safeDbError(res, err);
      res.json({ success: true, ref });
  });
});

app.get('/api/incidents', auth(['admin', 'police']), (req, res) => {
  const sql = req.user.role === 'admin'
    ? 'SELECT i.*,u.fullname FROM incidents i LEFT JOIN users u ON u.id=i.user_id ORDER BY i.id DESC'
    : 'SELECT * FROM incidents WHERE user_id=$1 ORDER BY id DESC';
  db.query(sql, req.user.role === 'admin' ? [] : [req.user.id], (err, results) => {
    if (err) return safeDbError(res, err);
    res.json(results.rows);
  });
});

// ---------- PROBLEMS ----------
app.post('/api/problems', auth(['police']), (req, res) => {
  const { category, details, urgency } = req.body;
  const ref = 'PRB-' + Date.now();
  db.query('INSERT INTO problems (ref,category,details,urgency,user_id,intersection_id) VALUES ($1,$2,$3,$4,$5,$6)',
    [ref, category, details, urgency, req.user.id, req.user.intersection_id], (err) => {
      if (err) return safeDbError(res, err);
      res.json({ success: true, ref });
  });
});

app.get('/api/problems', auth(['admin', 'police']), (req, res) => {
  const sql = req.user.role === 'admin'
    ? 'SELECT p.*,u.fullname FROM problems p LEFT JOIN users u ON u.id=p.user_id ORDER BY p.id DESC'
    : 'SELECT * FROM problems WHERE user_id=$1 ORDER BY id DESC';
  db.query(sql, req.user.role === 'admin' ? [] : [req.user.id], (err, results) => {
    if (err) return safeDbError(res, err);
    res.json(results.rows);
  });
});

// ---------- SUMMARY & REPORTS ----------
app.get('/api/reports/summary', auth(['admin', 'police']), async (req, res) => {
  const isAdmin = req.user.role === 'admin';
  const where = isAdmin ? '' : ' WHERE user_id = $1';
  const args = isAdmin ? [] : [req.user.id];

  try {
    const [r1, r2, r3, r4] = await Promise.all([
      db.query(`SELECT COUNT(*) AS c FROM incidents${where}`, args),
      db.query(`SELECT COUNT(*) AS c FROM problems${where}`, args),
      db.query(`SELECT COUNT(*) AS c FROM emergency_log${where}`, args),
      db.query(
        `SELECT SUM(CASE WHEN status='Pending' THEN 1 ELSE 0 END) AS pending,
                SUM(CASE WHEN status='In Progress' THEN 1 ELSE 0 END) AS in_progress,
                SUM(CASE WHEN status='Resolved' THEN 1 ELSE 0 END) AS resolved
         FROM (SELECT status,user_id FROM incidents UNION ALL SELECT status,user_id FROM problems) reports ${where}`,
        args
      )
    ]);

    res.json({
      incidents: r1.rows[0] ? parseInt(r1.rows[0].c, 10) : 0,
      problems: r2.rows[0] ? parseInt(r2.rows[0].c, 10) : 0,
      emergency: r3.rows[0] ? parseInt(r3.rows[0].c, 10) : 0,
      pending: r4.rows[0] ? (parseInt(r4.rows[0].pending, 10) || 0) : 0,
      in_progress: r4.rows[0] ? (parseInt(r4.rows[0].in_progress, 10) || 0) : 0,
      resolved: r4.rows[0] ? (parseInt(r4.rows[0].resolved, 10) || 0) : 0
    });
  } catch (err) {
    return safeDbError(res, err, 'Failed to load summary');
  }
});

app.get('/api/reports/recent', auth(['admin', 'police']), (req, res) => {
  const ownOnly = req.user.role === 'admin' ? '' : 'WHERE reports.user_id = $1';
  const params = req.user.role === 'admin' ? [] : [req.user.id];
  const sql = `SELECT reports.*, users.fullname AS officer_name
    FROM (
      SELECT id, ref, 'Incident' AS report_type, type AS subject, severity AS level, description AS details, status, user_id, created_at FROM incidents
      UNION ALL
      SELECT id, ref, 'Problem' AS report_type, category AS subject, urgency AS level, details, status, user_id, created_at FROM problems
    ) reports
    LEFT JOIN users ON users.id = reports.user_id
    ${ownOnly} ORDER BY reports.created_at DESC LIMIT 15`;

  db.query(sql, params, (err, results) => {
    if (err) return safeDbError(res, err);
    res.json(results.rows);
  });
});

app.patch('/api/reports/:kind/:id/status', auth(['admin']), async (req, res) => {
  const { kind, id } = req.params;
  const { status } = req.body;
  const TABLE_MAP = { incident: 'incidents', problem: 'problems' };
  const ALLOWED_STATUSES = ['Pending', 'In Progress', 'Resolved'];

  const table = Object.prototype.hasOwnProperty.call(TABLE_MAP, kind) ? TABLE_MAP[kind] : null;
  if (!table) return res.status(400).json({ error: 'Invalid report type' });
  if (!ALLOWED_STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status' });

  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) {
    return res.status(400).json({ error: 'Invalid report id' });
  }

  try {
    const result = await db.query(`UPDATE ${table} SET status=$1 WHERE id=$2`, [status, numericId]);
    if (result.rowCount === 0) return res.status(404).json({ error: 'Report not found' });
    res.json({ success: true });
  } catch (err) {
    return safeDbError(res, err, 'Failed to update report status');
  }
});

app.get('/api/emergency/logs', auth(['admin', 'police']), (req, res) => {
  const sql = req.user.role === 'admin'
    ? 'SELECT e.*, u.fullname, i.name AS intersection_name FROM emergency_log e LEFT JOIN users u ON u.id=e.user_id LEFT JOIN intersections i ON i.id=e.intersection_id ORDER BY e.id DESC LIMIT 100'
    : 'SELECT e.*, u.fullname, i.name AS intersection_name FROM emergency_log e LEFT JOIN users u ON u.id=e.user_id LEFT JOIN intersections i ON i.id=e.intersection_id WHERE e.user_id=$1 ORDER BY e.id DESC LIMIT 100';

  db.query(sql, req.user.role === 'admin' ? [] : [req.user.id], (err, results) => {
    if (err) return safeDbError(res, err);
    res.json(results.rows.map(row => ({ ...row, status: row.end_at ? 'Completed' : 'Active' })));
  });
});

// ---------- START ----------
async function startServer() {
  try {
    await db.query('SELECT 1');
    console.log('Connected to Supabase PostgreSQL');
    await seedDefaultAccounts();
    app.listen(PORT, () => {
      console.log(`✅ Backend running on http://localhost:${PORT}`);
      console.log(`📡 Cloud device polling enabled for deviceId: ${ESP32_DEFAULT_DEVICE_ID}`);
    });
  } catch (err) {
    console.error('Database startup check failed:', {
      code: err.code || 'CONNECTION_ERROR'
    });
    process.exitCode = 1;
  }
}

startServer();
