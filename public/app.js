import { localRequest, tickLocalHubs, buildLocalCSV } from './local-store.js';

const PAGE_META = {
  home: { label: 'Overview', cta: 'Corridor Map', ctaTarget: 'map' },
  map: { label: 'Corridor Map', cta: 'Forecast', ctaTarget: 'predictions' },
  hub: { label: 'Howrah Platforms', cta: 'Sensor Grid', ctaTarget: 'lidar' },
  lidar: { label: 'Sensor Grid', cta: 'Reports', ctaTarget: 'analytics' },
  predictions: { label: 'Forecast', cta: 'Routes', ctaTarget: 'routes' },
  routes: { label: 'Routes', cta: 'Howrah Platforms', ctaTarget: 'hub' },
  alerts: { label: 'Incidents', cta: 'Corridor Map', ctaTarget: 'map' },
  analytics: { label: 'Reports', cta: 'Incidents', ctaTarget: 'alerts' },
  about: { label: 'System Specs', cta: 'Corridor Map', ctaTarget: 'map' }
};

const HUB_CODES = {
  1: 'SDH',
  2: 'ESP',
  3: 'HWH',
  4: 'PKS',
  5: 'SHM',
  6: 'DDJ'
};

// Non-overlapping schematic coordinates inside viewBox="0 0 660 360"
const MAP_LAYOUT = {
  1: { x: 432, y: 196, lx: 22, ly: -10, anchor: 'start', short: 'Sealdah' },
  2: { x: 308, y: 208, lx: -22, ly: -10, anchor: 'end', short: 'Esplanade' },
  3: { x: 208, y: 146, lx: -20, ly: -10, anchor: 'end', short: 'Howrah' },
  4: { x: 326, y: 288, lx: 20, ly: -4, anchor: 'start', short: 'Park St' },
  5: { x: 112, y: 264, lx: 0, ly: -28, anchor: 'middle', short: 'Shalimar' },
  6: { x: 534, y: 80, lx: 0, ly: -28, anchor: 'middle', short: 'Dum Dum' }
};

const CORRIDORS = [
  { from: 5, to: 3 },
  { from: 3, to: 2 },
  { from: 2, to: 1 },
  { from: 2, to: 4 },
  { from: 1, to: 4 },
  { from: 1, to: 6 },
  { from: 3, to: 1 }
];

const state = {
  route: 'home',
  theme: localStorage.getItem('crowdflow-theme') === 'dark' ? 'dark' : 'light',
  hubs: [],
  hubQuery: '',
  sortBy: 'density',
  sortDir: 'desc',
  platforms: [],
  editingPlatform: null,
  howrahSensors: null,
  forecastHub: 'Sealdah Station',
  predictions: null,
  routeOrigin: 'Sealdah Station',
  routeDest: 'Esplanade',
  routes: [],
  selectedRouteIdx: 0,
  lidar: null,
  analytics: null,
  alerts: [],
  alertFilter: 'all',
  alertQuery: '',
  alertFormOpen: false,
  diversions: [],
  shiftLog: [],
  selectedHubId: 1,
  forecastIndex: 0,
  simulationEnabled: true,
  dataMode: 'server'
};

let localTickTimer = null;

const appEl = document.getElementById('app');
const sidebarEl = document.getElementById('sidebar');
const scrimEl = document.getElementById('scrim');
const menuBtn = document.getElementById('menu-btn');
const topbarPage = document.getElementById('topbar-page');
const topbarCta = document.getElementById('topbar-cta');
const navAlertCount = document.getElementById('nav-alert-count');
const simToggleBtn = document.getElementById('sim-toggle');
const liveDotEl = document.getElementById('live-dot');
const wsMetaEl = document.getElementById('ws-meta');
const clockEl = document.getElementById('topbar-clock');
const toastStackEl = document.getElementById('toast-stack');

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function densityLabel(d) {
  if (d >= 90) return 'critical';
  if (d >= 75) return 'high';
  if (d >= 50) return 'moderate';
  return 'low';
}

function densityToken(d) {
  if (d >= 90) return 'var(--sig-crit)';
  if (d >= 75) return 'var(--sig-high)';
  if (d >= 50) return 'var(--sig-mod)';
  return 'var(--sig-low)';
}

function severityToken(type) {
  if (type === 'critical') return 'var(--sig-crit)';
  if (type === 'high') return 'var(--sig-high)';
  if (type === 'success') return 'var(--sig-low)';
  return 'var(--sig-info)';
}

function recommendedAction(d) {
  if (d >= 90) return 'Activate entry throttling and divert surface arrivals.';
  if (d >= 75) return 'Open auxiliary exit gates and post diversion signage.';
  if (d >= 50) return 'Maintain normal platform dispatch; watch inflow delta.';
  return 'Nominal flow. Standard staffing sufficient.';
}

function formatCompact(n) {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}K`;
  return String(n);
}

function formatNumber(n) {
  return Number(n || 0).toLocaleString('en-IN');
}

function formatLogTime(iso) {
  if (!iso) return '';
  const normalized = iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return iso.slice(11, 16);
  try {
    return new Intl.DateTimeFormat('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Asia/Kolkata'
    }).format(d);
  } catch {
    return d.toTimeString().slice(0, 5);
  }
}

function applyTheme(theme) {
  state.theme = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', state.theme);
  try {
    localStorage.setItem('crowdflow-theme', state.theme);
  } catch {
    // Ignore storage unavailability
  }
  document.querySelectorAll('[data-set-theme]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.setTheme === state.theme);
  });
}

function showToast(message, kind = 'info') {
  if (!toastStackEl) return;
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  toastStackEl.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 180ms ease';
    setTimeout(() => el.remove(), 200);
  }, 3200);
}

function updateClock() {
  try {
    const fmt = new Intl.DateTimeFormat('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZone: 'Asia/Kolkata'
    });
    clockEl.textContent = `${fmt.format(new Date())} IST`;
  } catch {
    clockEl.textContent = new Date().toTimeString().slice(0, 8);
  }
}

async function fetchJSON(url, opts = {}) {
  if (state.dataMode === 'local') {
    return localRequest(url, opts);
  }

  const method = (opts.method || 'GET').toUpperCase();
  const headers = {
    Accept: 'application/json',
    ...(opts.headers || {})
  };

  let res;
  try {
    res = await fetch(url, {
      credentials: 'same-origin',
      ...(method === 'GET' ? { cache: 'no-store' } : {}),
      ...opts,
      headers
    });
  } catch (networkErr) {
    const err = new Error(networkErr?.message || `Network error requesting ${url}.`);
    err.isApiUnavailable = true;
    throw err;
  }

  const contentType = res.headers.get('content-type') || '';
  const text = await res.text();
  let data = null;
  let parsedOk = false;

  if (text) {
    try {
      data = JSON.parse(text);
      parsedOk = true;
    } catch {
      parsedOk = false;
    }
  }

  if (!res.ok) {
    const isHtml = contentType.includes('text/html') || /^\s*<!doctype|^\s*<html/i.test(text);
    const serverMsg = parsedOk && data && typeof data === 'object' ? data.error : null;
    const err = new Error(serverMsg || `HTTP ${res.status} from ${url}`);
    if (isHtml && (res.status === 404 || res.status === 405)) {
      err.isApiUnavailable = true;
    }
    throw err;
  }

  if (!parsedOk) {
    const isHtml = contentType.includes('text/html') || /^\s*<!doctype|^\s*<html/i.test(text);
    if (isHtml) {
      const err = new Error(
        `Session expired or API server unavailable (${url} returned HTML instead of JSON).`
      );
      err.isApiUnavailable = true;
      throw err;
    }
    throw new Error(`Invalid JSON received from ${url}.`);
  }

  return data;
}

function requireArray(value, url) {
  if (!Array.isArray(value)) {
    throw new Error(`Unexpected response format from ${url} (expected a list).`);
  }
  return value;
}

function requireObject(value, url) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Unexpected response format from ${url} (expected an object).`);
  }
  return value;
}

async function fetchInitialBatch() {
  const routesUrl = `/api/routes?origin=${encodeURIComponent(state.routeOrigin)}&destination=${encodeURIComponent(state.routeDest)}`;
  const predictionsUrl = `/api/predictions?hub=${encodeURIComponent(state.forecastHub)}`;
  return Promise.all([
    fetchJSON('/api/hubs'),
    fetchJSON('/api/hubs/3/platforms'),
    fetchJSON('/api/hubs/3/sensors'),
    fetchJSON(predictionsUrl),
    fetchJSON(routesUrl),
    fetchJSON('/api/lidar'),
    fetchJSON('/api/analytics'),
    fetchJSON('/api/alerts'),
    fetchJSON('/api/diversions'),
    fetchJSON('/api/shift-log'),
    fetchJSON('/api/simulation')
  ]);
}

async function loadInitialData() {
  let batch;
  try {
    batch = await fetchInitialBatch();
  } catch (err) {
    if (err && err.isApiUnavailable) {
      state.dataMode = 'local';
      batch = await fetchInitialBatch();
    } else {
      throw err;
    }
  }
  const [hubs, platforms, howrahSensors, predictions, routes, lidar, analytics, alerts, diversions, shiftLog, sim] = batch;
  state.hubs = requireArray(hubs, '/api/hubs');
  state.platforms = requireArray(platforms, '/api/hubs/3/platforms');
  state.howrahSensors = requireObject(howrahSensors, '/api/hubs/3/sensors');
  state.predictions = requireObject(predictions, '/api/predictions');
  state.routes = requireArray(routes, '/api/routes');
  state.lidar = requireObject(lidar, '/api/lidar');
  state.analytics = requireObject(analytics, '/api/analytics');
  state.alerts = requireArray(alerts, '/api/alerts');
  state.diversions = requireArray(diversions, '/api/diversions');
  state.shiftLog = requireArray(shiftLog, '/api/shift-log');
  state.simulationEnabled = Boolean(requireObject(sim, '/api/simulation').enabled);
  updateAlertBadge();
  updateSimulationUI();
}

function updateSimulationUI() {
  if (!simToggleBtn || !liveDotEl) return;
  simToggleBtn.textContent = state.simulationEnabled ? 'LIVE' : 'HOLD';
  simToggleBtn.classList.toggle('paused', !state.simulationEnabled);
  liveDotEl.classList.toggle('paused', !state.simulationEnabled);
  if (wsMetaEl) {
    wsMetaEl.textContent = state.simulationEnabled
      ? '6 hubs · 108 nodes online'
      : 'Manual hold · updates paused';
  }
}

function updateAlertBadge() {
  const list = Array.isArray(state.alerts) ? state.alerts : [];
  const unread = list.filter((a) => !a.read).length;
  navAlertCount.textContent = String(unread);
  navAlertCount.classList.toggle('zero', unread === 0);
}

function prependShiftLog(entry) {
  if (!entry) return;
  state.shiftLog = [entry, ...state.shiftLog.filter((l) => l.id !== entry.id)].slice(0, 25);
}

function getHub(id) {
  return state.hubs.find((h) => h.id === id) || null;
}

function getActiveDiversionForHub(hubId) {
  return state.diversions.find((d) => d.active && d.hub_id === hubId) || null;
}

function getForecastPoints() {
  const hubObj = state.hubs.find((h) => h.name === state.forecastHub) || getHub(1);
  const nowVal = hubObj ? hubObj.density : (state.predictions?.now ?? 92);
  const list = state.predictions?.forecasts ?? [
    { offset: 15, level: 93, action: recommendedAction(93) },
    { offset: 30, level: 88, action: recommendedAction(88) },
    { offset: 60, level: 70, action: recommendedAction(70) }
  ];
  return [
    { label: 'Now', offset: 0, level: nowVal, action: recommendedAction(nowVal) },
    ...list.map((f) => ({
      label: `+${f.offset}m`,
      offset: f.offset,
      level: f.level,
      action: f.action || recommendedAction(f.level)
    }))
  ];
}

function computeStats() {
  if (!state.hubs.length) return { avg: 0, peak: 0, peakName: '—', criticalCount: 0, highCount: 0, inflow: 0, outflow: 0 };
  const avg = Math.round(state.hubs.reduce((s, h) => s + h.density, 0) / state.hubs.length);
  const peakHub = state.hubs.reduce((best, h) => (h.density > best.density ? h : best), state.hubs[0]);
  const criticalCount = state.hubs.filter((h) => h.density >= 90).length;
  const highCount = state.hubs.filter((h) => h.density >= 75 && h.density < 90).length;
  const inflow = state.hubs.reduce((s, h) => s + (h.inflow || 0), 0);
  const outflow = state.hubs.reduce((s, h) => s + (h.outflow || 0), 0);
  return { avg, peak: peakHub.density, peakName: peakHub.name, criticalCount, highCount, inflow, outflow };
}

function downloadCsvSnapshot() {
  const filename = `crowdflow-snapshot-${new Date().toISOString().slice(0, 10)}.csv`;
  const link = document.createElement('a');
  if (state.dataMode === 'local') {
    const blob = new Blob([buildLocalCSV()], { type: 'text/csv;charset=utf-8;' });
    const blobUrl = URL.createObjectURL(blob);
    link.href = blobUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  } else {
    link.href = '/api/export/csv';
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }
  showToast('CSV snapshot exported.', 'success');
}

function renderActiveDiversionBanner() {
  const active = state.diversions.filter((d) => d.active);
  if (!active.length) return '';
  return active
    .map(
      (d) => `
        <div class="diversion-strip">
          <div>
            <span class="diversion-tag">Diversion active</span>
            <strong>${esc(d.hub_name)}</strong> — ${esc(d.note)}
          </div>
          <button type="button" class="btn btn-danger btn-sm" data-clear-diversion="${d.id}">Clear order</button>
        </div>
      `
    )
    .join('');
}

function renderCorridorSVG(opts = {}) {
  const interactive = Boolean(opts.interactive);
  const selectedId = state.selectedHubId;
  const activeDivIds = new Set(state.diversions.filter((d) => d.active).map((d) => d.hub_id));

  const lines = CORRIDORS.map((c) => {
    const a = MAP_LAYOUT[c.from];
    const b = MAP_LAYOUT[c.to];
    if (!a || !b) return '';
    return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="var(--map-line)" stroke-width="1.6" stroke-dasharray="4 3" />`;
  }).join('');

  const pins = state.hubs
    .map((h) => {
      const p = MAP_LAYOUT[h.id];
      if (!p) return '';
      const color = densityToken(h.density);
      const isSelected = interactive && h.id === selectedId;
      const hasDiversion = activeDivIds.has(h.id);
      const lblX = p.x + p.lx;
      const lblY = p.y + p.ly;

      return `
        <g class="${interactive ? 'pin-group' : ''}" ${interactive ? `data-hub="${h.id}" role="button" tabindex="0" aria-label="${esc(h.name)}, ${h.density} percent density"` : ''}>
          ${hasDiversion ? `<circle cx="${p.x}" cy="${p.y}" r="16" fill="none" stroke="var(--sig-crit)" stroke-width="1.4" stroke-dasharray="3 3" />` : ''}
          ${isSelected ? `<circle id="pin-halo-${h.id}" cx="${p.x}" cy="${p.y}" r="13" fill="var(--brand-tint)" stroke="var(--accent)" stroke-width="1.6" />` : `<circle id="pin-halo-${h.id}" cx="${p.x}" cy="${p.y}" r="11" fill="${color}" fill-opacity="0.14" stroke="none" stroke-width="0" />`}
          <circle id="pin-dot-${h.id}" class="pin-core" cx="${p.x}" cy="${p.y}" r="${isSelected ? 7.5 : 6}" fill="${color}" stroke="var(--map-pin-stroke)" stroke-width="2" />
          <text x="${lblX}" y="${lblY}" text-anchor="${p.anchor}" fill="var(--ink)" font-family="IBM Plex Sans, sans-serif" font-size="11.5" font-weight="600">${esc(p.short)}</text>
          <text id="pin-val-${h.id}" x="${lblX}" y="${lblY + 13}" text-anchor="${p.anchor}" fill="${color}" font-family="IBM Plex Mono, monospace" font-size="10.5" font-weight="600">${h.density}%</text>
        </g>
      `;
    })
    .join('');

  return `
    <svg class="map-svg" viewBox="0 0 660 360" role="img" aria-label="Kolkata transit corridor schematic map">
      <defs>
        <pattern id="gridPat" width="40" height="40" patternUnits="userSpaceOnUse">
          <path d="M 40 0 L 0 0 0 40" fill="none" stroke="var(--map-grid)" stroke-width="1" />
        </pattern>
      </defs>
      <rect width="660" height="360" fill="var(--map-bg)" />
      <rect width="660" height="360" fill="url(#gridPat)" />
      <path d="M 278 -10 C 266 56, 250 112, 238 158 C 224 210, 198 248, 152 292 C 118 324, 92 346, 70 370" fill="none" stroke="var(--map-river)" stroke-width="34" stroke-linecap="round" />
      <path d="M 278 -10 C 266 56, 250 112, 238 158 C 224 210, 198 248, 152 292 C 118 324, 92 346, 70 370" fill="none" stroke="var(--map-river-dash)" stroke-width="1" stroke-dasharray="6 8" />
      <text x="172" y="294" fill="var(--map-river-lbl)" font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="500" letter-spacing="0.12em" transform="rotate(-44 172 294)">HOOGHLY RIVER</text>
      ${lines}
      <g transform="translate(442, 330)">
        <circle cx="0" cy="0" r="3.5" fill="var(--sig-low)"/><text x="8" y="3.5" fill="var(--ink-3)" font-family="IBM Plex Mono, monospace" font-size="9.5">LOW</text>
        <circle cx="48" cy="0" r="3.5" fill="var(--sig-mod)"/><text x="56" y="3.5" fill="var(--ink-3)" font-family="IBM Plex Mono, monospace" font-size="9.5">MOD</text>
        <circle cx="98" cy="0" r="3.5" fill="var(--sig-high)"/><text x="106" y="3.5" fill="var(--ink-3)" font-family="IBM Plex Mono, monospace" font-size="9.5">HIGH</text>
        <circle cx="150" cy="0" r="3.5" fill="var(--sig-crit)"/><text x="158" y="3.5" fill="var(--ink-3)" font-family="IBM Plex Mono, monospace" font-size="9.5">CRIT</text>
      </g>
      ${pins}
    </svg>
  `;
}

function getSortedFilteredHubs() {
  const q = state.hubQuery.trim().toLowerCase();
  const filtered = q
    ? state.hubs.filter((h) => {
        const code = (HUB_CODES[h.id] || '').toLowerCase();
        return (
          h.name.toLowerCase().includes(q) ||
          code.includes(q) ||
          densityLabel(h.density).includes(q)
        );
      })
    : [...state.hubs];

  const dir = state.sortDir === 'asc' ? 1 : -1;
  filtered.sort((a, b) => {
    if (state.sortBy === 'name') return a.name.localeCompare(b.name) * dir;
    if (state.sortBy === 'net') return ((a.inflow - a.outflow) - (b.inflow - b.outflow)) * dir;
    if (state.sortBy === 'dwell') return (a.dwell - b.dwell) * dir;
    return (a.density - b.density) * dir;
  });
  return filtered;
}

function sortArrow(col) {
  if (state.sortBy !== col) return '';
  return state.sortDir === 'asc' ? '↑' : '↓';
}

function renderHome() {
  const stats = computeStats();
  const footfall = state.analytics?.today?.footfall ?? 2400000;
  const sensorsOnline = state.analytics?.today?.sensors_online ?? 98;
  const activeDivCount = state.diversions.filter((d) => d.active).length;
  const unreadCount = state.alerts.filter((a) => !a.read).length;

  const sevRank = { critical: 0, high: 1, info: 2, success: 3 };
  const shownAlerts = [...state.alerts]
    .sort((a, b) => {
      if (a.read !== b.read) return Number(a.read) - Number(b.read);
      const rDiff = (sevRank[a.type] ?? 4) - (sevRank[b.type] ?? 4);
      if (rDiff !== 0) return rDiff;
      return b.id - a.id;
    })
    .slice(0, 4);

  const hubs = getSortedFilteredHubs();

  return `
    <div class="view">
      <div class="page-head">
        <div>
          <h1 class="page-title">Network Overview</h1>
          <p class="page-sub">Live passenger load across 6 Kolkata rail and metro hubs. Click any row to inspect or adjust.</p>
        </div>
        <div class="action-row no-print">
          <button type="button" class="btn btn-secondary btn-sm" data-export-csv>Export CSV</button>
          <button type="button" class="btn btn-secondary btn-sm" data-print-report>Print Report</button>
          <button type="button" class="btn btn-primary btn-sm" id="quick-log-incident">Log Incident</button>
        </div>
      </div>

      ${renderActiveDiversionBanner()}

      <section class="kpi-grid" aria-label="Network metrics">
        <div class="kpi-card">
          <span class="kpi-label">Daily Footfall</span>
          <span class="kpi-value">${formatCompact(footfall)}</span>
          <span class="kpi-foot"><span>Total gate passes</span><span class="mono">${formatNumber(stats.inflow)}/hr in</span></span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Network Average Load</span>
          <span class="kpi-value" id="kpi-avg">${stats.avg}%</span>
          <span class="kpi-foot"><span>6 monitored hubs</span><span class="mono" style="color:${densityToken(stats.avg)};text-transform:capitalize;">${densityLabel(stats.avg)}</span></span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Peak Hub Occupancy</span>
          <span class="kpi-value" id="kpi-peak" style="color:${densityToken(stats.peak)}">${stats.peak}%</span>
          <span class="kpi-foot"><span id="kpi-peak-name">${esc(stats.peakName)}</span><span class="mono">${stats.criticalCount} critical</span></span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Operational Status</span>
          <span class="kpi-value">${sensorsOnline}%</span>
          <span class="kpi-foot"><span>${unreadCount} unread incident${unreadCount === 1 ? '' : 's'}</span><span class="mono">${activeDivCount} diversion${activeDivCount === 1 ? '' : 's'}</span></span>
        </div>
      </section>

      <div class="grid-overview">
        <div class="stack-16">
          <section class="panel">
            <div class="panel-head">
              <h2 class="panel-title">Station Telemetry</h2>
              <div class="action-row no-print">
                <input type="search" id="hub-search" class="input-ctrl compact" placeholder="Filter hub, code, or band…" value="${esc(state.hubQuery)}" aria-label="Filter stations" />
              </div>
            </div>
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th><button type="button" class="sort-btn" data-sort="name">Station ${sortArrow('name')}</button></th>
                    <th style="width:130px;">Capacity</th>
                    <th class="num"><button type="button" class="sort-btn" data-sort="density">Load ${sortArrow('density')}</button></th>
                    <th class="num"><button type="button" class="sort-btn" data-sort="net">Net Flow ${sortArrow('net')}</button></th>
                    <th class="num"><button type="button" class="sort-btn" data-sort="dwell">Dwell ${sortArrow('dwell')}</button></th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  ${
                    hubs.length
                      ? hubs
                          .map((h) => {
                            const color = densityToken(h.density);
                            const lbl = densityLabel(h.density);
                            const net = h.inflow - h.outflow;
                            const hasDiv = Boolean(getActiveDiversionForHub(h.id));
                            return `
                              <tr class="clickable" data-open-hub="${h.id}">
                                <td>
                                  <div class="hub-cell">
                                    <span class="hub-code">${esc(HUB_CODES[h.id] || 'HUB')}</span>
                                    <span>${esc(h.name)}</span>
                                    ${hasDiv ? `<span class="divert-flag">DIVERT</span>` : ''}
                                  </div>
                                </td>
                                <td>
                                  <span class="meter-track"><span id="meter-${h.id}" class="meter-fill" style="--p:${(h.density / 100).toFixed(3)};background:${color}"></span></span>
                                </td>
                                <td class="num mono" id="density-${h.id}" style="color:var(--ink);font-weight:600;">${h.density}%</td>
                                <td class="num mono">${net >= 0 ? `+${net}` : net}/hr</td>
                                <td class="num mono">${h.dwell}m</td>
                                <td>
                                  <span class="status-inline" id="status-${h.id}" style="color:${color}">
                                    <span class="status-dot" style="background:${color}"></span>${lbl}
                                  </span>
                                </td>
                              </tr>
                            `;
                          })
                          .join('')
                      : `<tr><td colspan="6" style="padding:20px;color:var(--ink-3);">No stations match “${esc(state.hubQuery)}”.</td></tr>`
                  }
                </tbody>
              </table>
            </div>
          </section>

          <section class="panel">
            <div class="panel-head">
              <h2 class="panel-title">Recent Shift Activity</h2>
              <button type="button" class="link-btn" data-nav="analytics">View all logs</button>
            </div>
            <div>
              ${state.shiftLog
                .slice(0, 4)
                .map(
                  (l) => `
                    <div class="list-row log-row">
                      <span class="list-tag" style="color:var(--accent);white-space:nowrap;">${esc(l.action)}</span>
                      <div>
                        <div class="list-title">${esc(l.target)}</div>
                        <div class="list-sub">${esc(l.detail)}</div>
                      </div>
                      <span class="list-time">${esc(formatLogTime(l.created_at))} IST</span>
                    </div>
                  `
                )
                .join('')}
            </div>
          </section>
        </div>

        <div class="stack-16">
          <section class="panel">
            <div class="panel-head">
              <h2 class="panel-title">Hooghly Corridor</h2>
              <button type="button" class="link-btn" data-nav="map">Interactive view</button>
            </div>
            <div class="map-stage">
              ${renderCorridorSVG({ interactive: false })}
            </div>
          </section>

          <section class="panel">
            <div class="panel-head">
              <h2 class="panel-title">Priority Incidents</h2>
              <button type="button" class="link-btn" data-nav="alerts">Manage (${unreadCount})</button>
            </div>
            <div>
              ${shownAlerts
                .map(
                  (a) => `
                    <div class="list-row ${a.read ? 'is-read' : ''}">
                      <span class="list-tag" style="color:${severityToken(a.type)}">${esc(a.type)}</span>
                      <div>
                        <div class="list-title">${esc(a.message)}</div>
                        <div class="list-sub">${esc(a.location)}</div>
                      </div>
                      <span class="list-time">${esc(a.ago)}</span>
                    </div>
                  `
                )
                .join('')}
            </div>
          </section>
        </div>
      </div>
    </div>
  `;
}

function renderLiveMap() {
  const selected = getHub(state.selectedHubId) || state.hubs[0];
  const activeDiv = selected ? getActiveDiversionForHub(selected.id) : null;
  const sealdah = getHub(1);
  const nowVal = sealdah ? sealdah.density : 92;
  const points = [
    { label: 'Now', level: nowVal },
    { label: '+15m', level: 93 },
    { label: '+30m', level: 88 },
    { label: '+60m', level: 70 }
  ];
  const activePoint = points[state.forecastIndex] || points[0];

  return `
    <div class="view">
      <div class="page-head">
        <div>
          <h1 class="page-title">Corridor Map &amp; Dispatch</h1>
          <p class="page-sub">Select a station marker to calibrate occupancy, activate diversion orders, or inspect forecast data.</p>
        </div>
        <div class="panel-meta">Sealdah window: <strong id="forecast-val" style="color:${densityToken(activePoint.level)}">${activePoint.level}%</strong></div>
      </div>

      ${renderActiveDiversionBanner()}

      <div class="grid-map">
        <section class="panel">
          <div class="panel-head">
            <h2 class="panel-title">Schematic Transit Topology</h2>
            <span class="panel-meta">${state.simulationEnabled ? 'Auto-update: 3s' : 'Manual hold active'}</span>
          </div>
          <div class="map-stage">
            ${renderCorridorSVG({ interactive: true })}
          </div>
          <div class="scrub-bar" role="tablist" aria-label="Sealdah forecast horizon">
            ${points
              .map(
                (pt, idx) => `
                  <button type="button" class="scrub-btn ${idx === state.forecastIndex ? 'active' : ''}" data-scrub="${idx}" role="tab" aria-selected="${idx === state.forecastIndex}">
                    <span class="scrub-t">${esc(pt.label)}</span>
                    <span class="scrub-v" ${idx === 0 ? 'id="scrub-now-val"' : ''}>${pt.level}%</span>
                  </button>
                `
              )
              .join('')}
          </div>
        </section>

        <aside class="stack-16">
          <section class="panel">
            <div class="panel-head">
              <h2 class="panel-title" id="inspector-name">${selected ? `${esc(HUB_CODES[selected.id] || 'HUB')} · ${esc(selected.name)}` : 'Station'}</h2>
              <span class="panel-meta">${selected ? `${selected.lat.toFixed(3)}°N, ${selected.lng.toFixed(3)}°E` : ''}</span>
            </div>
            ${
              selected
                ? `
              <div class="panel-body">
                <div style="display:flex;align-items:baseline;justify-content:space-between;margin-bottom:8px;">
                  <span style="font-size:34px;font-weight:600;letter-spacing:-0.03em;line-height:1;" class="mono" id="inspector-density">${selected.density}%</span>
                  <span class="status-inline" id="inspector-status" style="color:${densityToken(selected.density)}">
                    <span class="status-dot" style="background:${densityToken(selected.density)}"></span>${densityLabel(selected.density)}
                  </span>
                </div>
                <div class="meter-track" style="margin-bottom:12px;">
                  <div id="inspector-meter" class="meter-fill" style="--p:${(selected.density / 100).toFixed(3)};background:${densityToken(selected.density)}"></div>
                </div>
                <p style="margin:0 0 12px;font-size:12.5px;color:var(--ink-2);">${esc(recommendedAction(selected.density))}</p>

                <div class="kv-list" style="margin-bottom:14px;">
                  <div class="kv-row"><span class="kv-k">Hourly inflow</span><span class="kv-v">${formatNumber(selected.inflow)} / hr</span></div>
                  <div class="kv-row"><span class="kv-k">Hourly outflow</span><span class="kv-v">${formatNumber(selected.outflow)} / hr</span></div>
                  <div class="kv-row"><span class="kv-k">Average dwell</span><span class="kv-v">${selected.dwell} min</span></div>
                  <div class="kv-row"><span class="kv-k">Diversion order</span><span class="kv-v" style="color:${activeDiv ? 'var(--sig-crit)' : 'var(--ink-3)'}">${activeDiv ? 'ACTIVE' : 'None'}</span></div>
                </div>

                <form id="override-form" style="padding-top:12px;border-top:1px solid var(--line-soft);display:flex;flex-direction:column;gap:9px;">
                  <div style="display:flex;align-items:center;justify-content:space-between;">
                    <label for="override-range" class="field-label" style="margin:0;">Manual occupancy override</label>
                    <span class="mono" id="override-val" style="font-size:12px;font-weight:600;color:var(--accent);">${selected.density}%</span>
                  </div>
                  <input id="override-range" type="range" min="0" max="100" value="${selected.density}" class="range-ctrl" />
                  <input id="override-reason" type="text" class="input-ctrl" placeholder="Log reason (e.g. Gate 2 surge check)" maxlength="120" />
                  <div class="action-row">
                    <button type="submit" class="btn btn-primary btn-sm">Apply Override</button>
                    ${
                      activeDiv
                        ? `<button type="button" class="btn btn-danger btn-sm" data-clear-diversion="${activeDiv.id}">Clear Diversion</button>`
                        : `<button type="button" class="btn btn-warn btn-sm" id="activate-diversion-btn">Issue Diversion</button>`
                    }
                  </div>
                </form>

                <div class="action-row" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line-soft);">
                  ${selected.id === 3 ? `<button type="button" class="btn btn-secondary btn-sm" data-nav="hub">Howrah Platforms</button>` : `<button type="button" class="btn btn-secondary btn-sm" data-nav="routes">Plan Bypass Route</button>`}
                  <button type="button" class="btn btn-secondary btn-sm" data-forecast-hub="${esc(selected.name)}">View Forecast</button>
                </div>
              </div>
            `
                : ''
            }
          </section>

          <section class="panel">
            <div class="panel-head">
              <h2 class="panel-title">All Stations</h2>
              <span class="panel-meta">${state.hubs.length} hubs</span>
            </div>
            <table class="data-table">
              <tbody>
                ${state.hubs
                  .map(
                    (h) => `
                      <tr class="clickable ${h.id === state.selectedHubId ? 'selected-row' : ''}" data-select-hub="${h.id}">
                        <td><span class="hub-cell"><span class="hub-code">${esc(HUB_CODES[h.id])}</span>${esc(h.name)}</span></td>
                        <td style="width:68px;"><span class="meter-track" style="min-width:56px;"><span id="meter-${h.id}" class="meter-fill" style="--p:${(h.density / 100).toFixed(3)};background:${densityToken(h.density)}"></span></span></td>
                        <td class="num mono" id="density-${h.id}" style="font-weight:600;color:var(--ink);">${h.density}%</td>
                      </tr>
                    `
                  )
                  .join('')}
              </tbody>
            </table>
          </section>
        </aside>
      </div>
    </div>
  `;
}

function buildEngineeringChartSVG(points, opts = {}) {
  const W = opts.width || 680;
  const H = opts.height || 260;
  const padL = 44;
  const padR = 24;
  const padT = 22;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const minV = opts.min ?? 10;
  const maxV = opts.max ?? 100;
  const yFor = (v) => padT + (1 - (v - minV) / (maxV - minV)) * plotH;

  const coords = points.map((p, i) => ({
    ...p,
    x: padL + (points.length > 1 ? (i / (points.length - 1)) * plotW : plotW / 2),
    y: yFor(p.value)
  }));

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

  const gridLines = [25, 50, 75, 100]
    .filter((v) => v >= minV && v <= maxV)
    .map((v) => {
      const y = yFor(v);
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="var(--line)" stroke-width="1" />
        <text x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="var(--ink-3)" font-family="IBM Plex Mono, monospace" font-size="10">${v}%</text>
      `;
    })
    .join('');

  const refLines = opts.thresholds
    ? `
      <line x1="${padL}" y1="${yFor(90).toFixed(1)}" x2="${W - padR}" y2="${yFor(90).toFixed(1)}" stroke="var(--sig-crit)" stroke-width="1" stroke-dasharray="4 3" opacity="0.65" />
      <text x="${W - padR}" y="${(yFor(90) - 5).toFixed(1)}" text-anchor="end" fill="var(--sig-crit)" font-family="IBM Plex Mono, monospace" font-size="9.5">90% CRIT</text>
    `
    : '';

  const xLabels = coords
    .map(
      (c) => `<text x="${c.x.toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="var(--ink-3)" font-family="IBM Plex Mono, monospace" font-size="10">${esc(c.label)}</text>`
    )
    .join('');

  const dots = coords
    .map(
      (c) => `
        <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4" fill="var(--surface)" stroke="${densityToken(c.value)}" stroke-width="2" />
        ${opts.showValues ? `<text x="${c.x.toFixed(1)}" y="${(c.y - 10).toFixed(1)}" text-anchor="middle" fill="var(--ink)" font-family="IBM Plex Mono, monospace" font-size="10.5" font-weight="600">${c.value}%</text>` : ''}
      `
    )
    .join('');

  const gradId = `chartGrad_${opts.id || 'main'}`;
  return `
    <svg viewBox="0 0 ${W} ${H}" style="display:block;width:100%;height:auto;" role="img" aria-label="${esc(opts.ariaLabel || 'Telemetry chart')}">
      <defs>
        <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.18" />
          <stop offset="100%" stop-color="var(--accent)" stop-opacity="0" />
        </linearGradient>
      </defs>
      ${gridLines}
      ${refLines}
      <path d="${areaPath}" fill="url(#${gradId})" />
      <path d="${linePath}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
      ${dots}
      ${xLabels}
    </svg>
  `;
}

function renderPredictions() {
  const pts = getForecastPoints();
  const chartPoints = pts.map((p) => ({ label: p.label, value: p.level }));
  const peak = Math.max(...pts.map((p) => p.level));
  const finalVal = pts[pts.length - 1].level;
  const delta = finalVal - pts[0].level;

  return `
    <div class="view">
      <div class="page-head">
        <div>
          <h1 class="page-title">60-Minute Load Forecast</h1>
          <p class="page-sub">Short-horizon saturation projections and recommended operational responses per station.</p>
        </div>
        <select id="forecast-hub-select" class="select-ctrl" aria-label="Forecast station">
          ${state.hubs
            .map(
              (h) => `<option value="${esc(h.name)}" ${h.name === state.forecastHub ? 'selected' : ''}>${esc(h.name)} (${h.density}%)</option>`
            )
            .join('')}
        </select>
      </div>

      <section class="kpi-grid cols-3">
        <div class="kpi-card">
          <span class="kpi-label">Current Occupancy</span>
          <span class="kpi-value">${pts[0].level}%</span>
          <span class="kpi-foot"><span style="color:${densityToken(pts[0].level)};text-transform:capitalize;font-weight:500;">${densityLabel(pts[0].level)}</span><span class="mono">${esc(state.forecastHub)}</span></span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Projected Peak (60m)</span>
          <span class="kpi-value" style="color:${densityToken(peak)}">${peak}%</span>
          <span class="kpi-foot"><span>Threshold ceiling: 90%</span><span class="mono">${peak >= 90 ? 'BREACH' : 'OK'}</span></span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Net 60-Minute Change</span>
          <span class="kpi-value">${delta >= 0 ? `+${delta}` : delta} pts</span>
          <span class="kpi-foot"><span>Projected at +60m</span><span class="mono">${finalVal}%</span></span>
        </div>
      </section>

      <div class="grid-overview">
        <section class="panel">
          <div class="panel-head">
            <h2 class="panel-title">Saturation Curve</h2>
            <span class="panel-meta">0–60 min horizon</span>
          </div>
          <div class="panel-body">
            ${buildEngineeringChartSVG(chartPoints, { id: 'forecast', showValues: true, thresholds: true, ariaLabel: `${state.forecastHub} 60-minute forecast` })}
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <h2 class="panel-title">Response Schedule</h2>
            <span class="panel-meta">By threshold band</span>
          </div>
          <table class="data-table">
            <thead>
              <tr>
                <th>Window</th>
                <th class="num">Load</th>
                <th>Recommended Action</th>
              </tr>
            </thead>
            <tbody>
              ${pts
                .map(
                  (p) => `
                    <tr>
                      <td class="mono" style="color:var(--ink);font-weight:500;">${esc(p.label)}</td>
                      <td class="num mono" style="color:${densityToken(p.level)};font-weight:600;">${p.level}%</td>
                      <td style="font-size:12.5px;">${esc(p.action)}</td>
                    </tr>
                  `
                )
                .join('')}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  `;
}

function renderRoutes() {
  const routes = state.routes;
  const selected = routes[state.selectedRouteIdx] || routes[0];
  const originShort = state.routeOrigin.replace(' Station', '').replace(' Junction', '');
  const destShort = state.routeDest.replace(' Station', '').replace(' Junction', '');

  const lanePaths = [
    'M 56 96 C 200 32, 380 32, 544 96',
    'M 56 96 L 544 96',
    'M 56 96 C 200 160, 380 160, 544 96'
  ];

  return `
    <div class="view">
      <div class="page-head">
        <div>
          <h1 class="page-title">Corridor Route Planner</h1>
          <p class="page-sub">Compare congestion-weighted paths between any two hubs and broadcast diversion notices.</p>
        </div>
        <div class="action-row">
          <select id="route-origin" class="select-ctrl" aria-label="Origin hub">
            ${state.hubs.map((h) => `<option value="${esc(h.name)}" ${h.name === state.routeOrigin ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}
          </select>
          <button type="button" id="swap-route-btn" class="btn btn-secondary btn-sm" title="Swap origin and destination">⇄</button>
          <select id="route-dest" class="select-ctrl" aria-label="Destination hub">
            ${state.hubs.map((h) => `<option value="${esc(h.name)}" ${h.name === state.routeDest ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}
          </select>
        </div>
      </div>

      ${
        routes.length
          ? `
        <section class="panel" style="margin-bottom:16px;">
          <div class="panel-head">
            <h2 class="panel-title">${esc(originShort)} → ${esc(destShort)} Schematic</h2>
            <div class="action-row">
              <span class="panel-meta">Selected: ${esc(selected.name)}</span>
              <button type="button" id="broadcast-route-btn" class="btn btn-primary btn-sm">Broadcast Diversion</button>
            </div>
          </div>
          <div class="map-stage" style="padding:10px 16px;">
            <svg viewBox="0 0 600 192" style="display:block;width:100%;max-height:192px;height:auto;" role="img" aria-label="Route comparison diagram">
              ${routes
                .map((r, i) => {
                  const col = densityToken(r.density);
                  const active = i === state.selectedRouteIdx;
                  const path = lanePaths[i] || lanePaths[1];
                  return `
                    <path d="${path}" fill="none" stroke="${active ? col : 'var(--map-line)'}" stroke-width="${active ? 2.6 : 1.4}" stroke-dasharray="${active ? 'none' : '4 4'}" opacity="${active ? 1 : 0.7}" />
                  `;
                })
                .join('')}
              <circle cx="56" cy="96" r="7" fill="var(--brand)" stroke="var(--map-pin-stroke)" stroke-width="2" />
              <text x="56" y="122" text-anchor="middle" fill="var(--ink)" font-family="IBM Plex Sans, sans-serif" font-size="11.5" font-weight="600">${esc(originShort)}</text>
              <circle cx="544" cy="96" r="7" fill="var(--sig-low)" stroke="var(--map-pin-stroke)" stroke-width="2" />
              <text x="544" y="122" text-anchor="middle" fill="var(--ink)" font-family="IBM Plex Sans, sans-serif" font-size="11.5" font-weight="600">${esc(destShort)}</text>
            </svg>
          </div>
        </section>

        <div class="grid-three">
          ${routes
            .map((r, i) => {
              const col = densityToken(r.density);
              return `
                <button type="button" class="route-card ${i === state.selectedRouteIdx ? 'selected' : ''}" data-route-idx="${i}">
                  <div class="route-head">
                    <span class="route-name">${esc(r.name)}</span>
                    ${r.recommended ? `<span class="route-badge">Recommended</span>` : `<span class="status-inline" style="color:${col};font-size:11px;">${densityLabel(r.density)}</span>`}
                  </div>
                  <div class="route-metrics">
                    <span class="route-time">${esc(r.duration)}</span>
                    <span class="route-dist">${esc(r.distance)}</span>
                  </div>
                  <div style="font-size:12px;color:var(--ink-2);">${esc(r.via || 'Active corridor')}</div>
                  <span class="meter-track"><span class="meter-fill" style="--p:${(r.density / 100).toFixed(3)};background:${col}"></span></span>
                  <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--ink-3);">
                    <span>Estimated load</span>
                    <span class="mono" style="color:${col};font-weight:600;">${r.density}%</span>
                  </div>
                </button>
              `;
            })
            .join('')}
        </div>
      `
          : `<div class="panel"><div class="panel-body" style="color:var(--ink-2);">Choose two different stations to calculate route options.</div></div>`
      }
    </div>
  `;
}

function renderHub() {
  const howrah = getHub(3) || { density: 78, inflow: 4820, outflow: 4150, dwell: 14, name: 'Howrah Station' };
  const s = state.howrahSensors || { status: 'online', coverage: 98, active_nodes: 18, total_nodes: 18, latency: 14 };
  const avgPlatform = state.platforms.length
    ? Math.round(state.platforms.reduce((sum, p) => sum + p.load, 0) / state.platforms.length)
    : 63;
  const peakPlatform = state.platforms.length
    ? state.platforms.reduce((best, p) => (p.load > best.load ? p : best), state.platforms[0])
    : { number: 6, load: 85 };

  return `
    <div class="view">
      <div class="page-head">
        <div>
          <h1 class="page-title">Howrah Junction Platforms</h1>
          <p class="page-sub">Select any platform row to adjust occupancy after delayed arrivals and optionally raise a congestion alert.</p>
        </div>
        <span class="panel-meta">Hub code: HWH</span>
      </div>

      <section class="kpi-grid">
        <div class="kpi-card">
          <span class="kpi-label">Terminal Occupancy</span>
          <span class="kpi-value" id="hub-kpi-occ" style="color:${densityToken(howrah.density)}">${howrah.density}%</span>
          <span class="kpi-foot"><span style="color:${densityToken(howrah.density)};text-transform:capitalize;font-weight:500;">${densityLabel(howrah.density)}</span><span class="mono">HWH</span></span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Hourly Inflow</span>
          <span class="kpi-value">${formatNumber(howrah.inflow)}</span>
          <span class="kpi-foot"><span>Concourse turnstiles</span><span>/ hr</span></span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Hourly Outflow</span>
          <span class="kpi-value">${formatNumber(howrah.outflow)}</span>
          <span class="kpi-foot"><span>Avg platform</span><span class="mono">${avgPlatform}%</span></span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Average Dwell</span>
          <span class="kpi-value">${howrah.dwell} min</span>
          <span class="kpi-foot"><span>Sensor latency</span><span class="mono">${s.latency} ms</span></span>
        </div>
      </section>

      <div class="grid-overview">
        <section class="panel">
          <div class="panel-head">
            <h2 class="panel-title">Platforms 01–08</h2>
            <span class="panel-meta">Click row to edit</span>
          </div>
          <div>
            ${state.platforms
              .map((p) => {
                const col = densityToken(p.load);
                const isEditing = state.editingPlatform === p.number;
                return `
                  <button type="button" class="platform-row ${isEditing ? 'active' : ''}" data-edit-platform="${p.number}">
                    <span class="mono" style="font-weight:600;color:var(--ink);">Platform ${String(p.number).padStart(2, '0')}</span>
                    <span class="meter-track"><span class="meter-fill" style="--p:${(p.load / 100).toFixed(3)};background:${col}"></span></span>
                    <span class="mono" style="text-align:right;font-weight:600;color:var(--ink);">${p.load}%</span>
                    <span class="status-inline" style="color:${col};justify-content:flex-end;">
                      <span class="status-dot" style="background:${col}"></span>${densityLabel(p.load)}
                    </span>
                  </button>
                  ${
                    isEditing
                      ? `
                    <form class="platform-editor" data-save-platform="${p.number}">
                      <div style="display:flex;align-items:center;justify-content:space-between;">
                        <span class="field-label" style="margin:0;">Platform ${String(p.number).padStart(2, '0')} occupancy</span>
                        <span class="mono" id="plat-range-val" style="font-size:12px;font-weight:600;color:var(--accent);">${p.load}%</span>
                      </div>
                      <input type="range" min="0" max="100" value="${p.load}" class="range-ctrl" id="plat-range-input" />
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
                        <label class="check-inline">
                          <input type="checkbox" id="plat-notify" checked />
                          <span>Create incident alert if ≥75%</span>
                        </label>
                        <div class="action-row">
                          <button type="button" class="btn btn-secondary btn-sm" id="plat-cancel">Cancel</button>
                          <button type="submit" class="btn btn-primary btn-sm">Save Load</button>
                        </div>
                      </div>
                    </form>
                  `
                      : ''
                  }
                `;
              })
              .join('')}
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <h2 class="panel-title">Hardware Telemetry</h2>
            <span class="status-inline" style="color:var(--sig-low);"><span class="status-dot" style="background:var(--sig-low);"></span>${esc(s.status)}</span>
          </div>
          <div class="panel-body">
            <div class="kv-list">
              <div class="kv-row"><span class="kv-k">Spatial coverage</span><span class="kv-v">${s.coverage}%</span></div>
              <div class="kv-row"><span class="kv-k">Active nodes</span><span class="kv-v">${s.active_nodes} / ${s.total_nodes}</span></div>
              <div class="kv-row"><span class="kv-k">Median latency</span><span class="kv-v">${s.latency} ms</span></div>
              <div class="kv-row"><span class="kv-k">Refresh cadence</span><span class="kv-v">${state.simulationEnabled ? '3.0 sec' : 'Hold'}</span></div>
              <div class="kv-row"><span class="kv-k">Peak platform</span><span class="kv-v" style="color:${densityToken(peakPlatform.load)}">P${String(peakPlatform.number).padStart(2, '0')} · ${peakPlatform.load}%</span></div>
            </div>
          </div>
        </section>
      </div>
    </div>
  `;
}

function renderLidar() {
  const l = state.lidar || {
    status: 'online',
    coverage: 98,
    active_nodes: 18,
    total_nodes: 18,
    latency: 14,
    estimate: '2.4M',
    density: 92,
    per_minute: '+184/min',
    zones: [
      { name: 'Concourse', value: '1.1M' },
      { name: 'Platforms 1–4', value: '820K' },
      { name: 'Entrance gates', value: '480K' }
    ]
  };
  const liveDensity = getHub(1)?.density ?? l.density;
  const nodes = Array.from({ length: l.total_nodes || 18 }, (_, idx) => {
    const id = `SDH-N${String(idx + 1).padStart(2, '0')}`;
    const ms = (l.latency || 14) + ((idx * 3) % 7) - 3;
    const zone = idx < 6 ? 'Concourse' : idx < 12 ? 'Platforms' : 'Gates';
    return { id, ms, zone, online: idx < (l.active_nodes || 18) };
  });

  return `
    <div class="view">
      <div class="page-head">
        <div>
          <h1 class="page-title">Sealdah Sensor Grid</h1>
          <p class="page-sub">Optical node health, coverage allocation, and zone throughput across Sealdah Station (SDH).</p>
        </div>
        <span class="panel-meta">Live zone load: <strong id="lidar-live-text" style="color:${densityToken(liveDensity)}">${liveDensity}%</strong></span>
      </div>

      <section class="kpi-grid">
        <div class="kpi-card">
          <span class="kpi-label">Daily Optical Passes</span>
          <span class="kpi-value">${esc(l.estimate)}</span>
          <span class="kpi-foot"><span>Throughput rate</span><span class="mono">${esc(l.per_minute)}</span></span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Active Nodes</span>
          <span class="kpi-value">${l.active_nodes}/${l.total_nodes}</span>
          <span class="kpi-foot"><span>Status</span><span style="color:var(--sig-low);font-weight:500;">Nominal</span></span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Perimeter Coverage</span>
          <span class="kpi-value">${l.coverage}%</span>
          <span class="kpi-foot"><span>3 monitored zones</span><span class="mono">SDH</span></span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Median Latency</span>
          <span class="kpi-value">${l.latency} ms</span>
          <span class="kpi-foot"><span>Packet loss</span><span class="mono">0.0%</span></span>
        </div>
      </section>

      <div class="grid-overview">
        <section class="panel">
          <div class="panel-head">
            <h2 class="panel-title">Node Health Matrix</h2>
            <span class="panel-meta">18 optical counters</span>
          </div>
          <div class="panel-body">
            <div class="node-grid">
              ${nodes
                .map(
                  (n) => `
                    <div class="node-cell">
                      <span class="node-id">${n.id}</span>
                      <span style="font-size:11px;color:var(--ink-3);">${n.zone}</span>
                      <span class="node-ms">${n.online ? `${n.ms} ms` : 'Offline'}</span>
                    </div>
                  `
                )
                .join('')}
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <h2 class="panel-title">Zone Volume Breakdown</h2>
            <span class="panel-meta">Today</span>
          </div>
          <table class="data-table">
            <thead>
              <tr>
                <th>Zone</th>
                <th class="num">Passes</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              ${l.zones
                .map(
                  (z) => `
                    <tr>
                      <td style="color:var(--ink);font-weight:500;">${esc(z.name)}</td>
                      <td class="num mono">${esc(z.value)}</td>
                      <td><span class="status-inline" style="color:var(--sig-low);"><span class="status-dot" style="background:var(--sig-low);"></span>Active</span></td>
                    </tr>
                  `
                )
                .join('')}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  `;
}

function renderAnalytics() {
  const a = state.analytics || {
    today: { footfall: 2400000, avg_density: 68, peak: 92, sensors_online: 98 },
    trend: [],
    distribution: [
      { name: 'Low', value: 17, color: '#15803d' },
      { name: 'Moderate', value: 33, color: '#b45309' },
      { name: 'High', value: 33, color: '#c2410c' },
      { name: 'Critical', value: 17, color: '#b91c1c' }
    ]
  };
  const liveStats = computeStats();
  const trendPoints = a.trend.map((t, i) => ({
    label: new Date(t.ts).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false }) || `T-${i}`,
    value: t.value
  }));
  const bandColors = {
    Low: 'var(--sig-low)',
    Moderate: 'var(--sig-mod)',
    High: 'var(--sig-high)',
    Critical: 'var(--sig-crit)'
  };
  const dist = Array.isArray(a.distribution) ? a.distribution : [];

  return `
    <div class="view">
      <div class="page-head">
        <div>
          <h1 class="page-title">Operational Reports</h1>
          <p class="page-sub">Hourly load history, congestion band breakdown, and full shift activity log for handover.</p>
        </div>
        <div class="action-row no-print">
          <button type="button" class="btn btn-primary btn-sm" data-export-csv>Export CSV</button>
          <button type="button" class="btn btn-secondary btn-sm" data-print-report>Print Report</button>
        </div>
      </div>

      <section class="kpi-grid">
        <div class="kpi-card">
          <span class="kpi-label">Daily Footfall</span>
          <span class="kpi-value">${formatCompact(a.today.footfall)}</span>
          <span class="kpi-foot"><span>Total gate passes</span><span>6 hubs</span></span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Live Average Load</span>
          <span class="kpi-value">${liveStats.avg || a.today.avg_density}%</span>
          <span class="kpi-foot"><span>Current snapshot</span><span class="mono">${liveStats.inflow > 0 ? `${formatNumber(liveStats.inflow)}/hr` : '—'}</span></span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Recorded Peak</span>
          <span class="kpi-value" style="color:${densityToken(Math.max(a.today.peak, liveStats.peak))}">${Math.max(a.today.peak, liveStats.peak)}%</span>
          <span class="kpi-foot"><span>Highest observed</span><span class="mono">${esc(liveStats.peakName)}</span></span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Sensor Uptime</span>
          <span class="kpi-value">${a.today.sensors_online}%</span>
          <span class="kpi-foot"><span>108 total counters</span><span>Nominal</span></span>
        </div>
      </section>

      <div class="grid-overview" style="margin-bottom:16px;">
        <section class="panel">
          <div class="panel-head">
            <h2 class="panel-title">Hourly Average Density</h2>
            <span class="panel-meta">Last 9 hours</span>
          </div>
          <div class="panel-body">
            ${trendPoints.length ? buildEngineeringChartSVG(trendPoints, { id: 'analytics', min: 20, max: 100, thresholds: true, ariaLabel: 'Hourly average density trend' }) : '<p style="color:var(--ink-3);margin:0;">No trend data available.</p>'}
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <h2 class="panel-title">Congestion Band Share</h2>
            <span class="panel-meta">${state.hubs.length || 6} stations</span>
          </div>
          <div class="panel-body">
            <div style="display:flex;height:14px;border-radius:3px;overflow:hidden;margin-bottom:16px;background:var(--track);">
              ${dist
                .map((b) =>
                  Number(b.value) > 0
                    ? `<div style="width:${Number(b.value)}%;background:${bandColors[b.name] || esc(b.color)};" title="${esc(b.name)}: ${Number(b.value)}%"></div>`
                    : ''
                )
                .join('')}
            </div>
            <div class="kv-list">
              ${dist
                .map(
                  (b) => `
                    <div class="kv-row">
                      <span class="status-inline" style="color:var(--ink-2);">
                        <span class="status-dot" style="background:${bandColors[b.name] || esc(b.color)}"></span>${esc(b.name)}
                      </span>
                      <span class="kv-v">${Number(b.value || 0)}%</span>
                    </div>
                  `
                )
                .join('')}
            </div>
          </div>
        </section>
      </div>

      <section class="panel">
        <div class="panel-head">
          <h2 class="panel-title">Shift Activity Log</h2>
          <span class="panel-meta">${state.shiftLog.length} entries</span>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Time (IST)</th>
                <th>Action</th>
                <th>Target</th>
                <th>Detail</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              ${
                state.shiftLog.length
                  ? state.shiftLog
                      .map(
                        (l) => `
                          <tr>
                            <td class="mono" style="white-space:nowrap;">${esc(formatLogTime(l.created_at))}</td>
                            <td class="mono" style="font-size:11.5px;color:var(--accent);white-space:nowrap;">${esc(l.action)}</td>
                            <td style="color:var(--ink);font-weight:500;white-space:nowrap;">${esc(l.target)}</td>
                            <td>${esc(l.detail)}</td>
                            <td style="color:var(--ink-3);white-space:nowrap;">${esc(l.actor)}</td>
                          </tr>
                        `
                      )
                      .join('')
                  : `<tr><td colspan="5" style="padding:18px;color:var(--ink-3);">No shift entries recorded yet.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;
}

function renderAlerts() {
  const unreadCount = state.alerts.filter((a) => !a.read).length;
  const critCount = state.alerts.filter((a) => a.type === 'critical').length;
  const q = state.alertQuery.trim().toLowerCase();
  const baseList =
    state.alertFilter === 'unread'
      ? state.alerts.filter((a) => !a.read)
      : state.alertFilter === 'critical'
      ? state.alerts.filter((a) => a.type === 'critical')
      : state.alerts;
  const list = q
    ? baseList.filter(
        (a) =>
          a.message.toLowerCase().includes(q) ||
          a.location.toLowerCase().includes(q) ||
          a.type.toLowerCase().includes(q)
      )
    : baseList;

  return `
    <div class="view">
      <div class="page-head">
        <div>
          <h1 class="page-title">Incident Dispatch Queue</h1>
          <p class="page-sub">Log field incidents, triage congestion breaches, and acknowledge active alerts across connected desks.</p>
        </div>
        <div class="action-row no-print">
          <button type="button" class="btn ${state.alertFormOpen ? 'btn-secondary' : 'btn-primary'} btn-sm" id="toggle-alert-form">
            ${state.alertFormOpen ? 'Close Form' : 'Log Incident'}
          </button>
          ${unreadCount > 0 ? `<button type="button" class="btn btn-secondary btn-sm" id="mark-all-read">Mark All Read</button>` : ''}
        </div>
      </div>

      ${
        state.alertFormOpen
          ? `
        <section class="panel" style="margin-bottom:16px;">
          <div class="panel-head">
            <h2 class="panel-title">New Incident Report</h2>
            <span class="panel-meta">Synced live to all consoles</span>
          </div>
          <form id="new-alert-form" class="panel-body form-grid">
            <div>
              <label for="alert-type" class="field-label">Severity</label>
              <select id="alert-type" class="select-ctrl" style="width:100%;">
                <option value="high">High</option>
                <option value="critical">Critical</option>
                <option value="info">Info</option>
                <option value="success">Resolved</option>
              </select>
            </div>
            <div>
              <label for="alert-message" class="field-label">Summary</label>
              <input id="alert-message" type="text" class="input-ctrl" placeholder="e.g. Gate 3 turnstile fault" maxlength="140" required />
            </div>
            <div>
              <label for="alert-location" class="field-label">Station / Detail</label>
              <input id="alert-location" type="text" class="input-ctrl" placeholder="e.g. Howrah Station east concourse" maxlength="160" required />
            </div>
            <button type="submit" class="btn btn-primary">Publish</button>
          </form>
        </section>
      `
          : ''
      }

      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px;flex-wrap:wrap;" class="no-print">
        <div class="tab-group" role="tablist" aria-label="Filter incidents">
          <button type="button" class="tab-btn ${state.alertFilter === 'all' ? 'active' : ''}" data-alert-filter="all" role="tab" aria-selected="${state.alertFilter === 'all'}">All (${state.alerts.length})</button>
          <button type="button" class="tab-btn ${state.alertFilter === 'unread' ? 'active' : ''}" data-alert-filter="unread" role="tab" aria-selected="${state.alertFilter === 'unread'}">Unread (${unreadCount})</button>
          <button type="button" class="tab-btn ${state.alertFilter === 'critical' ? 'active' : ''}" data-alert-filter="critical" role="tab" aria-selected="${state.alertFilter === 'critical'}">Critical (${critCount})</button>
        </div>
        <input type="search" id="alert-search" class="input-ctrl compact" placeholder="Search incidents… (/)" value="${esc(state.alertQuery)}" aria-label="Search incidents" />
      </div>

      <section class="panel">
        ${
          list.length
            ? list
                .map(
                  (a) => `
                    <div class="list-row ${a.read ? 'is-read' : ''}">
                      <span class="list-tag" style="color:${severityToken(a.type)}">${esc(a.type)}</span>
                      <div>
                        <div class="list-title">${esc(a.message)}</div>
                        <div class="list-sub">${esc(a.location)}</div>
                      </div>
                      <div class="list-side">
                        <span class="list-time">${esc(a.ago)}</span>
                        <div class="action-row no-print" style="gap:10px;">
                          ${
                            a.read
                              ? `<button type="button" class="link-btn link-muted" data-reopen-alert="${a.id}">Reopen</button>`
                              : `<button type="button" class="link-btn" data-mark-read="${a.id}">Mark read</button>`
                          }
                          <button type="button" class="link-btn link-danger" data-delete-alert="${a.id}">Remove</button>
                        </div>
                      </div>
                    </div>
                  `
                )
                .join('')
            : `<div class="panel-body" style="color:var(--ink-3);">No matching incidents found.</div>`
        }
      </section>
    </div>
  `;
}

function renderAbout() {
  return `
    <div class="view">
      <div class="page-head">
        <div>
          <h1 class="page-title">System Specifications</h1>
          <p class="page-sub">Operational scope, telemetry thresholds, and technical parameters for the Kolkata CrowdFlow deployment.</p>
        </div>
      </div>

      <div class="grid-overview">
        <div class="stack-16">
          <section class="panel">
            <div class="panel-head">
              <h2 class="panel-title">Deployment Overview</h2>
              <span class="panel-meta">Kolkata Metropolitan Area</span>
            </div>
            <div class="panel-body">
              <div class="kv-list">
                <div class="kv-row"><span class="kv-k">Monitored terminals</span><span class="kv-v">6 hubs (SDH, ESP, HWH, PKS, SHM, DDJ)</span></div>
                <div class="kv-row"><span class="kv-k">Optical counter nodes</span><span class="kv-v">108 active units</span></div>
                <div class="kv-row"><span class="kv-k">Telemetry cadence</span><span class="kv-v">3.0 seconds (WebSocket)</span></div>
                <div class="kv-row"><span class="kv-k">Persistence layer</span><span class="kv-v">SQLite (atomic local store)</span></div>
                <div class="kv-row"><span class="kv-k">Export formats</span><span class="kv-v">CSV snapshot, Print HTML</span></div>
                <div class="kv-row"><span class="kv-k">Privacy compliance</span><span class="kv-v">Anonymous depth counts only</span></div>
              </div>
            </div>
          </section>

          <section class="panel">
            <div class="panel-head">
              <h2 class="panel-title">Occupancy Threshold Bands</h2>
              <span class="panel-meta">Standard SOP</span>
            </div>
            <table class="data-table">
              <thead>
                <tr>
                  <th>Band</th>
                  <th>Range</th>
                  <th>Operational Protocol</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><span class="status-inline" style="color:var(--sig-low);"><span class="status-dot" style="background:var(--sig-low);"></span>Low</span></td>
                  <td class="mono">0–49%</td>
                  <td>Normal staffing and standard gate throughput.</td>
                </tr>
                <tr>
                  <td><span class="status-inline" style="color:var(--sig-mod);"><span class="status-dot" style="background:var(--sig-mod);"></span>Moderate</span></td>
                  <td class="mono">50–74%</td>
                  <td>Monitor net inflow delta; prepare standby announcements.</td>
                </tr>
                <tr>
                  <td><span class="status-inline" style="color:var(--sig-high);"><span class="status-dot" style="background:var(--sig-high);"></span>High</span></td>
                  <td class="mono">75–89%</td>
                  <td>Open auxiliary exit gates and display alternate routes.</td>
                </tr>
                <tr>
                  <td><span class="status-inline" style="color:var(--sig-crit);"><span class="status-dot" style="background:var(--sig-crit);"></span>Critical</span></td>
                  <td class="mono">90–100%</td>
                  <td>Throttle entry turnstiles and issue diversion order.</td>
                </tr>
              </tbody>
            </table>
          </section>
        </div>

        <figure class="photo-frame">
          <img src="/assets/station.jpg" alt="Howrah Junction railway concourse during evening rush" />
          <figcaption>Howrah Junction (HWH) main concourse — primary west-bank interchange serving platforms 01–08 with 18 active optical counters.</figcaption>
        </figure>
      </div>
    </div>
  `;
}

function render() {
  const meta = PAGE_META[state.route] || PAGE_META.home;
  topbarPage.textContent = meta.label;
  topbarCta.textContent = meta.cta;
  topbarCta.dataset.nav = meta.ctaTarget;

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.nav === state.route);
  });

  if (state.route === 'home') appEl.innerHTML = renderHome();
  else if (state.route === 'map') appEl.innerHTML = renderLiveMap();
  else if (state.route === 'predictions') appEl.innerHTML = renderPredictions();
  else if (state.route === 'routes') appEl.innerHTML = renderRoutes();
  else if (state.route === 'hub') appEl.innerHTML = renderHub();
  else if (state.route === 'lidar') appEl.innerHTML = renderLidar();
  else if (state.route === 'analytics') appEl.innerHTML = renderAnalytics();
  else if (state.route === 'alerts') appEl.innerHTML = renderAlerts();
  else if (state.route === 'about') appEl.innerHTML = renderAbout();
  else appEl.innerHTML = renderHome();

  wireViewEvents();
}

async function refreshRoutes() {
  if (state.routeOrigin === state.routeDest) {
    state.routes = [];
    state.selectedRouteIdx = 0;
    render();
    return;
  }
  try {
    const routes = await fetchJSON(
      `/api/routes?origin=${encodeURIComponent(state.routeOrigin)}&destination=${encodeURIComponent(state.routeDest)}`
    );
    state.routes = requireArray(routes, '/api/routes');
    state.selectedRouteIdx = 0;
    render();
  } catch (err) {
    showToast(`Route lookup failed: ${err.message}`, 'error');
  }
}

async function refreshPredictions(hubName) {
  try {
    state.forecastHub = hubName;
    const preds = await fetchJSON(`/api/predictions?hub=${encodeURIComponent(hubName)}`);
    state.predictions = requireObject(preds, '/api/predictions');
    render();
  } catch (err) {
    showToast(`Forecast lookup failed: ${err.message}`, 'error');
  }
}

function wireViewEvents() {
  appEl.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      navigate(el.dataset.nav);
    });
  });

  const quickLogBtn = document.getElementById('quick-log-incident');
  if (quickLogBtn) {
    quickLogBtn.addEventListener('click', () => {
      state.alertFormOpen = true;
      navigate('alerts');
      document.getElementById('alert-message')?.focus();
    });
  }

  appEl.querySelectorAll('[data-export-csv]').forEach((btn) => {
    btn.addEventListener('click', downloadCsvSnapshot);
  });

  appEl.querySelectorAll('[data-print-report]').forEach((btn) => {
    btn.addEventListener('click', () => window.print());
  });

  appEl.querySelectorAll('[data-sort]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const col = btn.dataset.sort;
      if (state.sortBy === col) state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
      else {
        state.sortBy = col;
        state.sortDir = col === 'name' ? 'asc' : 'desc';
      }
      render();
    });
  });

  appEl.querySelectorAll('[data-open-hub]').forEach((el) => {
    el.addEventListener('click', () => {
      const id = Number(el.dataset.openHub);
      state.selectedHubId = id;
      navigate(id === 3 ? 'hub' : 'map');
    });
  });

  appEl.querySelectorAll('[data-select-hub]').forEach((el) => {
    el.addEventListener('click', () => {
      state.selectedHubId = Number(el.dataset.selectHub);
      render();
    });
  });

  appEl.querySelectorAll('[data-forecast-hub]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.forecastHub = btn.dataset.forecastHub;
      navigate('predictions');
      await refreshPredictions(state.forecastHub);
    });
  });

  appEl.querySelectorAll('[data-hub]').forEach((node) => {
    const select = () => {
      state.selectedHubId = Number(node.dataset.hub);
      render();
    };
    node.addEventListener('click', select);
    node.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        select();
      }
    });
  });

  appEl.querySelectorAll('[data-scrub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.forecastIndex = Number(btn.dataset.scrub);
      render();
    });
  });

  appEl.querySelectorAll('[data-clear-diversion]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.clearDiversion);
      try {
        const res = await fetchJSON(`/api/diversions/${id}/clear`, { method: 'POST' });
        state.diversions = res.diversions || state.diversions.filter((d) => d.id !== id);
        if (res.log) prependShiftLog(res.log);
        showToast('Diversion order cleared.', 'success');
        render();
      } catch (err) {
        showToast(`Failed to clear diversion: ${err.message}`, 'error');
      }
    });
  });

  const hubSearch = document.getElementById('hub-search');
  if (hubSearch) {
    hubSearch.addEventListener('input', (e) => {
      const pos = e.target.selectionStart;
      state.hubQuery = e.target.value;
      render();
      const ref = document.getElementById('hub-search');
      if (ref) {
        ref.focus();
        ref.setSelectionRange(pos, pos);
      }
    });
  }

  const overrideRange = document.getElementById('override-range');
  const overrideVal = document.getElementById('override-val');
  if (overrideRange && overrideVal) {
    overrideRange.addEventListener('input', () => {
      overrideVal.textContent = `${overrideRange.value}%`;
    });
  }

  const overrideForm = document.getElementById('override-form');
  if (overrideForm) {
    overrideForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const density = Number(overrideRange?.value ?? 50);
      const reason = document.getElementById('override-reason')?.value.trim() || '';
      try {
        const res = await fetchJSON(`/api/hubs/${state.selectedHubId}/density`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ density, reason })
        });
        applyLiveUpdates([res]);
        if (res.log) prependShiftLog(res.log);
        showToast(`${res.name} updated to ${res.density}%.`, 'success');
        render();
      } catch (err) {
        showToast(`Override failed: ${err.message}`, 'error');
      }
    });
  }

  const activateDivBtn = document.getElementById('activate-diversion-btn');
  if (activateDivBtn) {
    activateDivBtn.addEventListener('click', async () => {
      const hub = getHub(state.selectedHubId);
      const note = document.getElementById('override-reason')?.value.trim() || '';
      try {
        const res = await fetchJSON('/api/diversions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hub_id: state.selectedHubId, note })
        });
        state.diversions = res.diversions || state.diversions;
        if (res.alert && !state.alerts.some((a) => a.id === res.alert.id)) {
          state.alerts = [res.alert, ...state.alerts];
          updateAlertBadge();
        }
        if (res.log) prependShiftLog(res.log);
        showToast(`Diversion issued for ${hub ? hub.name : 'station'}.`, 'success');
        render();
      } catch (err) {
        showToast(`Could not issue diversion: ${err.message}`, 'error');
      }
    });
  }

  const forecastSelect = document.getElementById('forecast-hub-select');
  if (forecastSelect) {
    forecastSelect.addEventListener('change', (e) => refreshPredictions(e.target.value));
  }

  const originSel = document.getElementById('route-origin');
  const destSel = document.getElementById('route-dest');
  const swapBtn = document.getElementById('swap-route-btn');
  if (originSel) {
    originSel.addEventListener('change', (e) => {
      state.routeOrigin = e.target.value;
      refreshRoutes();
    });
  }
  if (destSel) {
    destSel.addEventListener('change', (e) => {
      state.routeDest = e.target.value;
      refreshRoutes();
    });
  }
  if (swapBtn) {
    swapBtn.addEventListener('click', () => {
      const tmp = state.routeOrigin;
      state.routeOrigin = state.routeDest;
      state.routeDest = tmp;
      refreshRoutes();
    });
  }
  appEl.querySelectorAll('[data-route-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedRouteIdx = Number(btn.dataset.routeIdx);
      render();
    });
  });

  const broadcastRouteBtn = document.getElementById('broadcast-route-btn');
  if (broadcastRouteBtn) {
    broadcastRouteBtn.addEventListener('click', async () => {
      const originHub = state.hubs.find((h) => h.name === state.routeOrigin);
      const selectedRoute = state.routes[state.selectedRouteIdx] || state.routes[0];
      if (!originHub || !selectedRoute) return;
      const note = `Direct passengers to ${selectedRoute.name} (${selectedRoute.duration}, ${selectedRoute.density}% load) toward ${state.routeDest}.`;
      try {
        const res = await fetchJSON('/api/diversions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hub_id: originHub.id, note })
        });
        state.diversions = res.diversions || state.diversions;
        if (res.alert && !state.alerts.some((a) => a.id === res.alert.id)) {
          state.alerts = [res.alert, ...state.alerts];
          updateAlertBadge();
        }
        if (res.log) prependShiftLog(res.log);
        showToast(`Diversion broadcast for ${originHub.name}.`, 'success');
      } catch (err) {
        showToast(`Broadcast failed: ${err.message}`, 'error');
      }
    });
  }

  appEl.querySelectorAll('[data-edit-platform]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const num = Number(btn.dataset.editPlatform);
      state.editingPlatform = state.editingPlatform === num ? null : num;
      render();
    });
  });
  const platRange = document.getElementById('plat-range-input');
  const platRangeVal = document.getElementById('plat-range-val');
  if (platRange && platRangeVal) {
    platRange.addEventListener('input', () => {
      platRangeVal.textContent = `${platRange.value}%`;
    });
  }
  const platCancel = document.getElementById('plat-cancel');
  if (platCancel) {
    platCancel.addEventListener('click', () => {
      state.editingPlatform = null;
      render();
    });
  }
  appEl.querySelectorAll('[data-save-platform]').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const num = Number(form.dataset.savePlatform);
      const load = Number(document.getElementById('plat-range-input')?.value ?? 50);
      const notify = Boolean(document.getElementById('plat-notify')?.checked);
      try {
        const res = await fetchJSON(`/api/hubs/3/platforms/${num}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ load, notify })
        });
        const idx = state.platforms.findIndex((p) => p.number === num);
        if (idx >= 0) state.platforms[idx] = res.platform;
        if (res.alert && !state.alerts.some((a) => a.id === res.alert.id)) {
          state.alerts = [res.alert, ...state.alerts];
          updateAlertBadge();
        }
        if (res.log) prependShiftLog(res.log);
        state.editingPlatform = null;
        showToast(`Platform ${String(num).padStart(2, '0')} updated to ${load}%.`, 'success');
        render();
      } catch (err) {
        showToast(`Platform update failed: ${err.message}`, 'error');
      }
    });
  });

  const toggleAlertFormBtn = document.getElementById('toggle-alert-form');
  if (toggleAlertFormBtn) {
    toggleAlertFormBtn.addEventListener('click', () => {
      state.alertFormOpen = !state.alertFormOpen;
      render();
      if (state.alertFormOpen) document.getElementById('alert-message')?.focus();
    });
  }
  const newAlertForm = document.getElementById('new-alert-form');
  if (newAlertForm) {
    newAlertForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const type = document.getElementById('alert-type')?.value || 'high';
      const message = document.getElementById('alert-message')?.value.trim() || '';
      const location = document.getElementById('alert-location')?.value.trim() || '';
      try {
        const res = await fetchJSON('/api/alerts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type, message, location })
        });
        if (res.alert && !state.alerts.some((a) => a.id === res.alert.id)) {
          state.alerts = [res.alert, ...state.alerts];
          updateAlertBadge();
        }
        if (res.log) prependShiftLog(res.log);
        state.alertFormOpen = false;
        showToast('Incident published.', 'success');
        render();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }
  const alertSearch = document.getElementById('alert-search');
  if (alertSearch) {
    alertSearch.addEventListener('input', (e) => {
      const pos = e.target.selectionStart;
      state.alertQuery = e.target.value;
      render();
      const ref = document.getElementById('alert-search');
      if (ref) {
        ref.focus();
        ref.setSelectionRange(pos, pos);
      }
    });
  }
  appEl.querySelectorAll('[data-alert-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.alertFilter = btn.dataset.alertFilter;
      render();
    });
  });
  appEl.querySelectorAll('[data-mark-read]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.markRead);
      try {
        await fetchJSON(`/api/alerts/${id}/read`, { method: 'POST' });
        const item = state.alerts.find((a) => a.id === id);
        if (item) item.read = true;
        updateAlertBadge();
        render();
      } catch (err) {
        showToast(`Update failed: ${err.message}`, 'error');
      }
    });
  });
  appEl.querySelectorAll('[data-reopen-alert]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.reopenAlert);
      try {
        await fetchJSON(`/api/alerts/${id}/reopen`, { method: 'POST' });
        const item = state.alerts.find((a) => a.id === id);
        if (item) item.read = false;
        updateAlertBadge();
        render();
      } catch (err) {
        showToast(`Update failed: ${err.message}`, 'error');
      }
    });
  });
  appEl.querySelectorAll('[data-delete-alert]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.deleteAlert);
      try {
        const res = await fetchJSON(`/api/alerts/${id}`, { method: 'DELETE' });
        state.alerts = state.alerts.filter((a) => a.id !== id);
        if (res.log) prependShiftLog(res.log);
        updateAlertBadge();
        showToast('Incident removed.', 'info');
        render();
      } catch (err) {
        showToast(`Remove failed: ${err.message}`, 'error');
      }
    });
  });
  const markAllBtn = document.getElementById('mark-all-read');
  if (markAllBtn) {
    markAllBtn.addEventListener('click', async () => {
      try {
        const res = await fetchJSON('/api/alerts/read-all', { method: 'POST' });
        state.alerts.forEach((a) => { a.read = true; });
        if (res.log) prependShiftLog(res.log);
        updateAlertBadge();
        showToast('All incidents marked read.', 'success');
        render();
      } catch (err) {
        showToast(`Update failed: ${err.message}`, 'error');
      }
    });
  }
}

function closeMobileMenu() {
  sidebarEl.classList.remove('open');
  scrimEl.classList.remove('open');
  menuBtn.setAttribute('aria-expanded', 'false');
}

function openMobileMenu() {
  sidebarEl.classList.add('open');
  scrimEl.classList.add('open');
  menuBtn.setAttribute('aria-expanded', 'true');
}

function navigate(route) {
  const next = PAGE_META[route] ? route : 'home';
  state.route = next;
  if (location.hash !== `#${next}`) history.replaceState(null, '', `#${next}`);
  closeMobileMenu();
  window.scrollTo({ top: 0, behavior: 'auto' });
  render();
}

function applyLiveUpdates(updates) {
  for (const u of updates) {
    const existing = state.hubs.find((h) => h.id === u.id);
    if (existing) {
      existing.density = u.density;
      existing.label = densityLabel(u.density);
    }
    const color = densityToken(u.density);
    const label = densityLabel(u.density);

    const dEl = document.getElementById(`density-${u.id}`);
    if (dEl) dEl.textContent = `${u.density}%`;

    const mEl = document.getElementById(`meter-${u.id}`);
    if (mEl) {
      mEl.style.setProperty('--p', (u.density / 100).toFixed(3));
      mEl.style.backgroundColor = color;
    }

    const sEl = document.getElementById(`status-${u.id}`);
    if (sEl) {
      sEl.style.color = color;
      sEl.innerHTML = `<span class="status-dot" style="background:${color}"></span>${label}`;
    }

    const pinDot = document.getElementById(`pin-dot-${u.id}`);
    if (pinDot) pinDot.setAttribute('fill', color);

    const pinVal = document.getElementById(`pin-val-${u.id}`);
    if (pinVal) {
      pinVal.textContent = `${u.density}%`;
      pinVal.setAttribute('fill', color);
    }

    if (u.id === 1) {
      const scrubNow = document.getElementById('scrub-now-val');
      if (scrubNow) scrubNow.textContent = `${u.density}%`;
      if (state.forecastIndex === 0) {
        const forecastVal = document.getElementById('forecast-val');
        if (forecastVal) {
          forecastVal.textContent = `${u.density}%`;
          forecastVal.style.color = color;
        }
      }
      const lidarLive = document.getElementById('lidar-live-text');
      if (lidarLive) {
        lidarLive.textContent = `${u.density}%`;
        lidarLive.style.color = color;
      }
    }

    if (u.id === 3) {
      const hubKpiOcc = document.getElementById('hub-kpi-occ');
      if (hubKpiOcc) {
        hubKpiOcc.textContent = `${u.density}%`;
        hubKpiOcc.style.color = color;
      }
    }

    if (u.id === state.selectedHubId) {
      const iDens = document.getElementById('inspector-density');
      if (iDens) iDens.textContent = `${u.density}%`;
      const iStatus = document.getElementById('inspector-status');
      if (iStatus) {
        iStatus.style.color = color;
        iStatus.innerHTML = `<span class="status-dot" style="background:${color}"></span>${label}`;
      }
      const iMeter = document.getElementById('inspector-meter');
      if (iMeter) {
        iMeter.style.setProperty('--p', (u.density / 100).toFixed(3));
        iMeter.style.backgroundColor = color;
      }
    }
  }

  const stats = computeStats();
  const kpiAvg = document.getElementById('kpi-avg');
  if (kpiAvg) kpiAvg.textContent = `${stats.avg}%`;
  const kpiPeak = document.getElementById('kpi-peak');
  if (kpiPeak) {
    kpiPeak.textContent = `${stats.peak}%`;
    kpiPeak.style.color = densityToken(stats.peak);
  }
  const kpiPeakName = document.getElementById('kpi-peak-name');
  if (kpiPeakName) kpiPeakName.textContent = stats.peakName;
}

function connectWS() {
  if (state.dataMode === 'local') {
    if (localTickTimer) clearInterval(localTickTimer);
    localTickTimer = setInterval(() => {
      if (!state.simulationEnabled) return;
      const updates = tickLocalHubs();
      if (Array.isArray(updates)) applyLiveUpdates(updates);
    }, 3000);
    return;
  }

  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  let ws;
  try {
    ws = new WebSocket(`${proto}//${location.host}/`);
  } catch {
    return;
  }

  ws.addEventListener('message', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (data.log) prependShiftLog(data.log);
      if (data.type === 'hello' && typeof data.simulation === 'boolean') {
        state.simulationEnabled = data.simulation;
        updateSimulationUI();
      } else if (data.type === 'crowd_update' && Array.isArray(data.hubs)) {
        applyLiveUpdates(data.hubs);
      } else if (data.type === 'alert_created' && data.alert) {
        if (!state.alerts.some((a) => a.id === data.alert.id)) {
          state.alerts = [data.alert, ...state.alerts];
          updateAlertBadge();
          if (state.route === 'alerts') render();
        }
      } else if (data.type === 'alert_deleted' && data.id) {
        state.alerts = state.alerts.filter((a) => a.id !== data.id);
        updateAlertBadge();
        if (state.route === 'alerts') render();
      } else if (data.type === 'alerts_sync') {
        fetchJSON('/api/alerts').then((list) => {
          if (!Array.isArray(list)) return;
          state.alerts = list;
          updateAlertBadge();
          if (state.route === 'alerts') render();
        }).catch(() => {});
      } else if (data.type === 'diversion_update' && Array.isArray(data.diversions)) {
        state.diversions = data.diversions;
        if (state.route === 'home' || state.route === 'map') render();
      } else if (data.type === 'platform_update' && data.platform) {
        const idx = state.platforms.findIndex((p) => p.number === data.platform.number);
        if (idx >= 0) state.platforms[idx] = data.platform;
        if (state.route === 'hub' && state.editingPlatform !== data.platform.number) render();
      } else if (data.type === 'simulation_state' && typeof data.enabled === 'boolean') {
        state.simulationEnabled = data.enabled;
        updateSimulationUI();
      }
    } catch {
      // Ignore malformed payloads
    }
  });

  ws.addEventListener('close', () => {
    setTimeout(connectWS, 3000);
  });

  ws.addEventListener('error', () => {
    ws.close();
  });
}

function initShellEvents() {
  applyTheme(state.theme);

  document.querySelectorAll('[data-set-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyTheme(btn.dataset.setTheme);
    });
  });

  document.querySelectorAll('.sidebar [data-nav]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      navigate(el.dataset.nav);
    });
  });

  topbarCta.addEventListener('click', () => {
    navigate(topbarCta.dataset.nav || 'map');
  });

  if (simToggleBtn) {
    simToggleBtn.addEventListener('click', async () => {
      try {
        const res = await fetchJSON('/api/simulation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: !state.simulationEnabled })
        });
        state.simulationEnabled = Boolean(res.enabled);
        if (res.log) prependShiftLog(res.log);
        updateSimulationUI();
        showToast(
          state.simulationEnabled ? 'Automatic feed resumed.' : 'Feed held for manual entry.',
          'info'
        );
        if (state.route === 'map' || state.route === 'hub') render();
      } catch (err) {
        showToast(`Failed to toggle feed: ${err.message}`, 'error');
      }
    });
  }

  menuBtn.addEventListener('click', () => {
    if (sidebarEl.classList.contains('open')) closeMobileMenu();
    else openMobileMenu();
  });

  scrimEl.addEventListener('click', closeMobileMenu);

  document.addEventListener('keydown', (e) => {
    const tag = e.target?.tagName?.toLowerCase();
    if (e.key === 'Escape') {
      closeMobileMenu();
      if (state.alertFormOpen) {
        state.alertFormOpen = false;
        render();
      } else if (state.editingPlatform !== null) {
        state.editingPlatform = null;
        render();
      }
    } else if (e.key === '/' && tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
      const search = document.getElementById('hub-search') || document.getElementById('alert-search');
      if (search) {
        e.preventDefault();
        search.focus();
      }
    }
  });

  window.addEventListener('hashchange', () => {
    const hash = location.hash.replace(/^#/, '');
    if (PAGE_META[hash] && hash !== state.route) {
      state.route = hash;
      render();
    }
  });
}

async function boot() {
  updateClock();
  setInterval(updateClock, 1000);
  initShellEvents();

  const initialHash = location.hash.replace(/^#/, '');
  if (PAGE_META[initialHash]) state.route = initialHash;

  try {
    await loadInitialData();
  } catch (err) {
    const detail = err?.message || 'Unknown error';
    appEl.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <span class="panel-title">Telemetry Connection Error</span>
        </div>
        <div class="panel-body">
          <p style="margin:0 0 12px;">Unable to load transit telemetry: ${esc(detail)}</p>
          <p style="margin:0 0 16px; color: var(--ink-2); font-size: 13px;">Reload to refresh your session, or verify that the CrowdFlow API server is running.</p>
          <button type="button" class="btn btn-primary" id="retry-boot-btn">Retry</button>
        </div>
      </div>`;
    const retryBtn = document.getElementById('retry-boot-btn');
    if (retryBtn) retryBtn.addEventListener('click', () => location.reload());
    return;
  }

  render();
  connectWS();
}

boot();
