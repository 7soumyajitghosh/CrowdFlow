import express from 'express';
import cors from 'cors';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { init, queryAll, queryOne, run, save } from './db.js';
import {
  densityLabel,
  densityColor,
  validateDensity,
  parsePositiveId,
  computeNextDensity,
  mapHubRow,
  computeDistribution
} from './logic.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(PUBLIC_DIR));

app.get('/api/hubs', (req, res) => {
  const rows = queryAll(
    `SELECT id, name, density, status, inflow, outflow, dwell, lat, lng FROM hubs ORDER BY id`
  );
  res.json(rows.map(mapHubRow));
});

app.get('/api/hubs/:id', (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ error: 'invalid hub id' });
  const r = queryOne(
    `SELECT id, name, density, status, inflow, outflow, dwell, lat, lng FROM hubs WHERE id = ?`,
    [id]
  );
  if (!r) return res.status(404).json({ error: 'hub not found' });
  res.json(mapHubRow(r));
});

app.get('/api/hubs/:id/platforms', (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ error: 'invalid hub id' });
  const rows = queryAll(`SELECT number, load FROM platforms WHERE hub_id = ? ORDER BY number`, [id]);
  res.json(rows.map((r) => ({ number: r[0], load: r[1], label: densityLabel(r[1]), color: densityColor(r[1]) })));
});

app.get('/api/hubs/:id/sensors', (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ error: 'invalid hub id' });
  const r = queryOne(
    `SELECT status, coverage, active_nodes, total_nodes, latency FROM sensors WHERE hub_id = ?`,
    [id]
  );
  if (!r) return res.status(404).json({ error: 'sensors not found' });
  res.json({ status: r[0], coverage: r[1], active_nodes: r[2], total_nodes: r[3], latency: r[4] });
});

app.get('/api/predictions', (req, res) => {
  const hubName = typeof req.query.hub === 'string' && req.query.hub.trim()
    ? req.query.hub.trim()
    : 'Sealdah Station';
  const hub = queryOne(`SELECT id, name, density FROM hubs WHERE name = ?`, [hubName]);
  if (!hub) return res.status(404).json({ error: 'hub not found' });
  const rows = queryAll(
    `SELECT minute_offset, level FROM predictions WHERE hub_id = ? ORDER BY minute_offset`,
    [hub[0]]
  );
  res.json({
    hub: hub[1],
    now: hub[2],
    forecasts: rows.map((r) => ({ offset: r[0], level: r[1] }))
  });
});

app.get('/api/routes', (req, res) => {
  const origin = typeof req.query.origin === 'string' && req.query.origin.trim()
    ? req.query.origin.trim()
    : 'Sealdah Station';
  const destination = typeof req.query.destination === 'string' && req.query.destination.trim()
    ? req.query.destination.trim()
    : 'Esplanade';
  const rows = queryAll(
    `SELECT name, duration, distance, density, recommended FROM routes WHERE origin = ? AND destination = ? ORDER BY recommended DESC, density ASC`,
    [origin, destination]
  );
  res.json(
    rows.map((r) => ({
      name: r[0],
      duration: r[1],
      distance: r[2],
      density: r[3],
      recommended: Boolean(r[4]),
      label: densityLabel(r[3]),
      color: densityColor(r[3])
    }))
  );
});

app.get('/api/lidar', (req, res) => {
  const hub = queryOne(`SELECT id, density FROM hubs WHERE name = 'Sealdah Station'`);
  if (!hub) return res.status(404).json({ error: 'hub not found' });
  const s = queryOne(
    `SELECT status, coverage, active_nodes, total_nodes, latency FROM sensors WHERE hub_id = ?`,
    [hub[0]]
  );
  if (!s) return res.status(404).json({ error: 'sensors not found' });
  res.json({
    status: s[0],
    coverage: s[1],
    active_nodes: s[2],
    total_nodes: s[3],
    latency: s[4],
    estimate: '2.4M',
    density: hub[1],
    per_minute: '+184/min',
    zones: [
      { name: 'Concourse', value: '1.1M' },
      { name: 'Platforms 1–4', value: '820K' },
      { name: 'Entrance gates', value: '480K' }
    ]
  });
});

app.get('/api/analytics', (req, res) => {
  const rows = queryAll(
    `SELECT ts, footfall, avg_density, peak, sensors_online FROM analytics ORDER BY id`
  );
  const hubRows = queryAll(`SELECT density FROM hubs`);
  const densities = hubRows.map((r) => r[0]);
  const avgNow = densities.length
    ? Math.round(densities.reduce((s, v) => s + v, 0) / densities.length)
    : 68;
  const peakNow = densities.length ? Math.max(...densities) : 92;
  const latest = rows[rows.length - 1];
  const dist = computeDistribution(densities);
  res.json({
    today: {
      footfall: latest ? latest[1] : 2400000,
      avg_density: avgNow,
      peak: Math.max(latest ? latest[3] : 92, peakNow),
      sensors_online: latest ? latest[4] : 98
    },
    trend: rows.map((r) => ({ ts: r[0], value: r[2] })),
    distribution: dist
  });
});

app.get('/api/alerts', (req, res) => {
  const rows = queryAll(
    `SELECT id, type, message, location, ago, read FROM alerts ORDER BY id`
  );
  res.json(
    rows.map((r) => ({
      id: r[0],
      type: r[1],
      message: r[2],
      location: r[3],
      ago: r[4],
      read: Boolean(r[5])
    }))
  );
});

app.post('/api/alerts/read-all', (req, res) => {
  const result = run(`UPDATE alerts SET read = 1 WHERE read = 0`);
  save();
  res.json({ ok: true, updated: result.changes });
});

app.post('/api/alerts/:id/read', (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ error: 'invalid alert id' });
  const existing = queryOne(`SELECT id FROM alerts WHERE id = ?`, [id]);
  if (!existing) return res.status(404).json({ error: 'alert not found' });
  run(`UPDATE alerts SET read = 1 WHERE id = ?`, [id]);
  save();
  res.json({ ok: true, id });
});

app.post('/api/hubs/:id/density', (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ error: 'invalid hub id' });
  const { density } = req.body ?? {};
  if (!validateDensity(density)) {
    return res.status(400).json({ error: 'invalid density' });
  }
  const existing = queryOne(`SELECT id FROM hubs WHERE id = ?`, [id]);
  if (!existing) return res.status(404).json({ error: 'hub not found' });
  const rounded = Math.round(density);
  run(`UPDATE hubs SET density = ?, status = ? WHERE id = ?`, [
    rounded,
    densityLabel(rounded),
    id
  ]);
  save();
  const r = queryOne(`SELECT id, name, density, status FROM hubs WHERE id = ?`, [id]);
  const updated = {
    id: r[0],
    name: r[1],
    density: r[2],
    status: r[3],
    label: densityLabel(r[2]),
    color: densityColor(r[2])
  };
  broadcast({ type: 'crowd_update', hubs: [updated], ts: new Date().toISOString() });
  res.json(updated);
});

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'not found' });
});

app.use((req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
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

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

init()
  .then(() => {
    setInterval(() => {
      const hubs = queryAll(`SELECT id, name, density FROM hubs ORDER BY id`);
      const updates = [];
      for (const h of hubs) {
        const next = computeNextDensity(h[2]);
        run(`UPDATE hubs SET density = ?, status = ? WHERE id = ?`, [
          next,
          densityLabel(next),
          h[0]
        ]);
        updates.push({
          id: h[0],
          name: h[1],
          density: next,
          label: densityLabel(next),
          color: densityColor(next)
        });
      }
      broadcast({ type: 'crowd_update', hubs: updates, ts: new Date().toISOString() });
    }, 3000);

    server.listen(PORT, HOST, () => {
      console.log(`CrowdFlow API + WS listening on http://${HOST}:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Failed to init DB', err);
    process.exit(1);
  });

export default app;
