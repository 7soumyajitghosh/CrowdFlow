const STORAGE_KEY = 'crowdflow-local-v1';

const ALERT_TYPES = ['critical', 'high', 'info', 'success'];

function densityLabel(v) {
  if (v >= 90) return 'critical';
  if (v >= 75) return 'high';
  if (v >= 50) return 'moderate';
  return 'low';
}

function densityColor(v) {
  if (v >= 90) return '#dc4a3d';
  if (v >= 75) return '#df7230';
  if (v >= 50) return '#d9a12b';
  return '#2ea06c';
}

function recommendedAction(density) {
  if (density >= 90) return 'Activate entry throttling and divert surface arrivals.';
  if (density >= 75) return 'Open auxiliary exit gates and push diversion signage.';
  if (density >= 50) return 'Maintain normal platform dispatch; monitor inflow delta.';
  return 'Nominal flow. Standard staffing sufficient.';
}

function validateRange(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
}

function parsePositiveId(raw) {
  const str = String(raw ?? '').trim();
  if (!/^\d+$/.test(str)) return null;
  const num = Number(str);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

function computeNextDensity(current) {
  const base = Number.isFinite(current) ? current : 50;
  const delta = Math.floor(Math.random() * 7) - 3;
  let next = Math.min(100, Math.max(0, Math.round(base + delta)));
  if (next === base) {
    next = Math.min(100, Math.max(0, base + (delta === 0 ? 1 : -delta)));
  }
  return next;
}

function enrichHub(hub) {
  return {
    ...hub,
    status: densityLabel(hub.density),
    label: densityLabel(hub.density),
    color: densityColor(hub.density)
  };
}

function computeDistribution(densities) {
  if (!Array.isArray(densities) || densities.length === 0) {
    return [
      { name: 'Low', value: 18, color: '#2ea06c' },
      { name: 'Moderate', value: 42, color: '#d9a12b' },
      { name: 'High', value: 26, color: '#df7230' },
      { name: 'Critical', value: 14, color: '#dc4a3d' }
    ];
  }
  const counts = { low: 0, moderate: 0, high: 0, critical: 0 };
  for (const d of densities) counts[densityLabel(d)] += 1;
  const total = densities.length;
  const pct = [
    { name: 'Low', value: Math.round((counts.low / total) * 100), color: '#2ea06c' },
    { name: 'Moderate', value: Math.round((counts.moderate / total) * 100), color: '#d9a12b' },
    { name: 'High', value: Math.round((counts.high / total) * 100), color: '#df7230' },
    { name: 'Critical', value: Math.round((counts.critical / total) * 100), color: '#dc4a3d' }
  ];
  const diff = 100 - pct.reduce((s, b) => s + b.value, 0);
  if (diff !== 0) {
    let maxIdx = 0;
    for (let i = 1; i < pct.length; i++) {
      if (pct[i].value > pct[maxIdx].value) maxIdx = i;
    }
    pct[maxIdx].value += diff;
  }
  return pct;
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function computeRoutesForPair(originHub, destHub, allHubs) {
  if (!originHub || !destHub || originHub.id === destHub.id) return [];
  const straightKm = Math.max(1.2, haversineKm(originHub.lat, originHub.lng, destHub.lat, destHub.lng) * 1.35);
  const avgLoad = Math.round((originHub.density + destHub.density) / 2);
  const candidates = allHubs.filter((h) => h.id !== originHub.id && h.id !== destHub.id);
  const calmest = candidates.length
    ? candidates.reduce((best, h) => (h.density < best.density ? h : best), candidates[0])
    : null;

  const directDensity = Math.min(98, Math.max(12, Math.round(avgLoad * 0.92)));
  const metroDensity = Math.min(95, Math.max(14, Math.round(avgLoad * 0.68)));
  const bypassBase = calmest ? (calmest.density + avgLoad * 0.45) / 1.45 : avgLoad * 0.55;
  const bypassDensity = Math.min(92, Math.max(10, Math.round(bypassBase * 0.85)));

  const directMins = Math.max(8, Math.round(straightKm * 4.2 + directDensity * 0.14));
  const metroMins = Math.max(7, Math.round(straightKm * 3.5 + metroDensity * 0.08 + 3));
  const bypassKm = straightKm * 1.24;
  const bypassMins = Math.max(10, Math.round(bypassKm * 4.0 + bypassDensity * 0.06));

  const options = [
    {
      name: 'Direct corridor',
      duration: `${directMins} min`,
      durationMins: directMins,
      distance: `${straightKm.toFixed(1)} km`,
      density: directDensity,
      via: 'Surface arterial'
    },
    {
      name: 'Via Metro link',
      duration: `${metroMins} min`,
      durationMins: metroMins,
      distance: `${(straightKm * 1.08).toFixed(1)} km`,
      density: metroDensity,
      via: 'Underground interchange'
    },
    {
      name: calmest ? `Via ${calmest.name.replace(' Junction', '').replace(' Station', '')}` : 'Bypass loop',
      duration: `${bypassMins} min`,
      durationMins: bypassMins,
      distance: `${bypassKm.toFixed(1)} km`,
      density: bypassDensity,
      via: calmest ? `Transfer through ${calmest.name}` : 'Low-load perimeter'
    }
  ];

  let bestIdx = 0;
  let bestScore = Infinity;
  options.forEach((opt, idx) => {
    const score = opt.durationMins * 0.55 + opt.density * 0.45;
    if (score < bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  });

  return options
    .map((opt, idx) => ({
      name: opt.name,
      duration: opt.duration,
      distance: opt.distance,
      density: opt.density,
      via: opt.via,
      recommended: idx === bestIdx,
      label: densityLabel(opt.density),
      color: densityColor(opt.density)
    }))
    .sort((a, b) => Number(b.recommended) - Number(a.recommended) || a.density - b.density);
}

function computeHubPredictions(hub) {
  const now = Number.isFinite(hub?.density) ? Math.round(hub.density) : 65;
  const clamp = (v) => Math.min(99, Math.max(8, Math.round(v)));
  const inflowRatio = hub?.outflow > 0 ? hub.inflow / hub.outflow : 1;
  const pressure = (inflowRatio - 1) * 45;
  const peak15 = now >= 85 ? now + 2 : now + Math.max(2, Math.round(pressure + 4));
  const mid30 = now >= 85 ? now - 4 : now + Math.round(pressure - 1);
  const cool60 = now >= 75 ? now - 16 : now - 8;
  return [
    { offset: 15, level: clamp(peak15), action: recommendedAction(clamp(peak15)) },
    { offset: 30, level: clamp(mid30), action: recommendedAction(clamp(mid30)) },
    { offset: 60, level: clamp(cool60), action: recommendedAction(clamp(cool60)) }
  ];
}

function escapeCsvCell(val) {
  const raw = String(val ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`;
  return safe;
}

function createInitialData() {
  const now = Date.now();
  const trendValues = [49, 62, 61, 90, 80, 85, 82, 47, 31];
  const hourlyFootfall = [180000, 420000, 690000, 1080000, 1410000, 1760000, 2060000, 2270000, 2400000];
  return {
    simulationEnabled: true,
    nextAlertId: 6,
    nextDiversionId: 1,
    nextLogId: 3,
    hubs: [
      { id: 1, name: 'Sealdah Station', density: 92, status: 'critical', inflow: 5200, outflow: 4800, dwell: 18, lat: 22.5726, lng: 88.3639 },
      { id: 2, name: 'Esplanade', density: 87, status: 'high', inflow: 4100, outflow: 3900, dwell: 15, lat: 22.5668, lng: 88.3501 },
      { id: 3, name: 'Howrah Station', density: 78, status: 'high', inflow: 4820, outflow: 4150, dwell: 14, lat: 22.5821, lng: 88.3441 },
      { id: 4, name: 'Park Street', density: 65, status: 'moderate', inflow: 2900, outflow: 2700, dwell: 12, lat: 22.5594, lng: 88.351 },
      { id: 5, name: 'Shalimar', density: 54, status: 'moderate', inflow: 2100, outflow: 1950, dwell: 11, lat: 22.5657, lng: 88.292 },
      { id: 6, name: 'Dum Dum Junction', density: 42, status: 'low', inflow: 1800, outflow: 1650, dwell: 10, lat: 22.6237, lng: 88.4228 }
    ],
    platforms: [68, 82, 45, 72, 58, 85, 34, 62].map((load, i) => ({
      hub_id: 3,
      number: i + 1,
      load
    })),
    sensors: [1, 2, 3, 4, 5, 6].map((hub_id) => ({
      hub_id,
      status: 'online',
      coverage: 98,
      active_nodes: 18,
      total_nodes: 18,
      latency: 14
    })),
    alerts: [
      { id: 5, type: 'success', message: 'LiDAR calibration complete', location: 'All nodes operational.', ago: '1 hr', read: false },
      { id: 4, type: 'high', message: 'Howrah platform load', location: 'Platform 2 at 78%.', ago: '28 min', read: false },
      { id: 3, type: 'info', message: 'New route available', location: 'Less crowded route via Metro.', ago: '12 min', read: false },
      { id: 2, type: 'high', message: 'High congestion at Esplanade', location: 'Delays up to 15 minutes.', ago: '5 min', read: false },
      { id: 1, type: 'critical', message: 'Critical crowd at Sealdah', location: 'Density 92%. Divert crowds now.', ago: '2 min', read: false }
    ],
    diversions: [],
    shiftLog: [
      {
        id: 2,
        actor: 'Auto-Monitor',
        action: 'Threshold watch',
        target: 'Sealdah Station',
        detail: 'Elevated evening rush inflow detected; diversion standby active.',
        created_at: new Date(now - 10 * 60 * 1000).toISOString()
      },
      {
        id: 1,
        actor: 'Control Room',
        action: 'Shift opened',
        target: 'Kolkata Network',
        detail: 'All 6 transit hubs and 108 LiDAR nodes verified online.',
        created_at: new Date(now - 30 * 60 * 1000).toISOString()
      }
    ],
    analytics: trendValues.map((avg_density, i) => ({
      ts: new Date(now - (trendValues.length - 1 - i) * 3600 * 1000).toISOString(),
      footfall: hourlyFootfall[i],
      avg_density,
      peak: 92,
      sensors_online: 98
    }))
  };
}

function loadStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.hubs) && Array.isArray(parsed.alerts) && Array.isArray(parsed.platforms)) {
        return parsed;
      }
    }
  } catch {
    // Fall through to seed
  }
  return createInitialData();
}

let db = loadStore();

function saveStore() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {
    // Ignore storage quota issues
  }
}

function addShiftLog(actor, action, target, detail) {
  const entry = {
    id: db.nextLogId++,
    actor: String(actor || 'Operator').slice(0, 60),
    action: String(action).slice(0, 60),
    target: String(target).slice(0, 80),
    detail: String(detail).slice(0, 220),
    created_at: new Date().toISOString()
  };
  db.shiftLog = [entry, ...db.shiftLog].slice(0, 25);
  return entry;
}

function parseBody(opts) {
  if (!opts || !opts.body) return {};
  if (typeof opts.body === 'string') {
    try {
      return JSON.parse(opts.body);
    } catch {
      return {};
    }
  }
  return opts.body;
}

export function tickLocalHubs() {
  if (!db.simulationEnabled) return null;
  const updates = db.hubs.map((h) => {
    const next = computeNextDensity(h.density);
    h.density = next;
    h.status = densityLabel(next);
    return {
      id: h.id,
      name: h.name,
      density: next,
      label: densityLabel(next),
      color: densityColor(next)
    };
  });
  saveStore();
  return updates;
}

export function buildLocalCSV() {
  const activeDivHubIds = new Set(db.diversions.filter((d) => d.active).map((d) => d.hub_id));
  const headers = ['Hub', 'Density %', 'Band', 'Inflow/hr', 'Outflow/hr', 'Dwell min', 'Active Diversion', 'Lat', 'Lng'];
  const rows = db.hubs.map((h) => [
    h.name,
    h.density,
    densityLabel(h.density),
    h.inflow,
    h.outflow,
    h.dwell,
    activeDivHubIds.has(h.id) ? 'Yes' : 'No',
    h.lat,
    h.lng
  ]);
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) lines.push(row.map(escapeCsvCell).join(','));
  return `${lines.join('\n')}\n`;
}

export function localRequest(url, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  const parsedUrl = new URL(url, 'http://localhost');
  const pathname = parsedUrl.pathname;
  const params = parsedUrl.searchParams;
  const body = parseBody(opts);

  if (method === 'GET' && pathname === '/api/hubs') {
    return db.hubs.map(enrichHub);
  }

  let match = pathname.match(/^\/api\/hubs\/([^/]+)$/);
  if (method === 'GET' && match) {
    const id = parsePositiveId(match[1]);
    if (!id) throw new Error('invalid hub id');
    const hub = db.hubs.find((h) => h.id === id);
    if (!hub) throw new Error('hub not found');
    return enrichHub(hub);
  }

  match = pathname.match(/^\/api\/hubs\/([^/]+)\/platforms$/);
  if (method === 'GET' && match) {
    const id = parsePositiveId(match[1]);
    if (!id) throw new Error('invalid hub id');
    return db.platforms
      .filter((p) => p.hub_id === id)
      .sort((a, b) => a.number - b.number)
      .map((p) => ({
        number: p.number,
        load: p.load,
        label: densityLabel(p.load),
        color: densityColor(p.load)
      }));
  }

  match = pathname.match(/^\/api\/hubs\/([^/]+)\/platforms\/([^/]+)$/);
  if (method === 'POST' && match) {
    const hubId = parsePositiveId(match[1]);
    const num = parsePositiveId(match[2]);
    if (!hubId || !num) throw new Error('invalid hub or platform number');
    const { load, notify } = body;
    if (!validateRange(load)) throw new Error('invalid platform load (0..100)');
    const hub = db.hubs.find((h) => h.id === hubId);
    if (!hub) throw new Error('hub not found');
    const plat = db.platforms.find((p) => p.hub_id === hubId && p.number === num);
    if (!plat) throw new Error('platform not found');
    plat.load = Math.round(load);
    const updated = {
      hub_id: hubId,
      number: num,
      load: plat.load,
      label: densityLabel(plat.load),
      color: densityColor(plat.load)
    };
    const log = addShiftLog(
      'Dispatch',
      'Platform adjusted',
      `${hub.name} · P${String(num).padStart(2, '0')}`,
      `Platform occupancy set to ${plat.load}% (${updated.label}).`
    );
    let createdAlert = null;
    if (notify && plat.load >= 75) {
      createdAlert = {
        id: db.nextAlertId++,
        type: plat.load >= 90 ? 'critical' : 'high',
        message: `${hub.name} platform ${num} at ${plat.load}%`,
        location: recommendedAction(plat.load),
        ago: 'just now',
        read: false
      };
      db.alerts = [createdAlert, ...db.alerts];
    }
    saveStore();
    return { platform: updated, alert: createdAlert, log };
  }

  match = pathname.match(/^\/api\/hubs\/([^/]+)\/sensors$/);
  if (method === 'GET' && match) {
    const id = parsePositiveId(match[1]);
    if (!id) throw new Error('invalid hub id');
    const sensor = db.sensors.find((s) => s.hub_id === id);
    if (!sensor) throw new Error('sensors not found');
    return {
      status: sensor.status,
      coverage: sensor.coverage,
      active_nodes: sensor.active_nodes,
      total_nodes: sensor.total_nodes,
      latency: sensor.latency
    };
  }

  match = pathname.match(/^\/api\/hubs\/([^/]+)\/density$/);
  if (method === 'POST' && match) {
    const id = parsePositiveId(match[1]);
    if (!id) throw new Error('invalid hub id');
    const { density, reason } = body;
    if (!validateRange(density)) throw new Error('invalid density');
    const hub = db.hubs.find((h) => h.id === id);
    if (!hub) throw new Error('hub not found');
    const prev = hub.density;
    hub.density = Math.round(density);
    hub.status = densityLabel(hub.density);
    const cleanReason =
      typeof reason === 'string' && reason.trim()
        ? reason.trim().slice(0, 120)
        : 'Manual control-room calibration';
    const log = addShiftLog('Dispatch', 'Density override', hub.name, `${prev}% → ${hub.density}% (${cleanReason})`);
    saveStore();
    return { ...enrichHub(hub), log };
  }

  if (method === 'GET' && pathname === '/api/predictions') {
    const hubName = (params.get('hub') || '').trim() || 'Sealdah Station';
    const hub = db.hubs.find((h) => h.name === hubName);
    if (!hub) throw new Error('hub not found');
    return {
      hub: hub.name,
      hub_id: hub.id,
      now: hub.density,
      action: recommendedAction(hub.density),
      forecasts: computeHubPredictions(hub)
    };
  }

  if (method === 'GET' && pathname === '/api/routes') {
    const origin = (params.get('origin') || '').trim() || 'Sealdah Station';
    const destination = (params.get('destination') || '').trim() || 'Esplanade';
    const originHub = db.hubs.find((h) => h.name === origin);
    const destHub = db.hubs.find((h) => h.name === destination);
    if (!originHub || !destHub) throw new Error('origin or destination hub not found');
    if (originHub.id === destHub.id) return [];
    return computeRoutesForPair(originHub, destHub, db.hubs);
  }

  if (method === 'GET' && pathname === '/api/lidar') {
    const hub = db.hubs.find((h) => h.name === 'Sealdah Station') || db.hubs[0];
    const sensor = db.sensors.find((s) => s.hub_id === hub.id) || db.sensors[0];
    return {
      status: sensor.status,
      coverage: sensor.coverage,
      active_nodes: sensor.active_nodes,
      total_nodes: sensor.total_nodes,
      latency: sensor.latency,
      estimate: '2.4M',
      density: hub.density,
      per_minute: '+184/min',
      zones: [
        { name: 'Concourse', value: '1.1M' },
        { name: 'Platforms 1–4', value: '820K' },
        { name: 'Entrance gates', value: '480K' }
      ]
    };
  }

  if (method === 'GET' && pathname === '/api/analytics') {
    const densities = db.hubs.map((h) => h.density);
    const avgNow = densities.length ? Math.round(densities.reduce((s, v) => s + v, 0) / densities.length) : 68;
    const peakNow = densities.length ? Math.max(...densities) : 92;
    const latest = db.analytics[db.analytics.length - 1];
    return {
      today: {
        footfall: latest ? latest.footfall : 2400000,
        avg_density: avgNow,
        peak: Math.max(latest ? latest.peak : 92, peakNow),
        sensors_online: latest ? latest.sensors_online : 98
      },
      trend: db.analytics.map((r) => ({ ts: r.ts, value: r.avg_density })),
      distribution: computeDistribution(densities)
    };
  }

  if (method === 'GET' && pathname === '/api/alerts') {
    return db.alerts.map((a) => ({ ...a }));
  }

  if (method === 'POST' && pathname === '/api/alerts') {
    const type = String(body.type ?? '').trim().toLowerCase();
    const message = String(body.message ?? '').trim();
    const location = String(body.location ?? '').trim();
    if (!ALERT_TYPES.includes(type)) throw new Error('alert type must be critical, high, info, or success');
    if (message.length < 3 || message.length > 140) throw new Error('message must be between 3 and 140 characters');
    if (location.length < 2 || location.length > 160) throw new Error('location or detail must be between 2 and 160 characters');
    const alert = {
      id: db.nextAlertId++,
      type,
      message,
      location,
      ago: 'just now',
      read: false
    };
    db.alerts = [alert, ...db.alerts];
    const log = addShiftLog('Operator', 'Alert logged', type.toUpperCase(), `${message} — ${location}`);
    saveStore();
    return { alert, log };
  }

  if (method === 'POST' && pathname === '/api/alerts/read-all') {
    let updated = 0;
    db.alerts.forEach((a) => {
      if (!a.read) {
        a.read = true;
        updated += 1;
      }
    });
    const log = updated > 0 ? addShiftLog('Operator', 'Alerts cleared', 'Queue', `Marked ${updated} alerts as read.`) : null;
    saveStore();
    return { ok: true, updated, log };
  }

  match = pathname.match(/^\/api\/alerts\/([^/]+)\/read$/);
  if (method === 'POST' && match) {
    const id = parsePositiveId(match[1]);
    if (!id) throw new Error('invalid alert id');
    const item = db.alerts.find((a) => a.id === id);
    if (!item) throw new Error('alert not found');
    item.read = true;
    saveStore();
    return { ok: true, id };
  }

  match = pathname.match(/^\/api\/alerts\/([^/]+)\/reopen$/);
  if (method === 'POST' && match) {
    const id = parsePositiveId(match[1]);
    if (!id) throw new Error('invalid alert id');
    const item = db.alerts.find((a) => a.id === id);
    if (!item) throw new Error('alert not found');
    item.read = false;
    saveStore();
    return { ok: true, id };
  }

  match = pathname.match(/^\/api\/alerts\/([^/]+)$/);
  if (method === 'DELETE' && match) {
    const id = parsePositiveId(match[1]);
    if (!id) throw new Error('invalid alert id');
    const item = db.alerts.find((a) => a.id === id);
    if (!item) throw new Error('alert not found');
    db.alerts = db.alerts.filter((a) => a.id !== id);
    const log = addShiftLog('Operator', 'Alert removed', `#${id}`, item.message);
    saveStore();
    return { ok: true, id, log };
  }

  if (method === 'GET' && pathname === '/api/diversions') {
    return db.diversions.slice(0, 20).map((d) => ({ ...d }));
  }

  if (method === 'POST' && pathname === '/api/diversions') {
    const hubId = parsePositiveId(body.hub_id);
    if (!hubId) throw new Error('valid hub_id required');
    const hub = db.hubs.find((h) => h.id === hubId);
    if (!hub) throw new Error('hub not found');
    const noteRaw = typeof body.note === 'string' ? body.note.trim() : '';
    const note = (noteRaw || `Divert surface arrivals away from ${hub.name} via Metro interchange.`).slice(0, 160);
    db.diversions.forEach((d) => {
      if (d.hub_id === hubId && d.active) {
        d.active = false;
        d.cleared_at = new Date().toISOString();
      }
    });
    const diversion = {
      id: db.nextDiversionId++,
      hub_id: hubId,
      hub_name: hub.name,
      note,
      active: true,
      created_at: new Date().toISOString(),
      cleared_at: null
    };
    db.diversions = [diversion, ...db.diversions].slice(0, 20);
    const alert = {
      id: db.nextAlertId++,
      type: hub.density >= 90 ? 'critical' : 'high',
      message: `Diversion active: ${hub.name}`,
      location: note,
      ago: 'just now',
      read: false
    };
    db.alerts = [alert, ...db.alerts];
    const log = addShiftLog('Dispatch', 'Diversion active', hub.name, note);
    saveStore();
    return { diversions: db.diversions.map((d) => ({ ...d })), alert, log };
  }

  match = pathname.match(/^\/api\/diversions\/([^/]+)\/clear$/);
  if (method === 'POST' && match) {
    const id = parsePositiveId(match[1]);
    if (!id) throw new Error('invalid diversion id');
    const item = db.diversions.find((d) => d.id === id && d.active);
    if (!item) throw new Error('active diversion not found');
    item.active = false;
    item.cleared_at = new Date().toISOString();
    const log = addShiftLog('Dispatch', 'Diversion cleared', item.hub_name, 'Normal station flow restored.');
    saveStore();
    return { ok: true, diversions: db.diversions.map((d) => ({ ...d })), log };
  }

  if (method === 'GET' && pathname === '/api/shift-log') {
    return db.shiftLog.slice(0, 25).map((l) => ({ ...l }));
  }

  if (method === 'GET' && pathname === '/api/simulation') {
    return { enabled: Boolean(db.simulationEnabled) };
  }

  if (method === 'POST' && pathname === '/api/simulation') {
    if (typeof body.enabled !== 'boolean') throw new Error('enabled must be a boolean');
    db.simulationEnabled = body.enabled;
    const log = addShiftLog(
      'Control Room',
      body.enabled ? 'Stream resumed' : 'Stream paused',
      'Auto-telemetry',
      body.enabled ? '3-second live drift resumed.' : 'Telemetry held steady for manual entry.'
    );
    saveStore();
    return { enabled: db.simulationEnabled, log };
  }

  throw new Error(`Unsupported endpoint: ${method} ${pathname}`);
}
