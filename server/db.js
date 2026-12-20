const SQL = require('sql.js');
const path = require('path');
const fs = require('fs');

let db;

async function init() {
  const SQLlib = await SQL();
  const DB = SQLlib.Database;
  const dbPath = path.join(__dirname, 'crowdflow.db');
  const buffer = fs.existsSync(dbPath) ? fs.readFileSync(dbPath) : null;
  db = new DB(buffer);

  db.run(`PRAGMA journal_mode = WAL`);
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

  const count = queryOne(`SELECT COUNT(*) AS c FROM hubs`)[0];
  if (count === 0) seed();

  return db;
}

function queryAll(sql, params = []) {
  const stmt = db.prepare(sql);
  if (params.length) stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.get());
  stmt.free();
  return rows;
}

function queryOne(sql, params = []) {
  const stmt = db.prepare(sql);
  if (params.length) stmt.bind(params);
  let row = null;
  if (stmt.step()) row = stmt.get();
  stmt.free();
  return row;
}

function run(sql, params = []) {
  const stmt = db.prepare(sql);
  if (params.length) stmt.bind(params);
  const res = stmt.run();
  stmt.free();
  return res;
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
  const hubStmt = db.prepare(`INSERT INTO hubs (name, density, status, inflow, outflow, dwell, lat, lng) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const hubIds = [];
  for (const h of hubData) {
    hubStmt.bind(h);
    const res = hubStmt.run();
    hubIds.push(res.lastInsertRowid);
    hubStmt.bind([]);
  }
  hubStmt.free();
  const howrahId = hubIds[2];
  const platStmt = db.prepare(`INSERT INTO platforms (hub_id, number, load) VALUES (?, ?, ?)`);
  for (let i = 1; i <= 8; i++) {
    platStmt.bind([howrahId, i, [68, 82, 45, 72, 58, 85, 34, 62][i - 1]]);
    platStmt.run();
  }
  platStmt.free();

  const sensStmt = db.prepare(`INSERT INTO sensors (hub_id, status, coverage, active_nodes, total_nodes, latency) VALUES (?, ?, ?, ?, ?, ?)`);
  for (const id of hubIds) {
    sensStmt.bind([id, 'online', 98, 18, 18, 14]);
    sensStmt.run();
  }
  sensStmt.free();

  const predStmt = db.prepare(`INSERT INTO predictions (hub_id, minute_offset, level) VALUES (?, ?, ?)`);
  predStmt.bind([hubIds[0], 15, 93]); predStmt.run();
  predStmt.bind([hubIds[0], 30, 88]); predStmt.run();
  predStmt.bind([hubIds[0], 60, 70]); predStmt.run();
  predStmt.free();

  const routeStmt = db.prepare(`INSERT INTO routes (origin, destination, name, duration, distance, density, recommended) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  routeStmt.bind(['Sealdah Station', 'Esplanade', 'Recommended', '18 min', '3.2 km', 24, 1]); routeStmt.run();
  routeStmt.bind(['Sealdah Station', 'Esplanade', 'Alternative', '22 min', '3.8 km', 56, 0]); routeStmt.run();
  routeStmt.bind(['Sealdah Station', 'Esplanade', 'Via Metro', '20 min', '3.5 km', 65, 0]); routeStmt.run();
  routeStmt.free();

  const alertStmt = db.prepare(`INSERT INTO alerts (type, message, location, ago) VALUES (?, ?, ?, ?)`);
  alertStmt.bind(['critical', 'Critical crowd at Sealdah', 'Density 92%. Divert crowds now.', '2 min']); alertStmt.run();
  alertStmt.bind(['high', 'High congestion at Esplanade', 'Delays up to 15 minutes.', '5 min']); alertStmt.run();
  alertStmt.bind(['info', 'New route available', 'Less crowded route via Metro.', '12 min']); alertStmt.run();
  alertStmt.bind(['high', 'Howrah platform load', 'Platform 2 at 78%.', '28 min']); alertStmt.run();
  alertStmt.bind(['success', 'LiDAR calibration complete', 'All nodes operational.', '1 hr']); alertStmt.run();
  alertStmt.free();

  const analyticsStmt = db.prepare(`INSERT INTO analytics (ts, footfall, avg_density, peak, sensors_online) VALUES (?, ?, ?, ?, ?)`);
  const now = new Date();
  const trend = [49, 62, 61, 90, 80, 85, 82, 47, 31];
  for (let i = 0; i < 9; i++) {
    const ts = new Date(now.getTime() - (8 - i) * 3600 * 1000).toISOString();
    analyticsStmt.bind([ts, trend[i], trend[i], 92, 98]);
    analyticsStmt.run();
  }
  analyticsStmt.free();
}

module.exports = { init, queryAll, queryOne, run };
