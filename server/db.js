const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(path.join(__dirname, 'crowdflow.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS hubs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    density INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'operational',
    inflow INTEGER DEFAULT 0,
    outflow INTEGER DEFAULT 0,
    dwell INTEGER DEFAULT 0,
    lat REAL NOT NULL,
    lng REAL NOT NULL
  );

  CREATE TABLE IF NOT EXISTS platforms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    hub_id INTEGER NOT NULL,
    number INTEGER NOT NULL,
    load INTEGER NOT NULL,
    FOREIGN KEY (hub_id) REFERENCES hubs(id)
  );

  CREATE TABLE IF NOT EXISTS sensors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    hub_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'online',
    coverage INTEGER DEFAULT 100,
    active_nodes INTEGER DEFAULT 0,
    total_nodes INTEGER DEFAULT 0,
    latency INTEGER DEFAULT 0,
    FOREIGN KEY (hub_id) REFERENCES hubs(id)
  );

  CREATE TABLE IF NOT EXISTS predictions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    hub_id INTEGER NOT NULL,
    minute_offset INTEGER NOT NULL,
    level INTEGER NOT NULL,
    FOREIGN KEY (hub_id) REFERENCES hubs(id)
  );

  CREATE TABLE IF NOT EXISTS routes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    origin TEXT NOT NULL,
    destination TEXT NOT NULL,
    name TEXT NOT NULL,
    duration TEXT NOT NULL,
    distance TEXT NOT NULL,
    density INTEGER NOT NULL,
    recommended INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    message TEXT NOT NULL,
    location TEXT NOT NULL,
    ago TEXT NOT NULL,
    read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS analytics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    footfall INTEGER NOT NULL,
    avg_density INTEGER NOT NULL,
    peak INTEGER NOT NULL,
    sensors_online INTEGER NOT NULL
  );
`);

function seed() {
  const hubs = db.prepare(`INSERT INTO hubs (name, density, status, inflow, outflow, dwell, lat, lng) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const platforms = db.prepare(`INSERT INTO platforms (hub_id, number, load) VALUES (?, ?, ?)`);
  const sensors = db.prepare(`INSERT INTO sensors (hub_id, status, coverage, active_nodes, total_nodes, latency) VALUES (?, ?, ?, ?, ?, ?)`);
  const predictions = db.prepare(`INSERT INTO predictions (hub_id, minute_offset, level) VALUES (?, ?, ?)`);
  const routes = db.prepare(`INSERT INTO routes (origin, destination, name, duration, distance, density, recommended) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const alerts = db.prepare(`INSERT INTO alerts (type, message, location, ago) VALUES (?, ?, ?, ?)`);
  const analytics = db.prepare(`INSERT INTO analytics (ts, footfall, avg_density, peak, sensors_online) VALUES (?, ?, ?, ?, ?)`);

  const hubData = [
    ['Sealdah Station', 92, 'critical', 5200, 4800, 18, 22.5726, 88.3639],
    ['Esplanade', 87, 'high', 4100, 3900, 15, 22.5668, 88.3501],
    ['Howrah Station', 78, 'high', 4820, 4150, 14, 22.5821, 88.3441],
    ['Park Street', 65, 'moderate', 2900, 2700, 12, 22.5594, 88.3510],
    ['Shalimar', 54, 'moderate', 2100, 1950, 11, 22.5657, 88.2920],
    ['Dum Dum Junction', 42, 'low', 1800, 1650, 10, 22.6237, 88.4228]
  ];

  const hubIds = [];
  for (const h of hubData) {
    const info = hubs.run(...h);
    hubIds.push(info.lastInsertRowid);
  }

  // platforms per hub (first hub = Howrah, id=3)
  const howrahId = hubIds[2];
  for (let i = 1; i <= 8; i++) {
    platforms.run(howrahId, i, [68, 82, 45, 72, 58, 85, 34, 62][i - 1]);
  }

  // sensors per hub
  for (const id of hubIds) {
    sensors.run(id, 'online', 98, 18, 18, 14);
  }

  // predictions for Sealdah (id=1): +15, +30, +60 min
  predictions.run(hubIds[0], 15, 93);
  predictions.run(hubIds[0], 30, 88);
  predictions.run(hubIds[0], 60, 70);

  // routes Sealdah -> Esplanade
  routes.run('Sealdah Station', 'Esplanade', 'Recommended', '18 min', '3.2 km', 24, 1);
  routes.run('Sealdah Station', 'Esplanade', 'Alternative', '22 min', '3.8 km', 56, 0);
  routes.run('Sealdah Station', 'Esplanade', 'Via Metro', '20 min', '3.5 km', 65, 0);

  // alerts
  alerts.run('critical', 'Critical crowd at Sealdah', 'Density 92%. Divert crowds now.', '2 min');
  alerts.run('high', 'High congestion at Esplanade', 'Delays up to 15 minutes.', '5 min');
  alerts.run('info', 'New route available', 'Less crowded route via Metro.', '12 min');
  alerts.run('high', 'Howrah platform load', 'Platform 2 at 78%.', '28 min');
  alerts.run('success', 'LiDAR calibration complete', 'All nodes operational.', '1 hr');

  // analytics snapshots
  const now = new Date();
  for (let i = 8; i >= 0; i--) {
    const ts = new Date(now.getTime() - i * 3600 * 1000).toISOString();
    analytics.run(ts, [49, 62, 61, 90, 80, 85, 82, 47, 31][8 - i], [49, 62, 61, 90, 80, 85, 82, 47, 31][8 - i], 92, 98);
  }
}

const count = db.prepare('SELECT COUNT(*) AS c FROM hubs').get().c;
if (count === 0) {
  const insert = db.transaction(() => { seed(); });
  insert();
}

module.exports = db;
