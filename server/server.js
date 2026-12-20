const express = require('express');
const cors = require('cors');
const http = require('http');
const { WebSocketServer } = require('ws');
const path = require('path');
const { init, queryAll, queryOne, run } = require('./db');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

const densityLabel = (v) => (v >= 90 ? 'critical' : v >= 75 ? 'high' : v >= 50 ? 'moderate' : 'low');
const densityColor = (v) => (v >= 90 ? '#ef4444' : v >= 75 ? '#fb8c28' : v >= 50 ? '#f7c93e' : '#4ade80');

const hubCols = ['id', 'name', 'density', 'status', 'inflow', 'outflow', 'dwell', 'lat', 'lng'];
const mapHub = (r) => {
  const o = {};
  hubCols.forEach((c, i) => (o[c] = r[i]));
  o.label = densityLabel(o.density);
  return o;
};

// GET /api/hubs
app.get('/api/hubs', (req, res) => {
  const rows = queryAll(`SELECT id, name, density, status, inflow, outflow, dwell, lat, lng FROM hubs ORDER BY id`);
  res.json(rows.map(mapHub));
});

// GET /api/hubs/:id
app.get('/api/hubs/:id', (req, res) => {
  const r = queryOne(`SELECT id, name, density, status, inflow, outflow, dwell, lat, lng FROM hubs WHERE id = ?`, [req.params.id]);
  if (!r) return res.status(404).json({ error: 'hub not found' });
  res.json(mapHub(r));
});

// GET /api/hubs/:id/platforms
app.get('/api/hubs/:id/platforms', (req, res) => {
  const rows = queryAll(`SELECT number, load FROM platforms WHERE hub_id = ? ORDER BY number`, [req.params.id]);
  res.json(rows.map((r) => ({ number: r[0], load: r[1] })));
});

// GET /api/hubs/:id/sensors
app.get('/api/hubs/:id/sensors', (req, res) => {
  const r = queryOne(`SELECT status, coverage, active_nodes, total_nodes, latency FROM sensors WHERE hub_id = ?`, [req.params.id]);
  if (!r) return res.status(404).json({ error: 'sensors not found' });
  res.json({ status: r[0], coverage: r[1], active_nodes: r[2], total_nodes: r[3], latency: r[4] });
});

// GET /api/predictions
app.get('/api/predictions', (req, res) => {
  const hub = queryOne(`SELECT id, name FROM hubs WHERE name = 'Sealdah Station'`);
  const rows = queryAll(`SELECT minute_offset, level FROM predictions WHERE hub_id = ? ORDER BY minute_offset`, [hub[0]]);
  const nowLevel = queryOne(`SELECT density FROM hubs WHERE id = ?`, [hub[0]])[0];
  res.json({
    hub: hub[1],
    now: nowLevel,
    forecasts: rows.map((r) => ({ offset: r[0], level: r[1] }))
  });
});

// GET /api/routes
app.get('/api/routes', (req, res) => {
  const origin = req.query.origin || 'Sealdah Station';
  const destination = req.query.destination || 'Esplanade';
  const rows = queryAll(`SELECT name, duration, distance, density, recommended FROM routes WHERE origin = ? AND destination = ?`, [origin, destination]);
  res.json(rows.map((r) => ({ name: r[0], duration: r[1], distance: r[2], density: r[3], recommended: !!r[4], label: densityLabel(r[3]) })));
});

// GET /api/lidar
app.get('/api/lidar', (req, res) => {
  const hub = queryOne(`SELECT id FROM hubs WHERE name = 'Sealdah Station'`);
  const s = queryOne(`SELECT status, coverage, active_nodes, total_nodes, latency FROM sensors WHERE hub_id = ?`, [hub[0]]);
  const density = queryOne(`SELECT density FROM hubs WHERE id = ?`, [hub[0]])[0];
  res.json({
    status: s[0],
    coverage: s[1],
    active_nodes: s[2],
    total_nodes: s[3],
    latency: s[4],
    estimate: '2.4M',
    density,
    per_minute: '+184/min',
    zones: [
      { name: 'Concourse', value: '1.1M' },
      { name: 'Platforms 1–4', value: '820K' },
      { name: 'Entrance gates', value: '480K' }
    ]
  });
});

// GET /api/analytics
app.get('/api/analytics', (req, res) => {
  const rows = queryAll(`SELECT ts, footfall, avg_density, peak, sensors_online FROM analytics ORDER BY id`);
  const latest = rows[rows.length - 1];
  const dist = [
    { name: 'Low', value: 18, color: '#2dd4e0' },
    { name: 'Moderate', value: 42, color: '#f7c93e' },
    { name: 'High', value: 26, color: '#fb8c28' },
    { name: 'Critical', value: 14, color: '#ef4444' }
  ];
  res.json({
    today: { footfall: latest[1], avg_density: latest[2], peak: latest[3], sensors_online: latest[4] },
    trend: rows.map((r) => ({ ts: r[0], value: r[2] })),
    distribution: dist
  });
});

// GET /api/alerts
app.get('/api/alerts', (req, res) => {
  const rows = queryAll(`SELECT type, message, location, ago, read FROM alerts ORDER BY id`);
  res.json(rows.map((r) => ({ type: r[0], message: r[1], location: r[2], ago: r[3], read: !!r[4] })));
});

// POST /api/alerts/:id/read
app.post('/api/alerts/:id/read', (req, res) => {
  run(`UPDATE alerts SET read = 1 WHERE id = ?`, [req.params.id]);
  res.json({ ok: true });
});

// POST /api/hubs/:id/density
app.post('/api/hubs/:id/density', (req, res) => {
  const { density } = req.body;
  if (typeof density !== 'number' || density < 0 || density > 100) {
    return res.status(400).json({ error: 'invalid density' });
  }
  run(`UPDATE hubs SET density = ?, status = ? WHERE id = ?`, [density, densityLabel(density), req.params.id]);
  const r = queryOne(`SELECT id, name, density, status FROM hubs WHERE id = ?`, [req.params.id]);
  const o = { id: r[0], name: r[1], density: r[2], status: r[3], label: densityLabel(r[2]) };
  res.json(o);
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server });
const clients = new Set();

function broadcast(payload) {
  const msg = JSON.stringify(payload);
  for (const c of clients) {
    if (c.readyState === 1) c.send(msg);
  }
}

wss.on('connection', (ws) => {
  clients.add(ws);
  ws.on('close', () => clients.delete(ws));
  ws.on('error', () => clients.delete(ws));
  ws.send(JSON.stringify({ type: 'hello', clients: clients.size }));
});

setInterval(() => {
  const hubs = queryAll(`SELECT id, name, density FROM hubs`);
  const updates = [];
  for (const h of hubs) {
    const delta = Math.floor(Math.random() * 7) - 3;
    let next = Math.min(100, Math.max(0, h[2] + delta));
    if (next === h[2]) next = Math.min(100, Math.max(0, h[2] + (delta || 1)));
    run(`UPDATE hubs SET density = ?, status = ? WHERE id = ?`, [next, densityLabel(next), h[0]]);
    updates.push({ id: h[0], name: h[1], density: next, label: densityLabel(next) });
  }
  broadcast({ type: 'crowd_update', hubs: updates, ts: new Date().toISOString() });
}, 3000);

const PORT = process.env.PORT || 3000;
init().then(() => {
  server.listen(PORT, () => {
    console.log(`CrowdFlow API + WS listening on http://localhost:${PORT}`);
  });
}).catch((err) => {
  console.error('Failed to init DB', err);
  process.exit(1);
});

module.exports = app;
