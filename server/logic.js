export function densityLabel(v) {
  if (v >= 90) return 'critical';
  if (v >= 75) return 'high';
  if (v >= 50) return 'moderate';
  return 'low';
}

export function densityColor(v) {
  if (v >= 90) return '#dc4a3d';
  if (v >= 75) return '#df7230';
  if (v >= 50) return '#d9a12b';
  return '#2ea06c';
}

export function validateDensity(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
}

export function validatePlatformLoad(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
}

export function parsePositiveId(raw) {
  const str = String(raw ?? '').trim();
  if (!/^\d+$/.test(str)) return null;
  const num = Number(str);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

export function computeNextDensity(current, randomFn = Math.random) {
  const base = Number.isFinite(current) ? current : 50;
  const delta = Math.floor(randomFn() * 7) - 3;
  let next = Math.min(100, Math.max(0, Math.round(base + delta)));
  if (next === base) {
    next = Math.min(100, Math.max(0, base + (delta === 0 ? 1 : -delta)));
  }
  return next;
}

export const HUB_COLS = ['id', 'name', 'density', 'status', 'inflow', 'outflow', 'dwell', 'lat', 'lng'];

export function mapHubRow(row) {
  const obj = {};
  HUB_COLS.forEach((col, i) => {
    obj[col] = row[i];
  });
  obj.label = densityLabel(obj.density);
  obj.color = densityColor(obj.density);
  return obj;
}

export function computeDistribution(densities) {
  if (!Array.isArray(densities) || densities.length === 0) {
    return [
      { name: 'Low', value: 18, color: '#2ea06c' },
      { name: 'Moderate', value: 42, color: '#d9a12b' },
      { name: 'High', value: 26, color: '#df7230' },
      { name: 'Critical', value: 14, color: '#dc4a3d' }
    ];
  }
  const counts = { low: 0, moderate: 0, high: 0, critical: 0 };
  for (const d of densities) {
    counts[densityLabel(d)] += 1;
  }
  const total = densities.length;
  const raw = [
    { name: 'Low', count: counts.low, color: '#2ea06c' },
    { name: 'Moderate', count: counts.moderate, color: '#d9a12b' },
    { name: 'High', count: counts.high, color: '#df7230' },
    { name: 'Critical', count: counts.critical, color: '#dc4a3d' }
  ];
  const pct = raw.map((b) => ({
    name: b.name,
    value: Math.round((b.count / total) * 100),
    color: b.color
  }));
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

export function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function computeRoutesForPair(originHub, destHub, allHubs = []) {
  if (!originHub || !destHub || originHub.id === destHub.id) return [];
  const straightKm = Math.max(1.2, haversineKm(originHub.lat, originHub.lng, destHub.lat, destHub.lng) * 1.35);
  const avgLoad = Math.round((originHub.density + destHub.density) / 2);

  // Choose an alternate intermediate hub with lowest load for bypass route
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

  // Score by weighted combination of travel time and congestion load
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

export function computeHubPredictions(hub) {
  const now = Number.isFinite(hub?.density) ? Math.round(hub.density) : 65;
  const clamp = (v) => Math.min(99, Math.max(8, Math.round(v)));
  const inflowRatio = hub?.outflow > 0 ? hub.inflow / hub.outflow : 1;
  const pressure = (inflowRatio - 1) * 45;
  const peak15 = now >= 85 ? now + 2 : now + Math.max(2, Math.round(pressure + 4));
  const mid30 = now >= 85 ? now - 4 : now + Math.round(pressure - 1);
  const cool60 = now >= 75 ? now - 16 : now - 8;
  return [
    { offset: 15, level: clamp(peak15) },
    { offset: 30, level: clamp(mid30) },
    { offset: 60, level: clamp(cool60) }
  ];
}

export const ALERT_TYPES = ['critical', 'high', 'info', 'success'];

export function validateAlertInput(payload) {
  const type = String(payload?.type ?? '').trim().toLowerCase();
  const message = String(payload?.message ?? '').trim();
  const location = String(payload?.location ?? '').trim();
  if (!ALERT_TYPES.includes(type)) {
    return { ok: false, error: 'alert type must be critical, high, info, or success' };
  }
  if (message.length < 3 || message.length > 140) {
    return { ok: false, error: 'message must be between 3 and 140 characters' };
  }
  if (location.length < 2 || location.length > 160) {
    return { ok: false, error: 'location or detail must be between 2 and 160 characters' };
  }
  return { ok: true, value: { type, message, location } };
}

export function escapeCsvCell(val) {
  const raw = String(val ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function formatCSV(headers, rows) {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return `${lines.join('\n')}\n`;
}

export function recommendedActionForDensity(density) {
  if (density >= 90) return 'Activate entry throttling and divert surface arrivals.';
  if (density >= 75) return 'Open auxiliary exit gates and push diversion signage.';
  if (density >= 50) return 'Maintain normal platform dispatch; monitor inflow delta.';
  return 'Nominal flow. Standard staffing sufficient.';
}
