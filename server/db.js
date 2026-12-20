import initSqlJs from 'sql.js';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let db = null;
let currentDbPath = path.join(__dirname, 'crowdflow.db');

export async function init(options = {}) {
  const SQL = await initSqlJs();
  currentDbPath = options.dbPath ?? path.join(__dirname, 'crowdflow.db');
  const shouldLoadFile = currentDbPath !== ':memory:' && fs.existsSync(currentDbPath);
  const buffer = shouldLoadFile ? fs.readFileSync(currentDbPath) : null;
  db = buffer ? new SQL.Database(buffer) : new SQL.Database();

  db.run(`CREATE TABLE IF NOT EXISTS hubs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    density INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'operational',
    inflow INTEGER DEFAULT 0,
    outflow INTEGER DEFAULT 0,
    dwell INTEGER DEFAULT 0,
    lat REAL NOT NULL,
    lng REAL NOT NULL
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS platforms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    hub_id INTEGER NOT NULL,
    number INTEGER NOT NULL,
    load INTEGER NOT NULL
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS sensors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    hub_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'online',
    coverage INTEGER DEFAULT 100,
    active_nodes INTEGER DEFAULT 0,
    total_nodes INTEGER DEFAULT 0,
    latency INTEGER DEFAULT 0
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS predictions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    hub_id INTEGER NOT NULL,
    minute_offset INTEGER NOT NULL,
    level INTEGER NOT NULL
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS routes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    origin TEXT NOT NULL,
    destination TEXT NOT NULL,
    name TEXT NOT NULL,
    duration TEXT NOT NULL,
    distance TEXT NOT NULL,
    density INTEGER NOT NULL,
    recommended INTEGER NOT NULL DEFAULT 0
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    message TEXT NOT NULL,
    location TEXT NOT NULL,
    ago TEXT NOT NULL,
    read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS analytics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    footfall INTEGER NOT NULL,
    avg_density INTEGER NOT NULL,
    peak INTEGER NOT NULL,
    sensors_online INTEGER NOT NULL
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS diversions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    hub_id INTEGER NOT NULL,
    hub_name TEXT NOT NULL,
    note TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    cleared_at TEXT
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS shift_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor TEXT NOT NULL DEFAULT 'Control Room',
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    detail TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);

  const countRow = queryOne(`SELECT COUNT(*) AS c FROM hubs`);
  const count = countRow ? countRow[0] : 0;
  if (count === 0) {
    seed();
    save();
  }

  const logCountRow = queryOne(`SELECT COUNT(*) AS c FROM shift_log`);
  const logCount = logCountRow ? logCountRow[0] : 0;
  if (logCount === 0) {
    db.run(
      `INSERT INTO shift_log (actor, action, target, detail) VALUES (?, ?, ?, ?)`,
      ['Control Room', 'Shift opened', 'Kolkata Network', 'All 6 transit hubs and 108 LiDAR nodes verified online.']
    );
    db.run(
      `INSERT INTO shift_log (actor, action, target, detail) VALUES (?, ?, ?, ?)`,
      ['Auto-Monitor', 'Threshold watch', 'Sealdah Station', 'Elevated evening rush inflow detected; diversion standby active.']
    );
    save();
  }

  return db;
}

export function queryAll(sql, params = []) {
  const stmt = db.prepare(sql);
  try {
    if (params.length) stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.get());
    return rows;
  } finally {
    stmt.free();
  }
}

export function queryOne(sql, params = []) {
  const stmt = db.prepare(sql);
  try {
    if (params.length) stmt.bind(params);
    return stmt.step() ? stmt.get() : null;
  } finally {
    stmt.free();
  }
}

export function run(sql, params = []) {
  db.run(sql, params);
  return { changes: db.getRowsModified() };
}

export function save() {
  if (!db || currentDbPath === ':memory:') return;
  const data = Buffer.from(db.export());
  const tmpPath = `${currentDbPath}.tmp`;
  fs.writeFileSync(tmpPath, data);
  fs.renameSync(tmpPath, currentDbPath);
}

export function close() {
  if (db) {
    db.close();
    db = null;
  }
}

function seed() {
  const hubData = [
    ['Sealdah Station', 92, 'critical', 5200, 4800, 18, 22.5726, 88.3639],
    ['Esplanade', 87, 'high', 4100, 3900, 15, 22.5668, 88.3501],
    ['Howrah Station', 78, 'high', 4820, 4150, 14, 22.5821, 88.3441],
    ['Park Street', 65, 'moderate', 2900, 2700, 12, 22.5594, 88.3510],
    ['Shalimar', 54, 'moderate', 2100, 1950, 11, 22.5657, 88.2920],
    ['Dum Dum Junction', 42, 'low', 1800, 1650, 10, 22.6237, 88.4228]
  ];
  const hubIds = [];
  for (let i = 0; i < hubData.length; i++) {
    db.run(
      `INSERT INTO hubs (name, density, status, inflow, outflow, dwell, lat, lng) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      hubData[i]
    );
    hubIds.push(i + 1);
  }

  const howrahId = hubIds[2];
  const platformLoads = [68, 82, 45, 72, 58, 85, 34, 62];
  for (let i = 0; i < platformLoads.length; i++) {
    db.run(`INSERT INTO platforms (hub_id, number, load) VALUES (?, ?, ?)`, [
      howrahId,
      i + 1,
      platformLoads[i]
    ]);
  }

  for (const id of hubIds) {
    db.run(
      `INSERT INTO sensors (hub_id, status, coverage, active_nodes, total_nodes, latency) VALUES (?, ?, ?, ?, ?, ?)`,
      [id, 'online', 98, 18, 18, 14]
    );
  }

  const preds = [
    [hubIds[0], 15, 93],
    [hubIds[0], 30, 88],
    [hubIds[0], 60, 70]
  ];
  for (const p of preds) {
    db.run(`INSERT INTO predictions (hub_id, minute_offset, level) VALUES (?, ?, ?)`, p);
  }

  const routes = [
    ['Sealdah Station', 'Esplanade', 'Recommended', '18 min', '3.2 km', 24, 1],
    ['Sealdah Station', 'Esplanade', 'Alternative', '22 min', '3.8 km', 56, 0],
    ['Sealdah Station', 'Esplanade', 'Via Metro', '20 min', '3.5 km', 65, 0]
  ];
  for (const r of routes) {
    db.run(
      `INSERT INTO routes (origin, destination, name, duration, distance, density, recommended) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      r
    );
  }

  const alerts = [
    ['critical', 'Critical crowd at Sealdah', 'Density 92%. Divert crowds now.', '2 min'],
    ['high', 'High congestion at Esplanade', 'Delays up to 15 minutes.', '5 min'],
    ['info', 'New route available', 'Less crowded route via Metro.', '12 min'],
    ['high', 'Howrah platform load', 'Platform 2 at 78%.', '28 min'],
    ['success', 'LiDAR calibration complete', 'All nodes operational.', '1 hr']
  ];
  for (const a of alerts) {
    db.run(`INSERT INTO alerts (type, message, location, ago) VALUES (?, ?, ?, ?)`, a);
  }

  const now = Date.now();
  const trend = [49, 62, 61, 90, 80, 85, 82, 47, 31];
  const hourlyFootfall = [180000, 420000, 690000, 1080000, 1410000, 1760000, 2060000, 2270000, 2400000];
  for (let i = 0; i < trend.length; i++) {
    const ts = new Date(now - (trend.length - 1 - i) * 3600 * 1000).toISOString();
    db.run(
      `INSERT INTO analytics (ts, footfall, avg_density, peak, sensors_online) VALUES (?, ?, ?, ?, ?)`,
      [ts, hourlyFootfall[i], trend[i], 92, 98]
    );
  }
}
