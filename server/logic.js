export function densityLabel(v) {
  if (v >= 90) return 'critical';
  if (v >= 75) return 'high';
  if (v >= 50) return 'moderate';
  return 'low';
}

export function densityColor(v) {
  if (v >= 90) return '#ef4444';
  if (v >= 75) return '#fb8c28';
  if (v >= 50) return '#f7c93e';
  return '#4ade80';
}

export function validateDensity(v) {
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
      { name: 'Low', value: 18, color: '#2dd4e0' },
      { name: 'Moderate', value: 42, color: '#f7c93e' },
      { name: 'High', value: 26, color: '#fb8c28' },
      { name: 'Critical', value: 14, color: '#ef4444' }
    ];
  }
  const counts = { low: 0, moderate: 0, high: 0, critical: 0 };
  for (const d of densities) {
    counts[densityLabel(d)] += 1;
  }
  const total = densities.length;
  const raw = [
    { name: 'Low', count: counts.low, color: '#2dd4e0' },
    { name: 'Moderate', count: counts.moderate, color: '#f7c93e' },
    { name: 'High', count: counts.high, color: '#fb8c28' },
    { name: 'Critical', count: counts.critical, color: '#ef4444' }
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
