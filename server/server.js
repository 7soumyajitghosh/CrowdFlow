const express = require('express');
const cors = require('cors');
const http = require('http');
const { WebSocketServer } = require('ws');
const path = require('path');
const db = require('./db');

const app = express();
app.use(cors());
app.use(express.json());

app.use(express.static(path.join(__dirname, '..', 'public')));

// Helpers
const densityLabel = (v) => (v >= 90 ? 'critical' : v >= 75 ? 'high' : v >= 50 ? 'moderate' : 'low');

// GET /api/hubs
app.get('/api/hubs', (req, res) => {
  const rows = db.prepare(`SELECT id, name, density, status, inflow, outflow, dwell, lat, lng FROM hubs ORDER BY id`).all();
  res.json(rows.map((r) => ({ ...r, label: densityLabel(r.density) })));
});

// GET /api/hubs/:id
app.get('/api/hubs/:id', (req, res) => {
  const row = db.prepare(`SELECT id, name, density, status, inflow, outflow, dwell, lat, lng FROM hubs WHERE id = ?`).get(req.params.id);
  if (!row) return res.status(404).json({ error: 'hub not found' });
  res.json({ ...row, label: densityLabel(row.density) });
});

// GET /api/hubs/:id/platforms
app.get('/api/hubs/:id/platforms', (req, res) => {
  const rows = db.prepare(`SELECT number, load FROM platforms WHERE hub_id = ? ORDER BY number`).all(req.params.id);
  res.json(rows);
});

// GET /api/hubs/:id/sensors
app.get('/api/hubs/:id/sensors', (req, res) => {
  const row = db.prepare(`SELECT status, coverage, active_nodes, total_nodes, latency FROM sensors WHERE hub_id = ?`).get(req.params.id);
  if (!row) return res.status(404).json({ error: 'sensors not found' });
  res.json(row);
});

// GET /api/predictions
app.get('/api/predictions', (req, res) => {
  const hub = db.prepare(`SELECT id, name FROM hubs WHERE name = 'Sealdah Station'`).get();
  const rows = db.prepare(`SELECT minute_offset, level FROM predictions WHERE hub_id = ? ORDER BY minute_offset`).all(hub.id);
  const nowLevel = db.prepare(`SELECT density FROM hubs WHERE id = ?`).get(hub.id).density;
  res.json({ hub: hub.name, now: nowLevel, forecasts: rows.map((r) => ({ offset: r.minute_offset, level: r.level })) });
});

// GET /api/routes
app.get('/api/routes', (req, res) => {
  const origin = req.query.origin || 'Sealdah Station';
  const destination = req.query.destination || 'Esplanade';
  const rows = db.prepare(`SELECT name, duration, distance, density, recommended FROM routes WHERE origin = ? AND destination = ?`).all(origin, destination);
  res.json(rows.map((r) => ({ ...r, label: densityLabel(r.density) })));
});

// GET /api/lidar
app.get('/api/lidar', (req, res) => {
  const hub = db.prepare(`SELECT id FROM hubs WHERE name = 'Sealdah Station'`).get();
  const s = db.prepare(`SELECT status, coverage, active_nodes, total_nodes, latency FROM sensors WHERE hub_id = ?`).get(hub.id);
  const density = db.prepare(`SELECT density FROM hubs WHERE id = ?`).get(hub.id).density;
  res.json({
    status: s.status,
    coverage: s.coverage,
    active_nodes: s.active_nodes,
    total_nodes: s.total_nodes,
    latency: s.latency,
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
  const rows = db.prepare(`SELECT ts, footfall, avg_density, peak, sensors_online FROM analytics ORDER BY id`).all();
  const latest = rows[rows.length - 1];
  const dist = [
    { name: 'Low', value: 18, color: '#2dd4e0' },
    { name: 'Moderate', value: 42, color: '#f7c93e' },
    { name: 'High', value: 26, color: '#fb8c28' },
    { name: 'Critical', value: 14, color: '#ef4444' }
  ];
  res.json({
    today: {
      footfall: latest.footfall,
      avg_density: latest.avg_density,
      peak: latest.peak,
      sensors_online: latest.sensors_online
    },
    trend: rows.map((r) => ({ ts: r.ts, value: r.avg_density })),
    distribution: dist
  });
});

// GET /api/alerts
app.get('/api/alerts', (req, res) => {
  const rows = db.prepare(`SELECT type, message, location, ago, read FROM alerts ORDER BY id`).all();
  res.json(rows);
});

// POST /api/alerts/:id/read
app.post('/api/alerts/:id/read', (req, res) => {
  db.prepare(`UPDATE alerts SET read = 1 WHERE id = ?`).run(req.params.id);
  res.json({ ok: true });
});

// POST /api/hubs/:id/density (simulate manual update)
app.post('/api/hubs/:id/density', (req, res) => {
  const { density } = req.body;
  if (typeof density !== 'number' || density < 0 || density > 100) {
    return res.status(400).json({ error: 'invalid density' });
  }
  db.prepare(`UPDATE hubs SET density = ?, status = ? WHERE id = ?`).run(density, densityLabel(density), req.params.id);
  const row = db.prepare(`SELECT id, name, density, status FROM hubs WHERE id = ?`).get(req.params.id);
  return res.json({ ...row, label: densityLabel(row.density) });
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

// Simulate live crowd fluctuations and broadcast every 3 seconds
setInterval(() => {
  const hubs = db.prepare(`SELECT id, name, density FROM hubs`).all();
  const updates = [];
  for (const h of hubs) {
    const delta = Math.floor(Math.random() * 7) - 3;
    let next = Math.min(100, Math.max(0, h.density + delta));
    if (next === h.density) next = Math.min(100, Math.max(0, h.density + (delta || 1)));
    db.prepare(`UPDATE hubs SET density = ?, status = ? WHERE id = ?`).run(next, densityLabel(next), h.id);
    updates.push({ id: h.id, name: h.name, density: next, label: densityLabel(next) });
  }
  broadcast({ type: 'crowd_update', hubs: updates, ts: new Date().toISOString() });
}, 3000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`CrowdFlow API + WS listening on http://localhost:${PORT}`);
});

module.exports = app;
