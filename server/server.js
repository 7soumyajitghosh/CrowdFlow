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
  validatePlatformLoad,
  parsePositiveId,
  computeNextDensity,
  mapHubRow,
  computeDistribution,
  computeRoutesForPair,
  computeHubPredictions,
  validateAlertInput,
  formatCSV,
  recommendedActionForDensity
} from './logic.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const app = express();
app.use(cors());
app.use(express.json({ limit: '64kb' }));
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
app.use(express.static(PUBLIC_DIR));

let simulationEnabled = true;

function logShiftAction(actor, action, target, detail) {
  run(
    `INSERT INTO shift_log (actor, action, target, detail) VALUES (?, ?, ?, ?)`,
    [String(actor || 'Operator').slice(0, 60), String(action).slice(0, 60), String(target).slice(0, 80), String(detail).slice(0, 220)]
  );
  const r = queryOne(
    `SELECT id, actor, action, target, detail, created_at FROM shift_log ORDER BY id DESC LIMIT 1`
  );
  return r
    ? { id: r[0], actor: r[1], action: r[2], target: r[3], detail: r[4], created_at: r[5] }
    : null;
}

function getAllHubs() {
  return queryAll(
    `SELECT id, name, density, status, inflow, outflow, dwell, lat, lng FROM hubs ORDER BY id`
  ).map(mapHubRow);
}

function getActiveDiversions() {
  return queryAll(
    `SELECT id, hub_id, hub_name, note, active, created_at, cleared_at FROM diversions ORDER BY active DESC, id DESC LIMIT 20`
  ).map((r) => ({
    id: r[0],
    hub_id: r[1],
    hub_name: r[2],
    note: r[3],
    active: Boolean(r[4]),
    created_at: r[5],
    cleared_at: r[6]
  }));
}

app.get('/api/hubs', (req, res) => {
  res.json(getAllHubs());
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

app.post('/api/hubs/:id/platforms/:number', (req, res) => {
  const hubId = parsePositiveId(req.params.id);
  const num = parsePositiveId(req.params.number);
  if (!hubId || !num) return res.status(400).json({ error: 'invalid hub or platform number' });
  const { load, notify } = req.body ?? {};
  if (!validatePlatformLoad(load)) {
    return res.status(400).json({ error: 'invalid platform load (0..100)' });
  }
  const hub = queryOne(`SELECT id, name FROM hubs WHERE id = ?`, [hubId]);
  if (!hub) return res.status(404).json({ error: 'hub not found' });
  const existing = queryOne(`SELECT id FROM platforms WHERE hub_id = ? AND number = ?`, [hubId, num]);
  if (!existing) return res.status(404).json({ error: 'platform not found' });
  const rounded = Math.round(load);
  run(`UPDATE platforms SET load = ? WHERE hub_id = ? AND number = ?`, [rounded, hubId, num]);
  const updated = {
    hub_id: hubId,
    number: num,
    load: rounded,
    label: densityLabel(rounded),
    color: densityColor(rounded)
  };
  const logEntry = logShiftAction(
    'Dispatch',
    'Platform adjusted',
    `${hub[1]} · P${String(num).padStart(2, '0')}`,
    `Platform occupancy set to ${rounded}% (${updated.label}).`
  );

  let createdAlert = null;
  if (notify && rounded >= 75) {
    const type = rounded >= 90 ? 'critical' : 'high';
    const msg = `${hub[1]} platform ${num} at ${rounded}%`;
    const detail = recommendedActionForDensity(rounded);
    run(`INSERT INTO alerts (type, message, location, ago) VALUES (?, ?, ?, ?)`, [type, msg, detail, 'just now']);
    const ar = queryOne(`SELECT id, type, message, location, ago, read FROM alerts ORDER BY id DESC LIMIT 1`);
    if (ar) {
      createdAlert = { id: ar[0], type: ar[1], message: ar[2], location: ar[3], ago: ar[4], read: Boolean(ar[5]) };
    }
  }
  save();

  broadcast({ type: 'platform_update', platform: updated, log: logEntry });
  if (createdAlert) broadcast({ type: 'alert_created', alert: createdAlert });
  res.json({ platform: updated, alert: createdAlert, log: logEntry });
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
  const r = queryOne(
    `SELECT id, name, density, status, inflow, outflow, dwell, lat, lng FROM hubs WHERE name = ?`,
    [hubName]
  );
  if (!r) return res.status(404).json({ error: 'hub not found' });
  const hub = mapHubRow(r);
  const rows = queryAll(
    `SELECT minute_offset, level FROM predictions WHERE hub_id = ? ORDER BY minute_offset`,
    [hub.id]
  );
  const forecasts = rows.length
    ? rows.map((row) => ({ offset: row[0], level: row[1], action: recommendedActionForDensity(row[1]) }))
    : computeHubPredictions(hub).map((f) => ({ ...f, action: recommendedActionForDensity(f.level) }));
  res.json({
    hub: hub.name,
    hub_id: hub.id,
    now: hub.density,
    action: recommendedActionForDensity(hub.density),
    forecasts
  });
});

app.get('/api/routes', (req, res) => {
  const origin = typeof req.query.origin === 'string' && req.query.origin.trim()
    ? req.query.origin.trim()
    : 'Sealdah Station';
  const destination = typeof req.query.destination === 'string' && req.query.destination.trim()
    ? req.query.destination.trim()
    : 'Esplanade';
  const allHubs = getAllHubs();
  const originHub = allHubs.find((h) => h.name === origin);
  const destHub = allHubs.find((h) => h.name === destination);
  if (!originHub || !destHub) {
    return res.status(404).json({ error: 'origin or destination hub not found' });
  }
  if (originHub.id === destHub.id) {
    return res.json([]);
  }
  res.json(computeRoutesForPair(originHub, destHub, allHubs));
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
    `SELECT id, type, message, location, ago, read FROM alerts ORDER BY id DESC`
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

app.post('/api/alerts', (req, res) => {
  const checked = validateAlertInput(req.body);
  if (!checked.ok) return res.status(400).json({ error: checked.error });
  const { type, message, location } = checked.value;
  run(`INSERT INTO alerts (type, message, location, ago) VALUES (?, ?, ?, ?)`, [
    type,
    message,
    location,
    'just now'
  ]);
  const r = queryOne(`SELECT id, type, message, location, ago, read FROM alerts ORDER BY id DESC LIMIT 1`);
  const alert = {
    id: r[0],
    type: r[1],
    message: r[2],
    location: r[3],
    ago: r[4],
    read: Boolean(r[5])
  };
  const logEntry = logShiftAction('Operator', 'Alert logged', alert.type.toUpperCase(), `${alert.message} — ${alert.location}`);
  save();
  broadcast({ type: 'alert_created', alert, log: logEntry });
  res.status(201).json({ alert, log: logEntry });
});

app.post('/api/alerts/read-all', (req, res) => {
  const result = run(`UPDATE alerts SET read = 1 WHERE read = 0`);
  const logEntry = result.changes > 0
    ? logShiftAction('Operator', 'Alerts cleared', 'Queue', `Marked ${result.changes} alerts as read.`)
    : null;
  save();
  broadcast({ type: 'alerts_sync', log: logEntry });
  res.json({ ok: true, updated: result.changes, log: logEntry });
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

app.post('/api/alerts/:id/reopen', (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ error: 'invalid alert id' });
  const existing = queryOne(`SELECT id FROM alerts WHERE id = ?`, [id]);
  if (!existing) return res.status(404).json({ error: 'alert not found' });
  run(`UPDATE alerts SET read = 0 WHERE id = ?`, [id]);
  save();
  res.json({ ok: true, id });
});

app.delete('/api/alerts/:id', (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ error: 'invalid alert id' });
  const existing = queryOne(`SELECT id, message FROM alerts WHERE id = ?`, [id]);
  if (!existing) return res.status(404).json({ error: 'alert not found' });
  run(`DELETE FROM alerts WHERE id = ?`, [id]);
  const logEntry = logShiftAction('Operator', 'Alert removed', `#${id}`, existing[1]);
  save();
  broadcast({ type: 'alert_deleted', id, log: logEntry });
  res.json({ ok: true, id, log: logEntry });
});

app.post('/api/hubs/:id/density', (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ error: 'invalid hub id' });
  const { density, reason } = req.body ?? {};
  if (!validateDensity(density)) {
    return res.status(400).json({ error: 'invalid density' });
  }
  const existing = queryOne(`SELECT id, name, density FROM hubs WHERE id = ?`, [id]);
  if (!existing) return res.status(404).json({ error: 'hub not found' });
  const rounded = Math.round(density);
  run(`UPDATE hubs SET density = ?, status = ? WHERE id = ?`, [
    rounded,
    densityLabel(rounded),
    id
  ]);
  const cleanReason = typeof reason === 'string' && reason.trim()
    ? reason.trim().slice(0, 120)
    : 'Manual control-room calibration';
  const logEntry = logShiftAction(
    'Dispatch',
    'Density override',
    existing[1],
    `${existing[2]}% → ${rounded}% (${cleanReason})`
  );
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
  broadcast({ type: 'crowd_update', hubs: [updated], log: logEntry, ts: new Date().toISOString() });
  res.json({ ...updated, log: logEntry });
});

app.get('/api/diversions', (req, res) => {
  res.json(getActiveDiversions());
});

app.post('/api/diversions', (req, res) => {
  const hubId = parsePositiveId(req.body?.hub_id);
  const noteRaw = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
  if (!hubId) return res.status(400).json({ error: 'valid hub_id required' });
  const hub = queryOne(`SELECT id, name, density FROM hubs WHERE id = ?`, [hubId]);
  if (!hub) return res.status(404).json({ error: 'hub not found' });
  const note = (noteRaw || `Divert surface arrivals away from ${hub[1]} via Metro interchange.`).slice(0, 160);

  // Close any prior active diversion on same hub so duplicates don't pile up
  run(`UPDATE diversions SET active = 0, cleared_at = datetime('now') WHERE hub_id = ? AND active = 1`, [hubId]);
  run(`INSERT INTO diversions (hub_id, hub_name, note, active) VALUES (?, ?, ?, 1)`, [hubId, hub[1], note]);
  run(`INSERT INTO alerts (type, message, location, ago) VALUES (?, ?, ?, ?)`, [
    hub[2] >= 90 ? 'critical' : 'high',
    `Diversion active: ${hub[1]}`,
    note,
    'just now'
  ]);
  const ar = queryOne(`SELECT id, type, message, location, ago, read FROM alerts ORDER BY id DESC LIMIT 1`);
  const createdAlert = ar
    ? { id: ar[0], type: ar[1], message: ar[2], location: ar[3], ago: ar[4], read: Boolean(ar[5]) }
    : null;
  const logEntry = logShiftAction('Dispatch', 'Diversion active', hub[1], note);
  save();

  const diversions = getActiveDiversions();
  broadcast({ type: 'diversion_update', diversions, log: logEntry });
  if (createdAlert) broadcast({ type: 'alert_created', alert: createdAlert });
  res.status(201).json({ diversions, alert: createdAlert, log: logEntry });
});

app.post('/api/diversions/:id/clear', (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ error: 'invalid diversion id' });
  const existing = queryOne(`SELECT id, hub_name FROM diversions WHERE id = ? AND active = 1`, [id]);
  if (!existing) return res.status(404).json({ error: 'active diversion not found' });
  run(`UPDATE diversions SET active = 0, cleared_at = datetime('now') WHERE id = ?`, [id]);
  const logEntry = logShiftAction('Dispatch', 'Diversion cleared', existing[1], 'Normal station flow restored.');
  save();
  const diversions = getActiveDiversions();
  broadcast({ type: 'diversion_update', diversions, log: logEntry });
  res.json({ ok: true, diversions, log: logEntry });
});

app.get('/api/shift-log', (req, res) => {
  const rows = queryAll(
    `SELECT id, actor, action, target, detail, created_at FROM shift_log ORDER BY id DESC LIMIT 25`
  );
  res.json(
    rows.map((r) => ({
      id: r[0],
      actor: r[1],
      action: r[2],
      target: r[3],
      detail: r[4],
      created_at: r[5]
    }))
  );
});

app.get('/api/simulation', (req, res) => {
  res.json({ enabled: simulationEnabled });
});

app.post('/api/simulation', (req, res) => {
  const enabled = req.body?.enabled;
  if (typeof enabled !== 'boolean') {
    return res.status(400).json({ error: 'enabled must be a boolean' });
  }
  simulationEnabled = enabled;
  const logEntry = logShiftAction(
    'Control Room',
    enabled ? 'Stream resumed' : 'Stream paused',
    'Auto-telemetry',
    enabled ? '3-second live drift resumed.' : 'Telemetry held steady for manual entry.'
  );
  save();
  broadcast({ type: 'simulation_state', enabled: simulationEnabled, log: logEntry });
  res.json({ enabled: simulationEnabled, log: logEntry });
});

app.get('/api/export/csv', (req, res) => {
  const hubs = getAllHubs();
  const activeDivHubIds = new Set(getActiveDiversions().filter((d) => d.active).map((d) => d.hub_id));
  const headers = ['Hub', 'Density %', 'Band', 'Inflow/hr', 'Outflow/hr', 'Dwell min', 'Active Diversion', 'Lat', 'Lng'];
  const rows = hubs.map((h) => [
    h.name,
    h.density,
    h.label,
    h.inflow,
    h.outflow,
    h.dwell,
    activeDivHubIds.has(h.id) ? 'Yes' : 'No',
    h.lat,
    h.lng
  ]);
  const csv = formatCSV(headers, rows);
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="crowdflow-snapshot-${stamp}.csv"`);
  res.send(csv);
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
  ws.send(JSON.stringify({ type: 'hello', clients: clients.size, simulation: simulationEnabled }));
});

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

init()
  .then(() => {
    setInterval(() => {
      if (!simulationEnabled) return;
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
