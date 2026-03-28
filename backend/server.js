require('dotenv').config();
const express = require('express');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const nodemailer = require('nodemailer');

const app = express();
const PORT = process.env.PORT || 4000;
const JWT_SECRET = process.env.JWT_SECRET || 'library_env_secret_2026';

app.use(cors());
app.use(express.json());

// ================= DATABASE CONNECTION =================
const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASS || '',
  database: process.env.DB_NAME || 'library_env',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
});

// ================= HELPERS =================
function toNumber(value, fallback = null) {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  return Number.isNaN(num) ? fallback : num;
}

function toBooleanInt(value) {
  if (value === true || value === 1 || value === '1' || value === 'true') return 1;
  if (value === false || value === 0 || value === '0' || value === 'false') return 0;
  return 0;
}

function cleanText(value, max = 255) {
  if (value === undefined || value === null) return null;
  return String(value).trim().slice(0, max);
}

// ================= ZONE SCORING =================
function scoreZone(data) {
  let score = 0;
  const issues = [];

  const temp = toNumber(data.temperature);
  const humidity = toNumber(data.humidity);
  const air = toNumber(data.air_quality);
  const sound = toNumber(data.sound_level);
  const light = toNumber(data.light_level);

  if (temp !== null && temp >= 20 && temp <= 24) {
    score++;
  } else if (temp !== null) {
    issues.push({
      sensor: 'Temperature',
      value: `${temp}°C`,
      reason: temp < 20 ? 'Too cold (< 20°C)' : 'Too hot (> 24°C)',
    });
  }

  if (humidity !== null && humidity >= 40 && humidity <= 60) {
    score++;
  } else if (humidity !== null) {
    issues.push({
      sensor: 'Humidity',
      value: `${humidity}%`,
      reason: humidity < 40 ? 'Too dry (< 40%)' : 'Too humid (> 60%)',
    });
  }

  if (air !== null && air <= 1000) {
    score++;
  } else if (air !== null) {
    issues.push({
      sensor: 'Air Quality (CO₂)',
      value: `${air} ppm`,
      reason: 'Poor air quality (> 1000 ppm)',
    });
  }

  if (sound !== null && sound <= 1500) {
    score++;
  } else if (sound !== null) {
    issues.push({
      sensor: 'Sound Level',
      value: `${sound}`,
      reason: 'Too noisy (> 1500)',
    });
  }

  if (light !== null && light >= 500 && light <= 3000) {
    score++;
  } else if (light !== null) {
    issues.push({
      sensor: 'Light Level',
      value: `${light}`,
      reason: light < 500 ? 'Too dark (< 500)' : 'Too bright (> 3000)',
    });
  }

  let status = 'red';
  if (score >= 4) status = 'green';
  else if (score === 3) status = 'yellow';

  const statusLabel =
    score >= 4 ? 'Optimal' : score === 3 ? 'Moderate' : 'Poor Conditions';

  return { score, status, statusLabel, issues };
}

// ================= AUTH MIDDLEWARE =================
function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing or invalid token' });
  }
  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch {
    return res.status(401).json({ error: 'Token expired or invalid' });
  }
}

// ================= EMAIL ALERT SYSTEM =================
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.ALERT_EMAIL_FROM,
    pass: process.env.ALERT_EMAIL_PASS,
  },
});

const ALERT_COOLDOWN_MS = 10 * 60 * 1000;
const zoneCooldowns = {};

function buildZoneAlertHTML(zoneName, score, status, issues, data) {
  const statusColor = status === 'red' ? '#e74c3c' : '#f39c12';
  const statusBg = status === 'red' ? '#fdf2f2' : '#fef9e7';
  const statusLabel =
    status === 'red' ? '🔴 Poor Conditions' : '🟡 Moderate Conditions';

  const issueRows = issues
    .map(
      (issue) => `
    <tr>
      <td style="padding:10px 14px;border-bottom:1px solid #f0f0f0;font-weight:600;color:${statusColor}">${issue.sensor}</td>
      <td style="padding:10px 14px;border-bottom:1px solid #f0f0f0;font-weight:700">${issue.value}</td>
      <td style="padding:10px 14px;border-bottom:1px solid #f0f0f0;color:#666">${issue.reason}</td>
    </tr>
  `
    )
    .join('');

  const scoreBar = Array.from(
    { length: 5 },
    (_, i) =>
      `<span style="display:inline-block;width:24px;height:24px;border-radius:50%;margin:0 3px;background:${
        i < score ? '#27ae60' : '#ecf0f1'
      };"></span>`
  ).join('');

  return `
  <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:640px;margin:auto;border-radius:12px;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,0.12)">
    <div style="background:linear-gradient(135deg,#1a1a2e,#16213e);padding:28px 32px;color:white">
      <div style="font-size:13px;letter-spacing:2px;text-transform:uppercase;opacity:0.7;margin-bottom:8px">Smart Library Monitor</div>
      <h1 style="margin:0;font-size:24px;font-weight:800">⚠️ Zone Alert Triggered</h1>
      <p style="margin:8px 0 0;opacity:0.8;font-size:15px">A zone in your library has exceeded healthy thresholds</p>
    </div>
    <div style="background:${statusBg};padding:20px 32px;border-bottom:3px solid ${statusColor}">
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px">
        <div>
          <div style="font-size:13px;color:#888;font-weight:700;text-transform:uppercase;letter-spacing:1px">Zone</div>
          <div style="font-size:22px;font-weight:900;color:#1a1a2e;margin-top:4px">${zoneName}</div>
        </div>
        <div style="text-align:right">
          <div style="font-size:13px;color:#888;font-weight:700;text-transform:uppercase;letter-spacing:1px">Status</div>
          <div style="font-size:18px;font-weight:800;color:${statusColor};margin-top:4px">${statusLabel}</div>
        </div>
      </div>
      <div style="margin-top:16px">
        <div style="font-size:13px;color:#888;margin-bottom:8px;font-weight:700">HEALTH SCORE: ${score}/5</div>
        <div>${scoreBar}</div>
      </div>
    </div>
    <div style="padding:24px 32px;background:white">
      <h3 style="margin:0 0 14px;font-size:16px;color:#333;font-weight:800">Issues Detected</h3>
      <table style="width:100%;border-collapse:collapse;border-radius:8px;overflow:hidden;border:1px solid #f0f0f0">
        <thead>
          <tr style="background:#f8f9fa">
            <th style="padding:10px 14px;text-align:left;font-size:12px;color:#888;text-transform:uppercase;letter-spacing:1px">Sensor</th>
            <th style="padding:10px 14px;text-align:left;font-size:12px;color:#888;text-transform:uppercase;letter-spacing:1px">Reading</th>
            <th style="padding:10px 14px;text-align:left;font-size:12px;color:#888;text-transform:uppercase;letter-spacing:1px">Problem</th>
          </tr>
        </thead>
        <tbody>${issueRows}</tbody>
      </table>
    </div>
    <div style="padding:20px 32px;background:#f8f9fa;border-top:1px solid #eee">
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:14px">
        <div style="text-align:center;padding:12px;background:white;border-radius:8px;border:1px solid #eee">
          <div style="font-size:11px;color:#aaa;text-transform:uppercase;letter-spacing:1px">Temperature</div>
          <div style="font-size:18px;font-weight:800;color:#333;margin-top:4px">${data.temperature != null ? data.temperature + '°C' : 'N/A'}</div>
        </div>
        <div style="text-align:center;padding:12px;background:white;border-radius:8px;border:1px solid #eee">
          <div style="font-size:11px;color:#aaa;text-transform:uppercase;letter-spacing:1px">Humidity</div>
          <div style="font-size:18px;font-weight:800;color:#333;margin-top:4px">${data.humidity != null ? data.humidity + '%' : 'N/A'}</div>
        </div>
        <div style="text-align:center;padding:12px;background:white;border-radius:8px;border:1px solid #eee">
          <div style="font-size:11px;color:#aaa;text-transform:uppercase;letter-spacing:1px">Air Quality</div>
          <div style="font-size:18px;font-weight:800;color:#333;margin-top:4px">${data.air_quality != null ? data.air_quality + ' ppm' : 'N/A'}</div>
        </div>
      </div>
      <p style="margin:16px 0 0;font-size:12px;color:#aaa;text-align:center">
        🕐 Detected at ${new Date().toLocaleString()} &nbsp;|&nbsp; Fan: ${
    data.fan_status ? 'ON' : 'OFF'
  } &nbsp;|&nbsp; Advice: ${data.study_advice || 'N/A'}
      </p>
    </div>
    <div style="background:#1a1a2e;padding:14px 32px;text-align:center">
      <p style="margin:0;color:rgba(255,255,255,0.5);font-size:12px">Smart Library Environment Monitoring System — Automated Zone Alert</p>
    </div>
  </div>`;
}

async function checkZoneAndSendAlert(zone, data) {
  const { score, status, issues } = scoreZone(data);
  if (status === 'green') return;

  const now = Date.now();
  const lastSent = zoneCooldowns[zone.zone_id] || 0;
  if (now - lastSent < ALERT_COOLDOWN_MS) return;

  zoneCooldowns[zone.zone_id] = now;

  // Use zone-specific alert_email, fall back to env
  const toEmail = zone.alert_email || process.env.ALERT_EMAIL_TO;
  if (!toEmail) return;

  const subject = `${status === 'red' ? '🔴' : '🟡'} Zone Alert: ${zone.name} — ${
    status === 'red' ? 'Poor' : 'Moderate'
  } Conditions`;

  try {
    await transporter.sendMail({
      from: `"Library Monitor 📡" <${process.env.ALERT_EMAIL_FROM}>`,
      to: toEmail,
      subject,
      html: buildZoneAlertHTML(zone.name, score, status, issues, data),
    });
    console.log(`📧 Zone alert sent: ${zone.name} [${status}] score=${score}/5 → ${toEmail}`);
  } catch (err) {
    console.error(`❌ Failed to send alert for zone ${zone.name}:`, err.message);
  }
}

// ================= DATABASE INIT =================
async function initDB() {
  const conn = await pool.getConnection();
  try {
    // users table
    await conn.query(`
      CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        email VARCHAR(255) NOT NULL UNIQUE,
        password VARCHAR(255) NOT NULL,
        role VARCHAR(50) DEFAULT 'admin',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // zones table — includes alert_email
    await conn.query(`
      CREATE TABLE IF NOT EXISTS zones (
        id INT AUTO_INCREMENT PRIMARY KEY,
        zone_id VARCHAR(50) NOT NULL UNIQUE,
        name VARCHAR(100) NOT NULL,
        description VARCHAR(255) NULL,
        alert_email VARCHAR(255) NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // sensor_data table
    await conn.query(`
      CREATE TABLE IF NOT EXISTS sensor_data (
        id INT AUTO_INCREMENT PRIMARY KEY,
        zone_id VARCHAR(50) NULL,
        temperature FLOAT NULL,
        humidity FLOAT NULL,
        air_quality INT NULL,
        fan_status TINYINT(1) DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Safely add missing columns to existing tables
    const sensorAlters = [
      `ALTER TABLE sensor_data ADD COLUMN zone_id VARCHAR(50) NULL AFTER id`,
      `ALTER TABLE sensor_data ADD COLUMN sound_level INT NULL AFTER air_quality`,
      `ALTER TABLE sensor_data ADD COLUMN sound_condition VARCHAR(50) NULL AFTER sound_level`,
      `ALTER TABLE sensor_data ADD COLUMN light_level INT NULL AFTER sound_condition`,
      `ALTER TABLE sensor_data ADD COLUMN light_condition VARCHAR(50) NULL AFTER light_level`,
      `ALTER TABLE sensor_data ADD COLUMN study_advice VARCHAR(100) NULL AFTER fan_status`,
      `ALTER TABLE sensor_data ADD COLUMN zone_score INT NULL AFTER study_advice`,
      `ALTER TABLE sensor_data ADD COLUMN zone_status VARCHAR(10) NULL AFTER zone_score`,
    ];

    const zoneAlters = [
      `ALTER TABLE zones ADD COLUMN alert_email VARCHAR(255) NULL AFTER description`,
    ];

    for (const sql of [...sensorAlters, ...zoneAlters]) {
      try {
        await conn.query(sql);
      } catch (err) {
        if (!String(err.message).toLowerCase().includes('duplicate column')) throw err;
      }
    }

    // Seed default zones
    const defaultZones = [
      { zone_id: 'zone-a', name: 'Zone A — Study Area', description: 'Near windows, individual study tables' },
      { zone_id: 'zone-b', name: 'Zone B — Corner', description: 'Quiet corner, low traffic zone' },
      { zone_id: 'zone-c', name: 'Zone C — Window Area', description: 'Window-side seating with natural light' },
      { zone_id: 'zone-d', name: 'Zone D — Quiet Zone', description: 'Silent reading and focused study area' },
      { zone_id: 'zone-e', name: 'Zone E — Group Area', description: 'Group discussion and collaborative work' },
      { zone_id: 'zone-f', name: 'Zone F — Reading Nook', description: 'Comfortable reading chairs and sofas' },
    ];

    for (const zone of defaultZones) {
      await conn.query(
        `INSERT IGNORE INTO zones (zone_id, name, description) VALUES (?, ?, ?)`,
        [zone.zone_id, zone.name, zone.description]
      );
    }

    // Default admin
    const [users] = await conn.query(
      `SELECT id FROM users WHERE email = ? LIMIT 1`,
      ['admin@library.com']
    );
    if (users.length === 0) {
      const hashed = await bcrypt.hash('admin123', 10);
      await conn.query(
        `INSERT INTO users (email, password, role) VALUES (?, ?, ?)`,
        ['admin@library.com', hashed, 'admin']
      );
      console.log('✅ Default admin created: admin@library.com / admin123');
    }

    console.log('✅ Database initialized successfully');
  } finally {
    conn.release();
  }
}

// ================= AUTH ROUTES =================

app.post('/api/auth/login', async (req, res) => {
  try {
    const email = cleanText(req.body.email, 255);
    const password = req.body.password;
    if (!email || !password)
      return res.status(400).json({ error: 'Email and password are required' });

    const [rows] = await pool.query(
      `SELECT * FROM users WHERE email = ? LIMIT 1`,
      [email]
    );
    const user = rows[0];
    if (!user) return res.status(401).json({ error: 'Invalid email or password' });

    const valid = await bcrypt.compare(password, user.password);
    if (!valid) return res.status(401).json({ error: 'Invalid email or password' });

    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role },
      JWT_SECRET,
      { expiresIn: '24h' }
    );
    return res.json({ token, user: { id: user.id, email: user.email, role: user.role } });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({ error: 'Server error' });
  }
});

app.post('/api/auth/logout', requireAuth, (_req, res) => {
  return res.json({ message: 'Logged out successfully' });
});

app.get('/api/auth/me', requireAuth, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, email, role, created_at FROM users WHERE id = ? LIMIT 1`,
      [req.user.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'User not found' });
    return res.json({ user: rows[0] });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
});

// ================= ZONE ROUTES =================

// GET /api/zones — list all zones
app.get('/api/zones', requireAuth, async (_req, res) => {
  try {
    const [zones] = await pool.query(`SELECT * FROM zones ORDER BY zone_id ASC`);
    return res.json(zones);
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/zones/overview — zones with latest sensor data + score (used by frontend)
app.get('/api/zones/overview', requireAuth, async (_req, res) => {
  try {
    const [zones] = await pool.query(`SELECT * FROM zones ORDER BY zone_id ASC`);

    const results = await Promise.all(
      zones.map(async (zone) => {
        const [rows] = await pool.query(
          `SELECT * FROM sensor_data WHERE zone_id = ? ORDER BY id DESC LIMIT 1`,
          [zone.zone_id]
        );
        const latest = rows[0] || null;
        const { score, status, statusLabel, issues } = latest
          ? scoreZone(latest)
          : { score: 0, status: 'red', statusLabel: 'No Data', issues: [] };

        return {
          ...zone,
          id: zone.zone_id, // frontend uses zone.id for history/update/delete calls
          latest,
          score,
          status,
          statusLabel,
          issues: issues.map((i) => `${i.sensor}: ${i.reason}`),
        };
      })
    );

    return res.json(results);
  } catch (error) {
    console.error('Zones overview error:', error);
    return res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/zones/:id/history?hours=24
app.get('/api/zones/:id/history', requireAuth, async (req, res) => {
  try {
    const zone_id = req.params.id;
    const hours = Math.max(1, parseInt(req.query.hours, 10) || 24);
    const [rows] = await pool.query(
      `SELECT * FROM sensor_data
       WHERE zone_id = ? AND created_at >= DATE_SUB(NOW(), INTERVAL ? HOUR)
       ORDER BY created_at ASC, id ASC LIMIT 5000`,
      [zone_id, hours]
    );
    return res.json(rows);
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/zones — create a new zone
app.post('/api/zones', requireAuth, async (req, res) => {
  try {
    const name = cleanText(req.body.name, 100);
    const description = cleanText(req.body.description, 255);
    const alert_email = cleanText(req.body.alert_email, 255);

    if (!name) return res.status(400).json({ error: 'name is required' });

    // Auto-generate zone_id from name if not provided
    const zone_id =
      cleanText(req.body.zone_id, 50) ||
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 50);

    await pool.query(
      `INSERT INTO zones (zone_id, name, description, alert_email) VALUES (?, ?, ?, ?)`,
      [zone_id, name, description, alert_email]
    );
    return res.status(201).json({ message: 'Zone created', zone_id });
  } catch (error) {
    if (String(error.message).includes('Duplicate'))
      return res.status(409).json({ error: 'Zone ID already exists. Try a different name.' });
    console.error('Create zone error:', error);
    return res.status(500).json({ error: 'Server error' });
  }
});

// PATCH /api/zones/:id — update zone name, description, alert_email
app.patch('/api/zones/:id', requireAuth, async (req, res) => {
  try {
    const zone_id = req.params.id;
    const name = cleanText(req.body.name, 100);
    const description = cleanText(req.body.description, 255);
    const alert_email = cleanText(req.body.alert_email, 255);

    if (!name) return res.status(400).json({ error: 'name is required' });

    await pool.query(
      `UPDATE zones SET name = ?, description = ?, alert_email = ? WHERE zone_id = ?`,
      [name, description, alert_email, zone_id]
    );
    return res.json({ message: 'Zone updated' });
  } catch (error) {
    console.error('Update zone error:', error);
    return res.status(500).json({ error: 'Server error' });
  }
});

// DELETE /api/zones/:id
app.delete('/api/zones/:id', requireAuth, async (req, res) => {
  try {
    await pool.query(`DELETE FROM zones WHERE zone_id = ?`, [req.params.id]);
    return res.json({ message: 'Zone deleted' });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
});

// ================= SENSOR ROUTES =================

// POST /api/sensor-data — ESP32 sends data here
app.post('/api/sensor-data', async (req, res) => {
  try {
    const zone_id = cleanText(req.body.zone_id, 50) || null;
    const temperature = toNumber(req.body.temperature);
    const humidity = toNumber(req.body.humidity);
    const air_quality = toNumber(req.body.air_quality);
    const sound_level = toNumber(req.body.sound_level);
    const light_level = toNumber(req.body.light_level);
    const fan_status = toBooleanInt(req.body.fan_status);
    const sound_condition = cleanText(req.body.sound_condition, 50);
    const light_condition = cleanText(req.body.light_condition, 50);
    const study_advice = cleanText(req.body.study_advice, 100);

    if (temperature === null || humidity === null || air_quality === null) {
      return res
        .status(400)
        .json({ error: 'temperature, humidity and air_quality are required' });
    }

    const payload = { temperature, humidity, air_quality, sound_level, light_level, fan_status, study_advice };
    const { score, status } = scoreZone(payload);

    const [result] = await pool.query(
      `INSERT INTO sensor_data
         (zone_id, temperature, humidity, air_quality, sound_level, sound_condition,
          light_level, light_condition, fan_status, study_advice, zone_score, zone_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        zone_id, temperature, humidity, air_quality, sound_level, sound_condition,
        light_level, light_condition, fan_status, study_advice, score, status,
      ]
    );

    // Fire zone alert asynchronously
    if (zone_id) {
      const [zoneRows] = await pool.query(
        `SELECT * FROM zones WHERE zone_id = ? LIMIT 1`,
        [zone_id]
      );
      if (zoneRows[0]) {
        checkZoneAndSendAlert(zoneRows[0], payload).catch((err) =>
          console.error('Alert error:', err)
        );
      }
    }

    return res.status(201).json({ message: 'Sensor data saved', id: result.insertId, score, status });
  } catch (error) {
    console.error('Save sensor data error:', error);
    return res.status(500).json({ error: 'Failed to save sensor data' });
  }
});

// GET /api/sensor/latest
app.get('/api/sensor/latest', requireAuth, async (req, res) => {
  try {
    const zone_id = req.query.zone_id;
    let rows;
    if (zone_id) {
      [rows] = await pool.query(
        `SELECT * FROM sensor_data WHERE zone_id = ? ORDER BY id DESC LIMIT 1`,
        [zone_id]
      );
    } else {
      [rows] = await pool.query(
        `SELECT * FROM sensor_data ORDER BY id DESC LIMIT 1`
      );
    }
    if (rows.length === 0) return res.status(404).json({ error: 'No sensor data found' });
    return res.json(rows[0]);
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/sensor/history?hours=24&zone_id=zone-a
app.get('/api/sensor/history', requireAuth, async (req, res) => {
  try {
    const hours = Math.max(1, parseInt(req.query.hours, 10) || 24);
    const zone_id = req.query.zone_id;
    let rows;
    if (zone_id) {
      [rows] = await pool.query(
        `SELECT * FROM sensor_data WHERE zone_id = ? AND created_at >= DATE_SUB(NOW(), INTERVAL ? HOUR)
         ORDER BY created_at ASC, id ASC LIMIT 5000`,
        [zone_id, hours]
      );
    } else {
      [rows] = await pool.query(
        `SELECT * FROM sensor_data WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? HOUR)
         ORDER BY created_at ASC, id ASC LIMIT 5000`,
        [hours]
      );
    }
    return res.json(rows);
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/sensor/summary
app.get('/api/sensor/summary', requireAuth, async (_req, res) => {
  try {
    const [latestRows] = await pool.query(
      `SELECT * FROM sensor_data ORDER BY id DESC LIMIT 1`
    );
    const [statsRows] = await pool.query(`
      SELECT
        COUNT(*) AS total_records,
        AVG(temperature) AS avg_temperature,
        AVG(humidity) AS avg_humidity,
        AVG(air_quality) AS avg_air_quality,
        AVG(sound_level) AS avg_sound_level,
        AVG(light_level) AS avg_light_level,
        SUM(CASE WHEN fan_status = 1 THEN 1 ELSE 0 END) AS fan_on_count
      FROM sensor_data
    `);
    return res.json({ latest: latestRows[0] || null, stats: statsRows[0] });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
});

// PATCH /api/sensor/fan
app.patch('/api/sensor/fan', requireAuth, async (req, res) => {
  try {
    if (req.body.fan_status === undefined || req.body.fan_status === null)
      return res.status(400).json({ error: 'fan_status is required' });

    const fan_status = toBooleanInt(req.body.fan_status);
    const zone_id = cleanText(req.body.zone_id, 50) || null;

    let latestRows;
    if (zone_id) {
      [latestRows] = await pool.query(
        `SELECT * FROM sensor_data WHERE zone_id = ? ORDER BY id DESC LIMIT 1`,
        [zone_id]
      );
    } else {
      [latestRows] = await pool.query(
        `SELECT * FROM sensor_data ORDER BY id DESC LIMIT 1`
      );
    }

    if (latestRows.length === 0)
      return res.status(404).json({ error: 'No sensor data found' });

    const latest = latestRows[0];
    const payload = {
      temperature: latest.temperature,
      humidity: latest.humidity,
      air_quality: latest.air_quality,
      sound_level: latest.sound_level,
      light_level: latest.light_level,
      fan_status,
    };
    const { score, status } = scoreZone(payload);

    const [result] = await pool.query(
      `INSERT INTO sensor_data
         (zone_id, temperature, humidity, air_quality, sound_level, sound_condition,
          light_level, light_condition, fan_status, study_advice, zone_score, zone_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        latest.zone_id, latest.temperature, latest.humidity, latest.air_quality,
        latest.sound_level, latest.sound_condition, latest.light_level,
        latest.light_condition, fan_status, latest.study_advice, score, status,
      ]
    );

    return res.json({ message: `Fan turned ${fan_status ? 'ON' : 'OFF'}`, fan_status, id: result.insertId });
  } catch {
    return res.status(500).json({ error: 'Server error' });
  }
});

// ================= HEALTH CHECK =================
app.get('/api/health', (_req, res) => {
  return res.json({ status: 'ok', message: 'Library Environment API running', time: new Date().toISOString() });
});

// ================= START SERVER =================
initDB()
  .then(() => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`🚀 Server running on http://0.0.0.0:${PORT}`);
      console.log(`📡 API base: http://localhost:${PORT}/api`);
    });
  })
  .catch((error) => {
    console.error('❌ Failed to initialize database:', error);
    process.exit(1);
  });