const NAV_ORDER = ['home', 'map', 'predictions', 'routes', 'hub', 'lidar', 'analytics', 'alerts', 'about'];

const PAGE_META = {
  home: { label: 'Overview', cta: 'Open Live Map', ctaTarget: 'map', fullBleed: true },
  map: { label: 'Live Map', cta: 'Forecast View', ctaTarget: 'predictions', fullBleed: false },
  predictions: { label: 'Forecast', cta: 'Compare Routes', ctaTarget: 'routes', fullBleed: false },
  routes: { label: 'Routes', cta: 'Howrah Hub', ctaTarget: 'hub', fullBleed: false },
  hub: { label: 'Howrah Hub', cta: 'LiDAR Scan', ctaTarget: 'lidar', fullBleed: false },
  lidar: { label: 'LiDAR Scan', cta: 'Analytics', ctaTarget: 'analytics', fullBleed: false },
  analytics: { label: 'Analytics', cta: 'View Alerts', ctaTarget: 'alerts', fullBleed: false },
  alerts: { label: 'Alerts', cta: 'Open Live Map', ctaTarget: 'map', fullBleed: false },
  about: { label: 'About', cta: 'Open Live Map', ctaTarget: 'map', fullBleed: true }
};

// Non-overlapping schematic layout inside viewBox="0 0 660 360"
const MAP_LAYOUT = {
  1: { x: 432, y: 196, lx: 22, ly: -14, anchor: 'start', short: 'Sealdah' },
  2: { x: 308, y: 208, lx: -24, ly: -14, anchor: 'end', short: 'Esplanade' },
  3: { x: 208, y: 146, lx: -18, ly: -10, anchor: 'end', short: 'Howrah' },
  4: { x: 326, y: 288, lx: 18, ly: -6, anchor: 'start', short: 'Park St' },
  5: { x: 112, y: 264, lx: 0, ly: -32, anchor: 'middle', short: 'Shalimar' },
  6: { x: 534, y: 80, lx: 0, ly: -32, anchor: 'middle', short: 'Dum Dum' }
};

const CORRIDORS = [
  { from: 5, to: 3, dur: '6.2s' },
  { from: 3, to: 2, dur: '4.4s' },
  { from: 2, to: 1, dur: '3.6s' },
  { from: 2, to: 4, dur: '5.1s' },
  { from: 1, to: 4, dur: '5.8s' },
  { from: 1, to: 6, dur: '4.9s' },
  { from: 3, to: 1, dur: '6.8s' }
];

const state = {
  route: 'home',
  hubs: [],
  hubQuery: '',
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
  wsConnected: false
};

const appEl = document.getElementById('app');
const sidebarEl = document.getElementById('sidebar');
const scrimEl = document.getElementById('scrim');
const menuBtn = document.getElementById('menu-btn');
const navRail = document.getElementById('nav-rail');
const topbarPage = document.getElementById('topbar-page');
const topbarCta = document.getElementById('topbar-cta');
const navAlertCount = document.getElementById('nav-alert-count');
const simToggleBtn = document.getElementById('sim-toggle');
const liveDotEl = document.getElementById('live-dot');
const wsMetaEl = document.getElementById('ws-meta');
const clockEl = document.getElementById('topbar-clock');
const toastStackEl = document.getElementById('toast-stack');

const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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

function densityColor(d) {
  if (d >= 90) return '#dc4a3d';
  if (d >= 75) return '#df7230';
  if (d >= 50) return '#d9a12b';
  return '#2ea06c';
}

function recommendedAction(d) {
  if (d >= 90) return 'Activate entry throttling and divert surface arrivals.';
  if (d >= 75) return 'Open auxiliary exit gates and push diversion signage.';
  if (d >= 50) return 'Maintain normal platform dispatch; monitor inflow delta.';
  return 'Nominal flow. Standard staffing sufficient.';
}

function severityColor(type) {
  if (type === 'critical') return '#dc4a3d';
  if (type === 'high') return '#df7230';
  if (type === 'success') return '#2ea06c';
  return '#5e92c8';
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

async function request(path, options) {
  const res = await fetch(`${API}${path}`, options);
  const ct = res.headers.get('content-type') ?? '';
  if (!res.ok || !ct.includes('application/json')) {
    let msg = `Request failed (${res.status})`;
    if (!ct.includes('application/json')) {
      msg = `Server returned non-JSON response (${res.status}). Expected JSON API, got HTML.`;
    }
    try {
      const body = await res.json();
      if (body && body.error) msg = body.error;
    } catch {
      // keep default message
    }
    throw new Error(msg);
  }
}

function showToast(message, kind = 'info') {
  if (!toastStackEl) return;
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  toastStackEl.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 220ms ease';
    setTimeout(() => el.remove(), 240);
  }, 3400);
}

function animateNumber(el, target, opts = {}) {
  if (!el) return;
  const suffix = opts.suffix ?? '';
  const duration = prefersReducedMotion ? 0 : (opts.duration ?? 680);
  const current = parseFloat(el.dataset.val ?? el.textContent.replace(/[^\d.-]/g, '')) || 0;
  el.dataset.val = String(target);
  if (duration === 0 || current === target) {
    el.textContent = `${opts.format ? opts.format(target) : Math.round(target)}${suffix}`;
    return;
  }
  const start = performance.now();
  function frame(now) {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    const val = current + (target - current) * eased;
    el.textContent = `${opts.format ? opts.format(val) : Math.round(val)}${suffix}`;
    if (t < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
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

async function fetchJSON(url, opts) {
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function loadInitialData() {
  const [hubs, platforms, howrahSensors, predictions, routes, lidar, analytics, alerts, diversions, shiftLog, sim] =
    await Promise.all([
      fetchJSON('/api/hubs'),
      fetchJSON('/api/hubs/3/platforms'),
      fetchJSON('/api/hubs/3/sensors'),
      fetchJSON(`/api/predictions?hub=${encodeURIComponent(state.forecastHub)}`),
      fetchJSON(`/api/routes?origin=${encodeURIComponent(state.routeOrigin)}&destination=${encodeURIComponent(state.routeDest)}`),
      fetchJSON('/api/lidar'),
      fetchJSON('/api/analytics'),
      fetchJSON('/api/alerts'),
      fetchJSON('/api/diversions'),
      fetchJSON('/api/shift-log'),
      fetchJSON('/api/simulation')
    ]);
  state.hubs = hubs;
  state.platforms = platforms;
  state.howrahSensors = howrahSensors;
  state.predictions = predictions;
  state.routes = routes;
  state.lidar = lidar;
  state.analytics = analytics;
  state.alerts = alerts;
  state.diversions = diversions;
  state.shiftLog = shiftLog;
  state.simulationEnabled = Boolean(sim.enabled);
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
      ? '6 hubs · 108 sensor nodes'
      : 'Manual hold · auto-drift paused';
  }
}

function updateAlertBadge() {
  const unread = state.alerts.filter((a) => !a.read).length;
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
  if (!state.hubs.length) return { avg: 0, peak: 0, criticalCount: 0, inflow: 0 };
  const densities = state.hubs.map((h) => h.density);
  const avg = Math.round(densities.reduce((s, v) => s + v, 0) / densities.length);
  const peak = Math.max(...densities);
  const criticalCount = densities.filter((d) => d >= 90).length;
  const inflow = state.hubs.reduce((s, h) => s + (h.inflow || 0), 0);
  return { avg, peak, criticalCount, inflow };
}

function downloadCsvSnapshot() {
  const link = document.createElement('a');
  link.href = '/api/export/csv';
  link.download = `crowdflow-snapshot-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  showToast('Exported live telemetry CSV snapshot.', 'success');
}

function renderCorridorSVG(opts = {}) {
  const interactive = Boolean(opts.interactive);
  const selectedId = state.selectedHubId;
  const activeDivIds = new Set(state.diversions.filter((d) => d.active).map((d) => d.hub_id));

  const corridorLines = CORRIDORS.map((c, idx) => {
    const a = MAP_LAYOUT[c.from];
    const b = MAP_LAYOUT[c.to];
    if (!a || !b) return '';
    const dPath = `M ${a.x} ${a.y} L ${b.x} ${b.y}`;
    return `
      <path id="corridor-path-${idx}" d="${dPath}" fill="none" stroke="#2c333c" stroke-width="1.6" stroke-dasharray="3 4" />
      <circle r="2.6" fill="#e2a83d" opacity="0.9">
        <animateMotion dur="${c.dur}" repeatCount="indefinite" path="${dPath}" />
      </circle>
    `;
  }).join('');

  const pins = state.hubs
    .map((h) => {
      const p = MAP_LAYOUT[h.id];
      if (!p) return '';
      const color = densityColor(h.density);
      const isSelected = interactive && h.id === selectedId;
      const showPulse = h.density >= 75;
      const hasDiversion = activeDivIds.has(h.id);
      const dotR = isSelected ? 8 : 6.5;
      const valX = p.x + p.lx;
      const valY = p.y + p.ly + 14;
      const lblX = p.x + p.lx;
      const lblY = p.y + p.ly;

      return `
        <g class="${interactive ? 'pin-group' : ''}" ${interactive ? `data-hub="${h.id}" role="button" tabindex="0" aria-label="${esc(h.name)}, ${h.density} percent density${hasDiversion ? ', diversion active' : ''}"` : ''}>
          ${hasDiversion ? `<circle cx="${p.x}" cy="${p.y}" r="19" fill="none" stroke="#e2a83d" stroke-width="1.2" stroke-dasharray="4 3" />` : ''}
          ${showPulse ? `<circle id="pin-pulse-${h.id}" class="pulse-ring" cx="${p.x}" cy="${p.y}" r="11" fill="none" stroke="${color}" stroke-width="1.4" opacity="0.7" />` : `<circle id="pin-pulse-${h.id}" cx="${p.x}" cy="${p.y}" r="11" fill="none" stroke="${color}" stroke-width="1.4" opacity="0" />`}
          <circle id="pin-halo-${h.id}" cx="${p.x}" cy="${p.y}" r="${isSelected ? 15 : 12}" fill="${color}" fill-opacity="${isSelected ? 0.24 : 0.13}" stroke="${isSelected ? '#eeece6' : 'none'}" stroke-width="1.2" />
          <circle id="pin-dot-${h.id}" class="pin-core" cx="${p.x}" cy="${p.y}" r="${dotR}" fill="${color}" stroke="#0f1113" stroke-width="2" />
          <text x="${lblX}" y="${lblY}" text-anchor="${p.anchor}" fill="#eeece6" font-family="DM Sans, sans-serif" font-size="11.5" font-weight="600">${esc(p.short)}</text>
          <text id="pin-val-${h.id}" x="${valX}" y="${valY}" text-anchor="${p.anchor}" fill="${color}" font-family="IBM Plex Mono, monospace" font-size="11" font-weight="500">${h.density}%</text>
        </g>
      `;
    })
    .join('');

  return `
    <svg class="map-svg" viewBox="0 0 660 360" role="img" aria-label="Kolkata transit corridor density map">
      <defs>
        <pattern id="gridPat" width="44" height="44" patternUnits="userSpaceOnUse">
          <path d="M 44 0 L 0 0 0 44" fill="none" stroke="#181c22" stroke-width="1" />
        </pattern>
      </defs>
      <rect width="660" height="360" fill="#101317" />
      <rect width="660" height="360" fill="url(#gridPat)" />
      <path d="M 278 -10 C 266 56, 250 112, 238 158 C 224 210, 198 248, 152 292 C 118 324, 92 346, 70 370" fill="none" stroke="#192430" stroke-width="34" stroke-linecap="round" />
      <path d="M 278 -10 C 266 56, 250 112, 238 158 C 224 210, 198 248, 152 292 C 118 324, 92 346, 70 370" fill="none" stroke="#223344" stroke-width="1" stroke-dasharray="6 8" opacity="0.7" />
      <text x="172" y="294" fill="#4f6478" font-family="IBM Plex Mono, monospace" font-size="9.5" letter-spacing="0.14em" transform="rotate(-44 172 294)">HOOGHLY</text>
      ${corridorLines}
      <g transform="translate(468, 326)">
        <circle cx="0" cy="0" r="3.5" fill="#2ea06c"/><text x="8" y="3.5" fill="#9ea3a8" font-family="IBM Plex Mono, monospace" font-size="9.5">LOW</text>
        <circle cx="44" cy="0" r="3.5" fill="#d9a12b"/><text x="52" y="3.5" fill="#9ea3a8" font-family="IBM Plex Mono, monospace" font-size="9.5">MOD</text>
        <circle cx="88" cy="0" r="3.5" fill="#df7230"/><text x="96" y="3.5" fill="#9ea3a8" font-family="IBM Plex Mono, monospace" font-size="9.5">HIGH</text>
        <circle cx="136" cy="0" r="3.5" fill="#dc4a3d"/><text x="144" y="3.5" fill="#9ea3a8" font-family="IBM Plex Mono, monospace" font-size="9.5">CRIT</text>
      </g>
      ${pins}
    </svg>
  `;
}

function renderActiveDiversionBanner() {
  const active = state.diversions.filter((d) => d.active);
  if (!active.length) return '';
  return active
    .map(
      (d) => `
        <div class="diversion-strip stagger" style="--i:0">
          <div class="diversion-text">
            <span class="diversion-tag">Diversion active</span>
            <strong>${esc(d.hub_name)}</strong> — ${esc(d.note)}
          </div>
          <button type="button" class="btn btn-danger-ghost btn-sm" data-clear-diversion="${d.id}">Clear diversion</button>
        </div>
      `
    )
    .join('');
}

function renderHome() {
  const stats = computeStats();
  const sealdah = getHub(1) || { density: 92, name: 'Sealdah Station' };
  const sColor = densityColor(sealdah.density);
  const footfall = state.analytics?.today?.footfall ?? 2400000;
  const sensorsOnline = state.analytics?.today?.sensors_online ?? 98;
  const sevRank = { critical: 0, high: 1, info: 2, success: 3 };
  const sortedAlerts = [...state.alerts].sort((a, b) => {
    if (a.read !== b.read) return Number(a.read) - Number(b.read);
    const rDiff = (sevRank[a.type] ?? 4) - (sevRank[b.type] ?? 4);
    if (rDiff !== 0) return rDiff;
    return b.id - a.id;
  });
  const shownAlerts = sortedAlerts.slice(0, 3);
  const q = state.hubQuery.trim().toLowerCase();
  const filteredHubs = q
    ? state.hubs.filter((h) => h.name.toLowerCase().includes(q) || densityLabel(h.density).includes(q))
    : state.hubs;

  return `
    <div class="view">
      <section class="hero">
        <img class="hero-photo" src="/assets/station.jpg" alt="Howrah Station concourse at dusk in Kolkata" />
        <div class="hero-scrim"></div>
        <div class="hero-inner">
          <div class="hero-copy">
            <div class="eyebrow">Kolkata metropolitan network</div>
            <h1 class="hero-title">Transit flow across Kolkata, live.</h1>
            <p class="hero-lead">Continuous density telemetry from six rail and metro interchanges with live dispatch overrides, corridor diversions, and shift handover logging.</p>
            <div class="hero-actions">
              <button type="button" class="btn btn-ivory" data-nav="map">Open Live Map</button>
              <button type="button" class="btn btn-ghost" data-export-csv>Export CSV</button>
              <button type="button" class="btn btn-ghost" data-print-report>Print Report</button>
            </div>
          </div>
          <div class="hero-stat">
            <div class="hero-stat-label">Sealdah live load</div>
            <div class="hero-stat-value" id="hero-density-1" data-val="${sealdah.density}">${sealdah.density}%</div>
            <div class="hero-stat-sub" id="hero-label-1" style="color:${sColor}">${densityLabel(sealdah.density)}</div>
          </div>
        </div>
      </section>

      <div class="inner-wrap">
        ${renderActiveDiversionBanner()}

        <section class="kpi-strip stagger" style="--i:1" aria-label="Network summary metrics">
          <div class="kpi-cell">
            <span class="kpi-k">Daily footfall</span>
            <span class="kpi-v" id="kpi-footfall">${formatCompact(footfall)}</span>
            <span class="kpi-sub">Cumulative across 6 hubs</span>
          </div>
          <div class="kpi-cell">
            <span class="kpi-k">Network average</span>
            <span class="kpi-v" id="kpi-avg" data-val="${stats.avg}">${stats.avg}%</span>
            <span class="kpi-sub">${stats.inflow ? `${formatNumber(stats.inflow)} / hr inflow` : 'Balanced flow'}</span>
          </div>
          <div class="kpi-cell">
            <span class="kpi-k">Peak load</span>
            <span class="kpi-v" id="kpi-peak" data-val="${stats.peak}" style="color:${densityColor(stats.peak)}">${stats.peak}%</span>
            <span class="kpi-sub">${stats.criticalCount ? `${stats.criticalCount} hub above 90%` : 'Within safe ceiling'}</span>
          </div>
          <div class="kpi-cell">
            <span class="kpi-k">Sensors online</span>
            <span class="kpi-v">${sensorsOnline}%</span>
            <span class="kpi-sub">${state.diversions.filter((d) => d.active).length} active diversion${state.diversions.filter((d) => d.active).length === 1 ? '' : 's'}</span>
          </div>
        </section>

        <div class="grid-home">
          <div style="display:flex;flex-direction:column;gap:20px;">
            <section class="panel stagger" style="--i:2">
              <div class="panel-head" style="flex-wrap:wrap;">
                <h2 class="panel-title">Hub load ledger</h2>
                <div class="action-row no-print">
                  <input type="search" id="hub-search" class="input-ctrl compact" placeholder="Filter hub or band… (/)" value="${esc(state.hubQuery)}" aria-label="Filter hubs" />
                  <button type="button" class="link-btn" data-nav="map">Map →</button>
                </div>
              </div>
              <div>
                ${
                  filteredHubs.length
                    ? filteredHubs
                        .map((h) => {
                          const color = densityColor(h.density);
                          const lbl = densityLabel(h.density);
                          const hasDiv = Boolean(getActiveDiversionForHub(h.id));
                          return `
                            <button type="button" class="ledger-row" data-open-hub="${h.id}">
                              <span>
                                <span class="hub-name">${esc(h.name)}${hasDiv ? ` <span class="mono" style="font-size:10px;color:var(--accent);margin-left:6px;letter-spacing:0.06em;">DIVERT</span>` : ''}</span>
                                <span class="hub-flow">IN ${formatNumber(h.inflow)} · OUT ${formatNumber(h.outflow)} · ${h.dwell}m dwell</span>
                              </span>
                              <span class="meter-track">
                                <span id="meter-${h.id}" class="meter-fill" style="--p:${(h.density / 100).toFixed(3)};background:${color}"></span>
                              </span>
                              <span id="density-${h.id}" class="density-num">${h.density}%</span>
                              <span id="label-${h.id}" class="density-lbl" style="color:${color}">${lbl}</span>
                            </button>
                          `;
                        })
                        .join('')
                    : `<div class="panel-body" style="color:var(--ink-2);">No hubs match “${esc(state.hubQuery)}”.</div>`
                }
              </div>
            </section>

            <section class="panel stagger" style="--i:3">
              <div class="panel-head">
                <h2 class="panel-title">Shift handover log</h2>
                <button type="button" class="link-btn" data-nav="analytics">Full log →</button>
              </div>
              <div>
                ${state.shiftLog
                  .slice(0, 5)
                  .map(
                    (l) => `
                      <div class="log-row">
                        <span class="log-action">${esc(l.action)}</span>
                        <div>
                          <div class="log-target">${esc(l.target)}</div>
                          <div class="log-detail">${esc(l.detail)}</div>
                        </div>
                        <span class="log-time">${esc(formatLogTime(l.created_at))} IST</span>
                      </div>
                    `
                  )
                  .join('')}
              </div>
            </section>
          </div>

          <div style="display:flex;flex-direction:column;gap:20px;">
            <section class="panel stagger" style="--i:3">
              <div class="panel-head">
                <h2 class="panel-title">Corridor snapshot</h2>
                <span class="panel-meta">HOOGHLY AXIS</span>
              </div>
              <div class="map-stage" style="border-radius:0 0 4px 4px;">
                ${renderCorridorSVG({ interactive: false })}
              </div>
            </section>

            <section class="panel stagger" style="--i:4">
              <div class="panel-head">
                <h2 class="panel-title">Active advisories</h2>
                <button type="button" class="link-btn" data-nav="alerts">Manage alerts →</button>
              </div>
              <div>
                ${shownAlerts
                  .map(
                    (a) => `
                      <div class="alert-row ${a.read ? 'is-read' : ''}" style="grid-template-columns:68px minmax(0,1fr) auto;">
                        <span class="alert-sev" style="color:${severityColor(a.type)}">${esc(a.type)}</span>
                        <div>
                          <div class="alert-msg">${esc(a.message)}</div>
                          <div class="alert-detail">${esc(a.location)}</div>
                        </div>
                        <span class="alert-ago">${esc(a.ago)}</span>
                      </div>
                    `
                  )
                  .join('')}
              </div>
            </section>
          </div>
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
    { label: 'Now', offset: 0, level: nowVal },
    { label: '+15m', offset: 15, level: 93 },
    { label: '+30m', offset: 30, level: 88 },
    { label: '+60m', offset: 60, level: 70 }
  ];
  const activePoint = points[state.forecastIndex] || points[0];

  return `
    <div class="view">
      <div class="page-head stagger" style="--i:0">
        <div>
          <div class="eyebrow">Real-time topology & dispatch</div>
          <h1 class="page-title">Corridor flow map</h1>
          <p class="page-sub">Select a hub to calibrate occupancy manually, activate crowd diversion orders, or jump to routing.</p>
        </div>
        <div class="panel-meta">Sealdah +60m window · <span id="forecast-val" style="color:${densityColor(activePoint.level)};font-weight:500">${activePoint.level}%</span></div>
      </div>

      ${renderActiveDiversionBanner()}

      <div class="grid-map">
        <section class="panel stagger" style="--i:1;overflow:hidden;">
          <div class="panel-head">
            <h2 class="panel-title">Kolkata transit corridors</h2>
            <span class="panel-meta">${state.simulationEnabled ? 'LIVE STREAM · 3S INTERVAL' : 'MANUAL HOLD ACTIVE'}</span>
          </div>
          <div class="map-stage" style="border-radius:0;">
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

        <aside style="display:flex;flex-direction:column;gap:20px;">
          <section class="panel stagger" style="--i:2">
            <div class="panel-head">
              <h2 class="panel-title" id="inspector-name">${selected ? esc(selected.name) : 'Hub'}</h2>
              <span class="panel-meta" id="inspector-coords">${selected ? `${selected.lat.toFixed(3)}°N, ${selected.lng.toFixed(3)}°E` : ''}</span>
            </div>
            ${
              selected
                ? `
              <div class="panel-body">
                <div style="display:flex;align-items:baseline;justify-content:space-between;margin-bottom:10px;">
                  <span style="font-family:var(--font-display);font-size:44px;font-weight:600;letter-spacing:-0.04em;line-height:1;" id="inspector-density">${selected.density}%</span>
                  <span class="density-lbl" id="inspector-label" style="color:${densityColor(selected.density)}">${densityLabel(selected.density)}</span>
                </div>
                <div class="meter-track" style="margin-bottom:14px;">
                  <div id="inspector-meter" class="meter-fill" style="--p:${(selected.density / 100).toFixed(3)};background:${densityColor(selected.density)}"></div>
                </div>
                <p style="margin:0 0 14px;font-size:12.5px;color:var(--ink-2);line-height:1.45;">${esc(recommendedAction(selected.density))}</p>

                <div class="kv-list" style="margin-bottom:16px;">
                  <div class="kv-row"><span class="kv-k">Hourly inflow</span><span class="kv-v">${formatNumber(selected.inflow)} / hr</span></div>
                  <div class="kv-row"><span class="kv-k">Hourly outflow</span><span class="kv-v">${formatNumber(selected.outflow)} / hr</span></div>
                  <div class="kv-row"><span class="kv-k">Average dwell</span><span class="kv-v">${selected.dwell} min</span></div>
                  <div class="kv-row"><span class="kv-k">Diversion status</span><span class="kv-v" style="color:${activeDiv ? 'var(--accent)' : 'var(--ink-3)'}">${activeDiv ? 'ACTIVE' : 'Clear'}</span></div>
                </div>

                <form id="override-form" style="padding-top:14px;border-top:1px solid var(--line-soft);display:flex;flex-direction:column;gap:10px;">
                  <div style="display:flex;align-items:center;justify-content:space-between;">
                    <label for="override-range" class="field-label" style="margin:0;">Manual density override</label>
                    <span class="mono" id="override-val" style="font-size:12px;color:var(--accent);">${selected.density}%</span>
                  </div>
                  <input id="override-range" type="range" min="0" max="100" value="${selected.density}" class="range-ctrl" />
                  <input id="override-reason" type="text" class="input-ctrl" placeholder="Reason (e.g. Gate 2 surge check)" maxlength="120" />
                  <div class="action-row">
                    <button type="submit" class="btn btn-ivory btn-sm">Apply override</button>
                    ${
                      activeDiv
                        ? `<button type="button" class="btn btn-danger-ghost btn-sm" data-clear-diversion="${activeDiv.id}">Clear diversion</button>`
                        : `<button type="button" class="btn btn-amber-ghost btn-sm" id="activate-diversion-btn">Activate diversion</button>`
                    }
                  </div>
                </form>

                <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line-soft);display:flex;gap:8px;flex-wrap:wrap;">
                  ${selected.id === 3 ? `<button type="button" class="btn btn-ghost btn-sm" data-nav="hub">Edit platforms</button>` : `<button type="button" class="btn btn-ghost btn-sm" data-nav="routes">Find bypass route</button>`}
                  <button type="button" class="btn btn-ghost btn-sm" data-forecast-hub="${esc(selected.name)}">Forecast curve</button>
                </div>
              </div>
            `
                : ''
            }
          </section>

          <section class="panel stagger" style="--i:3">
            <div class="panel-head">
              <h2 class="panel-title">All stations</h2>
              <span class="panel-meta">${state.hubs.length} HUBS</span>
            </div>
            <div>
              ${state.hubs
                .map(
                  (h) => `
                    <button type="button" class="ledger-row" data-select-hub="${h.id}" style="grid-template-columns:minmax(0,1fr) 56px 52px;padding:10px 18px;${h.id === state.selectedHubId ? 'background:rgba(226,168,61,0.06);' : ''}">
                      <span class="hub-name" style="font-size:13px;">${esc(h.name)}</span>
                      <span class="meter-track"><span id="meter-${h.id}" class="meter-fill" style="--p:${(h.density / 100).toFixed(3)};background:${densityColor(h.density)}"></span></span>
                      <span id="density-${h.id}" class="density-num">${h.density}%</span>
                    </button>
                  `
                )
                .join('')}
            </div>
          </section>
        </aside>
      </div>
    </div>
  `;
}

function buildLineChartSVG(points, opts = {}) {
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

  const coords = points.map((p, i) => {
    const x = padL + (points.length > 1 ? (i / (points.length - 1)) * plotW : plotW / 2);
    const y = padT + (1 - (p.value - minV) / (maxV - minV)) * plotH;
    return { ...p, x, y };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

  const gridLines = [25, 50, 75, 100]
    .filter((v) => v >= minV && v <= maxV)
    .map((v) => {
      const y = padT + (1 - (v - minV) / (maxV - minV)) * plotH;
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#20252c" stroke-width="1" />
        <text x="${padL - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#697077" font-family="IBM Plex Mono, monospace" font-size="10">${v}%</text>
      `;
    })
    .join('');

  const xLabels = coords
    .map(
      (c) => `<text x="${c.x.toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="#697077" font-family="IBM Plex Mono, monospace" font-size="10">${esc(c.label)}</text>`
    )
    .join('');

  const dots = coords
    .map(
      (c) => `
        <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4.5" fill="${densityColor(c.value)}" stroke="#0f1113" stroke-width="2" />
        ${opts.showValues ? `<text x="${c.x.toFixed(1)}" y="${(c.y - 11).toFixed(1)}" text-anchor="middle" fill="#eeece6" font-family="IBM Plex Mono, monospace" font-size="10.5">${c.value}%</text>` : ''}
      `
    )
    .join('');

  const gradId = `areaGrad_${opts.id || 'main'}`;
  const accent = opts.stroke || '#e2a83d';

  return `
    <svg viewBox="0 0 ${W} ${H}" style="display:block;width:100%;height:auto;" role="img" aria-label="${esc(opts.ariaLabel || 'Crowd trend chart')}">
      <defs>
        <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${accent}" stop-opacity="0.28" />
          <stop offset="100%" stop-color="${accent}" stop-opacity="0" />
        </linearGradient>
      </defs>
      ${gridLines}
      <path class="fade-area" d="${areaPath}" fill="url(#${gradId})" />
      <path class="draw-line" style="--len:1100" d="${linePath}" fill="none" stroke="${accent}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" />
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
      <div class="page-head stagger" style="--i:0">
        <div>
          <div class="eyebrow">Short-horizon model</div>
          <h1 class="page-title">${esc(state.forecastHub)} surge forecast</h1>
          <p class="page-sub">Switch between any transit hub to inspect projected saturation and recommended staffing actions for the next hour.</p>
        </div>
        <select id="forecast-hub-select" class="select-ctrl" aria-label="Forecast station">
          ${state.hubs
            .map(
              (h) => `<option value="${esc(h.name)}" ${h.name === state.forecastHub ? 'selected' : ''}>${esc(h.name)} (${h.density}%)</option>`
            )
            .join('')}
        </select>
      </div>

      <div class="kpi-strip stagger" style="--i:1;grid-template-columns:repeat(3,minmax(0,1fr));">
        <div class="kpi-cell">
          <span class="kpi-k">Current reading</span>
          <span class="kpi-v">${pts[0].level}%</span>
          <span class="kpi-sub" style="color:${densityColor(pts[0].level)}">${densityLabel(pts[0].level)}</span>
        </div>
        <div class="kpi-cell">
          <span class="kpi-k">Peak window</span>
          <span class="kpi-v">${peak}%</span>
          <span class="kpi-sub">Highest projected load in 60 min</span>
        </div>
        <div class="kpi-cell">
          <span class="kpi-k">60-min outlook</span>
          <span class="kpi-v">${delta >= 0 ? `+${delta}` : delta} pts</span>
          <span class="kpi-sub">Projected ${finalVal}% by +60m</span>
        </div>
      </div>

      <div class="grid-home">
        <section class="panel stagger" style="--i:2">
          <div class="panel-head">
            <h2 class="panel-title">Projected saturation curve</h2>
            <span class="panel-meta">0 — 60 MIN</span>
          </div>
          <div class="panel-body">
            ${buildLineChartSVG(chartPoints, { id: 'forecast', showValues: true, ariaLabel: `${state.forecastHub} 60-minute surge forecast curve` })}
          </div>
        </section>

        <section class="panel stagger" style="--i:3">
          <div class="panel-head">
            <h2 class="panel-title">Dispatch playbook</h2>
            <span class="panel-meta">BY HORIZON</span>
          </div>
          <table class="data-table">
            <thead>
              <tr>
                <th>Window</th>
                <th>Load</th>
                <th>Recommended action</th>
              </tr>
            </thead>
            <tbody>
              ${pts
                .map(
                  (p) => `
                    <tr>
                      <td class="strong mono">${esc(p.label)}</td>
                      <td class="strong mono" style="color:${densityColor(p.level)}">${p.level}%</td>
                      <td style="color:var(--ink-2);font-size:12.5px;">${esc(p.action)}</td>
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
  const routes = state.routes.length
    ? state.routes
    : [];
  const selected = routes[state.selectedRouteIdx] || routes[0];
  const originShort = state.routeOrigin.replace(' Station', '').replace(' Junction', '');
  const destShort = state.routeDest.replace(' Station', '').replace(' Junction', '');

  const lanePaths = [
    'M 52 108 C 190 42, 390 42, 568 108',
    'M 52 108 C 210 108, 390 108, 568 108',
    'M 52 108 C 190 174, 390 174, 568 108'
  ];

  return `
    <div class="view">
      <div class="page-head stagger" style="--i:0">
        <div>
          <div class="eyebrow">Live congestion routing</div>
          <h1 class="page-title">${esc(originShort)} → ${esc(destShort)}</h1>
          <p class="page-sub">Choose any pair of hubs to calculate live congestion-weighted routes and broadcast diversion signage to the network queue.</p>
        </div>
        <div class="action-row">
          <select id="route-origin" class="select-ctrl" aria-label="Origin hub">
            ${state.hubs.map((h) => `<option value="${esc(h.name)}" ${h.name === state.routeOrigin ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}
          </select>
          <button type="button" id="swap-route-btn" class="btn btn-ghost btn-sm" title="Swap origin and destination">⇄</button>
          <select id="route-dest" class="select-ctrl" aria-label="Destination hub">
            ${state.hubs.map((h) => `<option value="${esc(h.name)}" ${h.name === state.routeDest ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}
          </select>
        </div>
      </div>

      ${
        routes.length
          ? `
        <section class="panel stagger" style="--i:1;margin-bottom:20px;">
          <div class="panel-head" style="flex-wrap:wrap;">
            <h2 class="panel-title">Live flow speed comparison</h2>
            <div class="action-row">
              <span class="panel-meta">SELECTED: ${esc(selected.name).toUpperCase()}</span>
              <button type="button" id="broadcast-route-btn" class="btn btn-ivory btn-sm">Broadcast diversion</button>
            </div>
          </div>
          <div style="background:#101317;padding:8px 18px;">
            <svg viewBox="0 0 620 206" style="display:block;width:100%;height:auto;" role="img" aria-label="Animated route corridor flow diagram">
              ${routes
                .map((r, i) => {
                  const col = densityColor(r.density);
                  const active = i === state.selectedRouteIdx;
                  const dur = `${(2.4 + (r.density / 100) * 5.2).toFixed(1)}s`;
                  const path = lanePaths[i] || lanePaths[1];
                  return `
                    <path d="${path}" fill="none" stroke="${active ? col : '#262d35'}" stroke-width="${active ? 2.6 : 1.5}" opacity="${active ? 0.95 : 0.65}" />
                    <circle r="${active ? 4 : 2.8}" fill="${col}">
                      <animateMotion dur="${dur}" repeatCount="indefinite" path="${path}" />
                    </circle>
                    <circle r="${active ? 4 : 2.8}" fill="${col}" opacity="0.65">
                      <animateMotion dur="${dur}" begin="-${(parseFloat(dur) / 2).toFixed(1)}s" repeatCount="indefinite" path="${path}" />
                    </circle>
                  `;
                })
                .join('')}
              <circle cx="52" cy="108" r="7" fill="#e2a83d" stroke="#0f1113" stroke-width="2" />
              <text x="52" y="132" text-anchor="middle" fill="#eeece6" font-family="DM Sans, sans-serif" font-size="11" font-weight="600">${esc(originShort)}</text>
              <circle cx="568" cy="108" r="7" fill="#2ea06c" stroke="#0f1113" stroke-width="2" />
              <text x="568" y="132" text-anchor="middle" fill="#eeece6" font-family="DM Sans, sans-serif" font-size="11" font-weight="600">${esc(destShort)}</text>
            </svg>
          </div>
        </section>

        <div class="grid-three">
          ${routes
            .map((r, i) => {
              const col = densityColor(r.density);
              return `
                <button type="button" class="route-card stagger ${i === state.selectedRouteIdx ? 'selected' : ''}" style="--i:${i + 2}" data-route-idx="${i}">
                  <div class="route-head">
                    <span class="route-name">${esc(r.name)}</span>
                    ${r.recommended ? `<span class="route-rec">Optimal</span>` : `<span class="mono" style="font-size:10.5px;color:var(--ink-3);text-transform:uppercase;">${densityLabel(r.density)}</span>`}
                  </div>
                  <div class="route-metrics">
                    <span class="route-time">${esc(r.duration)}</span>
                    <span class="route-dist">${esc(r.distance)}</span>
                  </div>
                  <div style="font-size:12px;color:var(--ink-2);">${esc(r.via || 'Active corridor')}</div>
                  <div class="meter-track">
                    <div class="meter-fill" style="--p:${(r.density / 100).toFixed(3)};background:${col}"></div>
                  </div>
                  <div style="display:flex;justify-content:space-between;font-family:var(--font-mono);font-size:11px;color:var(--ink-2);">
                    <span>Congestion load</span>
                    <span style="color:${col}">${r.density}%</span>
                  </div>
                </button>
              `;
            })
            .join('')}
        </div>
      `
          : `<div class="panel"><div class="panel-body" style="color:var(--ink-2);">Select two different transit hubs to compare active routes.</div></div>`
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
      <div class="page-head stagger" style="--i:0">
        <div>
          <div class="eyebrow">West bank terminal</div>
          <h1 class="page-title">Howrah Junction</h1>
          <p class="page-sub">Click any platform row to update occupancy after a delayed arrival or raise a platform congestion advisory.</p>
        </div>
        <span class="panel-meta">LIVE OCCUPANCY · <span id="hub-occupancy" style="color:${densityColor(howrah.density)}">${howrah.density}%</span></span>
      </div>

      <div class="kpi-strip stagger" style="--i:1">
        <div class="kpi-cell">
          <span class="kpi-k">Hub occupancy</span>
          <span class="kpi-v" id="hub-kpi-occ">${howrah.density}%</span>
          <span class="kpi-sub" style="color:${densityColor(howrah.density)}">${densityLabel(howrah.density)}</span>
        </div>
        <div class="kpi-cell">
          <span class="kpi-k">Inflow / hr</span>
          <span class="kpi-v">${formatNumber(howrah.inflow)}</span>
          <span class="kpi-sub">Concourse turnstiles</span>
        </div>
        <div class="kpi-cell">
          <span class="kpi-k">Outflow / hr</span>
          <span class="kpi-v">${formatNumber(howrah.outflow)}</span>
          <span class="kpi-sub">Avg platform ${avgPlatform}%</span>
        </div>
        <div class="kpi-cell">
          <span class="kpi-k">Average dwell</span>
          <span class="kpi-v">${howrah.dwell} min</span>
          <span class="kpi-sub">Latency ${s.latency} ms</span>
        </div>
      </div>

      <div class="grid-home">
        <section class="panel stagger" style="--i:2">
          <div class="panel-head">
            <h2 class="panel-title">Platform load distribution</h2>
            <span class="panel-meta">CLICK ROW TO ADJUST</span>
          </div>
          <div>
            ${state.platforms
              .map((p) => {
                const col = densityColor(p.load);
                const isEditing = state.editingPlatform === p.number;
                return `
                  <button type="button" class="platform-row ${isEditing ? 'active' : ''}" data-edit-platform="${p.number}">
                    <span class="platform-num">Platform ${String(p.number).padStart(2, '0')}</span>
                    <span class="meter-track"><span class="meter-fill" style="--p:${(p.load / 100).toFixed(3)};background:${col}"></span></span>
                    <span class="density-num">${p.load}%</span>
                    <span class="density-lbl" style="color:${col}">${densityLabel(p.load)}</span>
                  </button>
                  ${
                    isEditing
                      ? `
                    <form class="platform-editor" data-save-platform="${p.number}">
                      <div style="display:flex;align-items:center;justify-content:space-between;">
                        <span class="field-label" style="margin:0;">Adjust Platform ${String(p.number).padStart(2, '0')} occupancy</span>
                        <span class="mono" id="plat-range-val" style="font-size:12px;color:var(--accent);">${p.load}%</span>
                      </div>
                      <input type="range" min="0" max="100" value="${p.load}" class="range-ctrl" id="plat-range-input" />
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
                        <label class="check-inline">
                          <input type="checkbox" id="plat-notify" checked />
                          <span>Raise alert automatically if ≥75%</span>
                        </label>
                        <div class="action-row">
                          <button type="button" class="btn btn-ghost btn-sm" id="plat-cancel">Cancel</button>
                          <button type="submit" class="btn btn-ivory btn-sm">Save load</button>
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

        <section class="panel stagger" style="--i:3">
          <div class="panel-head">
            <h2 class="panel-title">Sensor array</h2>
            <span class="panel-meta" style="color:#2ea06c">${esc(s.status).toUpperCase()}</span>
          </div>
          <div class="panel-body">
            <div class="kv-list">
              <div class="kv-row"><span class="kv-k">Coverage</span><span class="kv-v">${s.coverage}%</span></div>
              <div class="kv-row"><span class="kv-k">Active nodes</span><span class="kv-v">${s.active_nodes} / ${s.total_nodes}</span></div>
              <div class="kv-row"><span class="kv-k">Telemetry latency</span><span class="kv-v">${s.latency} ms</span></div>
              <div class="kv-row"><span class="kv-k">Refresh cadence</span><span class="kv-v">${state.simulationEnabled ? '3.0 sec' : 'Paused'}</span></div>
              <div class="kv-row"><span class="kv-k">Peak platform</span><span class="kv-v" style="color:${densityColor(peakPlatform.load)}">Platform ${String(peakPlatform.number).padStart(2, '0')} · ${peakPlatform.load}%</span></div>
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

  return `
    <div class="view">
      <div class="page-head stagger" style="--i:0">
        <div>
          <div class="eyebrow">Optical depth sweep</div>
          <h1 class="page-title">LiDAR station scan</h1>
          <p class="page-sub">Calibrated radial point-cloud sweep tracking concourse accumulation and gate throughput at Sealdah.</p>
        </div>
        <span class="panel-meta">SEALDAH · <span id="lidar-live-text" style="color:${densityColor(liveDensity)}">${liveDensity}% LIVE</span></span>
      </div>

      <div class="grid-home">
        <section class="panel stagger" style="--i:1">
          <div class="panel-head">
            <h2 class="panel-title">Radial sweep monitor</h2>
            <span class="panel-meta">${l.active_nodes}/${l.total_nodes} NODES · ${l.latency}MS</span>
          </div>
          <div style="background:#0d1013;padding:20px;display:flex;justify-content:center;">
            <svg viewBox="0 0 420 420" style="width:100%;max-width:420px;height:auto;display:block;" role="img" aria-label="Calibrated sweeping LiDAR radar for Sealdah">
              <defs>
                <radialGradient id="radarCone" cx="0%" cy="50%" r="100%">
                  <stop offset="0%" stop-color="#e2a83d" stop-opacity="0.34" />
                  <stop offset="100%" stop-color="#e2a83d" stop-opacity="0.02" />
                </radialGradient>
              </defs>
              <circle cx="210" cy="210" r="184" fill="#101419" stroke="#24292f" stroke-width="1" />
              <circle cx="210" cy="210" r="138" fill="none" stroke="#1f252d" stroke-width="1" stroke-dasharray="3 5" />
              <circle cx="210" cy="210" r="92" fill="none" stroke="#1f252d" stroke-width="1" />
              <circle cx="210" cy="210" r="46" fill="none" stroke="#1f252d" stroke-width="1" />
              <line x1="26" y1="210" x2="394" y2="210" stroke="#1d2229" stroke-width="1" />
              <line x1="210" y1="26" x2="210" y2="394" stroke="#1d2229" stroke-width="1" />
              <g class="lidar-sweep">
                <path d="M 210 210 L 210 26 A 184 184 0 0 1 340 80 Z" fill="url(#radarCone)" />
                <line x1="210" y1="210" x2="210" y2="26" stroke="#e2a83d" stroke-width="1.5" />
              </g>
              <circle class="blip-pulse" cx="256" cy="148" r="5" fill="#dc4a3d" />
              <circle class="blip-pulse" cx="148" cy="166" r="4" fill="#df7230" style="animation-delay:0.8s" />
              <circle class="blip-pulse" cx="284" cy="252" r="4" fill="#d9a12b" style="animation-delay:1.4s" />
              <circle class="blip-pulse" cx="176" cy="284" r="3.5" fill="#2ea06c" style="animation-delay:0.4s" />
              <circle cx="210" cy="210" r="4" fill="#eeece6" />
              <text x="210" y="18" text-anchor="middle" fill="#697077" font-family="IBM Plex Mono, monospace" font-size="9.5" letter-spacing="0.12em">N · 000°</text>
              <text x="210" y="410" text-anchor="middle" fill="#697077" font-family="IBM Plex Mono, monospace" font-size="9.5" letter-spacing="0.12em">SEALDAH</text>
              <text x="14" y="213" text-anchor="start" fill="#697077" font-family="IBM Plex Mono, monospace" font-size="9">W</text>
              <text x="406" y="213" text-anchor="end" fill="#697077" font-family="IBM Plex Mono, monospace" font-size="9">E</text>
            </svg>
          </div>
        </section>

        <div style="display:flex;flex-direction:column;gap:20px;">
          <section class="panel stagger" style="--i:2">
            <div class="panel-head">
              <h2 class="panel-title">Throughput estimate</h2>
              <span class="panel-meta">${esc(l.per_minute)}</span>
            </div>
            <div class="panel-body">
              <div style="font-family:var(--font-display);font-size:48px;font-weight:600;letter-spacing:-0.04em;line-height:1;">${esc(l.estimate)}</div>
              <div style="color:var(--ink-2);font-size:13px;margin-top:6px;">Daily optical passes indexed inside coverage perimeter.</div>
            </div>
          </section>

          <section class="panel stagger" style="--i:3">
            <div class="panel-head">
              <h2 class="panel-title">Zone breakdown</h2>
              <span class="panel-meta">COVERAGE ${l.coverage}%</span>
            </div>
            <div class="panel-body">
              <div class="kv-list">
                ${l.zones.map((z) => `<div class="kv-row"><span class="kv-k">${esc(z.name)}</span><span class="kv-v">${esc(z.value)}</span></div>`).join('')}
                <div class="kv-row"><span class="kv-k">Calibration status</span><span class="kv-v" style="color:#2ea06c">${esc(l.status)}</span></div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  `;
}

function renderDonutSVG(distribution) {
  const defaultBands = [
    { name: 'Low', value: 17, color: '#2ea06c' },
    { name: 'Moderate', value: 33, color: '#d9a12b' },
    { name: 'High', value: 33, color: '#df7230' },
    { name: 'Critical', value: 17, color: '#dc4a3d' }
  ];
  const bands = Array.isArray(distribution) && distribution.length ? distribution : defaultBands;
  const r = 60;
  const C = 2 * Math.PI * r;
  const total = Math.max(1, bands.reduce((s, b) => s + Number(b.value || 0), 0));
  let offset = 0;

  const segs = bands
    .map((b, i) => {
      const val = Number(b.value || 0);
      const frac = val / total;
      const dash = frac * C;
      const currentOffset = offset;
      offset += dash;
      if (val <= 0) return '';
      return `<circle class="donut-seg" cx="84" cy="84" r="${r}" fill="none" stroke="${esc(b.color)}" stroke-width="16" style="--i:${i};--dash:${dash.toFixed(1)};--c:${C.toFixed(1)}" stroke-dashoffset="${(-currentOffset).toFixed(1)}" transform="rotate(-90 84 84)" />`;
    })
    .join('');

  return {
    svg: `
      <svg viewBox="0 0 168 168" style="width:168px;height:168px;flex:0 0 168px;" role="img" aria-label="Network saturation band distribution">
        <circle cx="84" cy="84" r="${r}" fill="none" stroke="#22272f" stroke-width="16" />
        ${segs}
        <text x="84" y="81" text-anchor="middle" fill="#eeece6" font-family="Bricolage Grotesque, sans-serif" font-size="26" font-weight="600">${state.hubs.length || 6}</text>
        <text x="84" y="99" text-anchor="middle" fill="#697077" font-family="IBM Plex Mono, monospace" font-size="9.5" letter-spacing="0.08em">HUBS</text>
      </svg>
    `,
    legend: bands
      .map(
        (b) => `
          <div class="kv-row">
            <span class="kv-k" style="display:flex;align-items:center;gap:8px;">
              <span style="width:8px;height:8px;border-radius:50%;background:${esc(b.color)};display:inline-block;"></span>
              ${esc(b.name)}
            </span>
            <span class="kv-v">${Number(b.value || 0)}%</span>
          </div>
        `
      )
      .join('')
  };
}

function renderAnalytics() {
  const a = state.analytics || {
    today: { footfall: 2400000, avg_density: 68, peak: 92, sensors_online: 98 },
    trend: [],
    distribution: [
      { name: 'Low', value: 17, color: '#2ea06c' },
      { name: 'Moderate', value: 33, color: '#d9a12b' },
      { name: 'High', value: 33, color: '#df7230' },
      { name: 'Critical', value: 17, color: '#dc4a3d' }
    ]
  };
  const liveStats = computeStats();
  const trendPoints = a.trend.map((t, i) => ({
    label: new Date(t.ts).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false }) || `T-${i}`,
    value: t.value
  }));
  const donut = renderDonutSVG(a.distribution);

  return `
    <div class="view">
      <div class="page-head stagger" style="--i:0">
        <div>
          <div class="eyebrow">Daily telemetry & handover</div>
          <h1 class="page-title">Network analytics</h1>
          <p class="page-sub">Hourly load trajectory, band distribution, and full operator shift log ready for CSV export or print handover.</p>
        </div>
        <div class="action-row">
          <button type="button" class="btn btn-ivory btn-sm" data-export-csv>Export CSV</button>
          <button type="button" class="btn btn-ghost btn-sm" data-print-report>Print Report</button>
        </div>
      </div>

      <div class="kpi-strip stagger" style="--i:1">
        <div class="kpi-cell">
          <span class="kpi-k">Daily footfall</span>
          <span class="kpi-v">${formatCompact(a.today.footfall)}</span>
          <span class="kpi-sub">Total gate passes</span>
        </div>
        <div class="kpi-cell">
          <span class="kpi-k">Live average</span>
          <span class="kpi-v">${liveStats.avg || a.today.avg_density}%</span>
          <span class="kpi-sub">All active hubs</span>
        </div>
        <div class="kpi-cell">
          <span class="kpi-k">Peak recorded</span>
          <span class="kpi-v" style="color:${densityColor(Math.max(a.today.peak, liveStats.peak))}">${Math.max(a.today.peak, liveStats.peak)}%</span>
          <span class="kpi-sub">Highest hub reading</span>
        </div>
        <div class="kpi-cell">
          <span class="kpi-k">Sensors online</span>
          <span class="kpi-v">${a.today.sensors_online}%</span>
          <span class="kpi-sub">Nominal uptime</span>
        </div>
      </div>

      <div class="grid-home" style="margin-bottom:20px;">
        <section class="panel stagger" style="--i:2">
          <div class="panel-head">
            <h2 class="panel-title">Hourly saturation trend</h2>
            <span class="panel-meta">AVG DENSITY %</span>
          </div>
          <div class="panel-body">
            ${trendPoints.length ? buildLineChartSVG(trendPoints, { id: 'analytics', stroke: '#e2a83d', min: 20, max: 100, ariaLabel: 'Hourly average density trend' }) : '<div class="panel-meta">No trend data available.</div>'}
          </div>
        </section>

        <section class="panel stagger" style="--i:3">
          <div class="panel-head">
            <h2 class="panel-title">Band distribution</h2>
            <span class="panel-meta">CURRENT SNAPSHOT</span>
          </div>
          <div class="panel-body" style="display:flex;align-items:center;gap:24px;flex-wrap:wrap;">
            ${donut.svg}
            <div class="kv-list" style="flex:1;min-width:140px;">${donut.legend}</div>
          </div>
        </section>
      </div>

      <section class="panel stagger" style="--i:4">
        <div class="panel-head">
          <h2 class="panel-title">Shift activity audit log</h2>
          <span class="panel-meta">${state.shiftLog.length} ENTRIES</span>
        </div>
        <div>
          ${
            state.shiftLog.length
              ? state.shiftLog
                  .map(
                    (l) => `
                      <div class="log-row">
                        <span class="log-action">${esc(l.action)}</span>
                        <div>
                          <div class="log-target">${esc(l.target)} <span class="mono" style="font-size:10.5px;color:var(--ink-3);font-weight:400;margin-left:6px;">${esc(l.actor)}</span></div>
                          <div class="log-detail">${esc(l.detail)}</div>
                        </div>
                        <span class="log-time">${esc(formatLogTime(l.created_at))} IST</span>
                      </div>
                    `
                  )
                  .join('')
              : `<div class="panel-body" style="color:var(--ink-2);">No shift entries recorded yet.</div>`
          }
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
      <div class="page-head stagger" style="--i:0">
        <div>
          <div class="eyebrow">Dispatch queue</div>
          <h1 class="page-title">Network alerts</h1>
          <p class="page-sub">Log field incidents, triage threshold breaches, and sync acknowledgement status across every open operator console.</p>
        </div>
        <div class="action-row">
          <button type="button" class="btn ${state.alertFormOpen ? 'btn-ghost' : 'btn-ivory'} btn-sm" id="toggle-alert-form">
            ${state.alertFormOpen ? 'Close form' : 'Log incident'}
          </button>
          ${unreadCount > 0 ? `<button type="button" class="btn btn-ghost btn-sm" id="mark-all-read">Mark all read</button>` : ''}
        </div>
      </div>

      ${
        state.alertFormOpen
          ? `
        <section class="panel stagger" style="--i:0;margin-bottom:20px;">
          <div class="panel-head">
            <h2 class="panel-title">New field incident</h2>
            <span class="panel-meta">PERSISTED & BROADCAST LIVE</span>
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
              <label for="alert-message" class="field-label">Headline</label>
              <input id="alert-message" type="text" class="input-ctrl" placeholder="e.g. Gate 3 turnstile stalled" maxlength="140" required />
            </div>
            <div>
              <label for="alert-location" class="field-label">Hub / Detail</label>
              <input id="alert-location" type="text" class="input-ctrl" placeholder="e.g. Howrah Station east concourse" maxlength="160" required />
            </div>
            <button type="submit" class="btn btn-ivory" style="height:34px;">Publish</button>
          </form>
        </section>
      `
          : ''
      }

      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;flex-wrap:wrap;" class="no-print">
        <div class="tab-group" role="tablist" aria-label="Filter alerts">
          <button type="button" class="tab-btn ${state.alertFilter === 'all' ? 'active' : ''}" data-alert-filter="all" role="tab" aria-selected="${state.alertFilter === 'all'}">All (${state.alerts.length})</button>
          <button type="button" class="tab-btn ${state.alertFilter === 'unread' ? 'active' : ''}" data-alert-filter="unread" role="tab" aria-selected="${state.alertFilter === 'unread'}">Unread (${unreadCount})</button>
          <button type="button" class="tab-btn ${state.alertFilter === 'critical' ? 'active' : ''}" data-alert-filter="critical" role="tab" aria-selected="${state.alertFilter === 'critical'}">Critical (${critCount})</button>
        </div>
        <input type="search" id="alert-search" class="input-ctrl compact" placeholder="Search alerts… (/)" value="${esc(state.alertQuery)}" aria-label="Search alerts" />
      </div>

      <section class="panel stagger" style="--i:1">
        ${
          list.length
            ? list
                .map(
                  (a) => `
                    <div class="alert-row ${a.read ? 'is-read' : ''}">
                      <span class="alert-sev" style="color:${severityColor(a.type)}">${esc(a.type)}</span>
                      <div>
                        <div class="alert-msg">${esc(a.message)}</div>
                        <div class="alert-detail">${esc(a.location)}</div>
                      </div>
                      <div class="alert-side">
                        <span class="alert-ago">${esc(a.ago)}</span>
                        <div class="action-row" style="gap:10px;">
                          ${
                            a.read
                              ? `<button type="button" class="link-btn" data-reopen-alert="${a.id}" style="color:var(--ink-2);">Reopen</button>`
                              : `<button type="button" class="link-btn" data-mark-read="${a.id}">Mark read</button>`
                          }
                          <button type="button" class="link-btn" data-delete-alert="${a.id}" style="color:#f08a80;">Remove</button>
                        </div>
                      </div>
                    </div>
                  `
                )
                .join('')
            : `<div class="panel-body" style="color:var(--ink-2);">No matching alerts in this view.</div>`
        }
      </section>
    </div>
  `;
}

function renderAbout() {
  return `
    <div class="view">
      <section class="hero" style="height:clamp(280px,38vw,380px);">
        <img class="hero-photo" src="/assets/hero.jpg" alt="Aerial night view of illuminated Kolkata transit skyline" />
        <div class="hero-scrim"></div>
        <div class="hero-inner">
          <div class="hero-copy">
            <div class="eyebrow">Field architecture</div>
            <h1 class="hero-title">Built for high-volume urban transit.</h1>
            <p class="hero-lead">CrowdFlow pairs low-latency station telemetry with practical dispatch workflows: live overrides, diversion orders, dynamic route scoring, and shift handover reports.</p>
          </div>
        </div>
      </section>

      <div class="inner-wrap">
        <div class="grid-three stagger" style="--i:1">
          <section class="panel">
            <div class="panel-body">
              <div class="eyebrow">01 · Dispatch</div>
              <h2 class="panel-title" style="margin-bottom:8px;">Overrides & diversions</h2>
              <p style="margin:0;color:var(--ink-2);font-size:13.5px;line-height:1.6;">Hold auto-telemetry while recording manual hub overrides, adjust Howrah platform loads, and broadcast live diversion orders to every open console.</p>
            </div>
          </section>
          <section class="panel">
            <div class="panel-body">
              <div class="eyebrow">02 · Routing</div>
              <h2 class="panel-title" style="margin-bottom:8px;">Live corridor scoring</h2>
              <p style="margin:0;color:var(--ink-2);font-size:13.5px;line-height:1.6;">Compare any pair of Kolkata transit hubs with distance- and congestion-weighted recommendations updated from live station load.</p>
            </div>
          </section>
          <section class="panel">
            <div class="panel-body">
              <div class="eyebrow">03 · Handover</div>
              <h2 class="panel-title" style="margin-bottom:8px;">Audit & CSV export</h2>
              <p style="margin:0;color:var(--ink-2);font-size:13.5px;line-height:1.6;">Every override, diversion, platform edit, and incident log is persisted with timestamps for shift handover printing and CSV archival.</p>
            </div>
          </section>
        </div>
      </div>
    </div>
  `;
}

function render() {
  const meta = PAGE_META[state.route] || PAGE_META.home;
  topbarPage.textContent = meta.label;
  topbarCta.textContent = meta.cta;
  topbarCta.dataset.nav = meta.ctaTarget;
  appEl.classList.toggle('full-bleed-top', meta.fullBleed);

  const idx = Math.max(0, NAV_ORDER.indexOf(state.route));
  navRail.style.transform = `translateY(${idx * 38}px)`;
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
    state.routes = await fetchJSON(
      `/api/routes?origin=${encodeURIComponent(state.routeOrigin)}&destination=${encodeURIComponent(state.routeDest)}`
    );
    state.selectedRouteIdx = 0;
    render();
  } catch (err) {
    showToast(`Unable to load routes: ${err.message}`, 'error');
  }
}

async function refreshPredictions(hubName) {
  try {
    state.forecastHub = hubName;
    state.predictions = await fetchJSON(`/api/predictions?hub=${encodeURIComponent(hubName)}`);
    render();
  } catch (err) {
    showToast(`Unable to load forecast: ${err.message}`, 'error');
  }
}

function wireViewEvents() {
  appEl.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      navigate(el.dataset.nav);
    });
  });

  appEl.querySelectorAll('[data-export-csv]').forEach((btn) => {
    btn.addEventListener('click', downloadCsvSnapshot);
  });

  appEl.querySelectorAll('[data-print-report]').forEach((btn) => {
    btn.addEventListener('click', () => window.print());
  });

  appEl.querySelectorAll('[data-open-hub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.openHub);
      state.selectedHubId = id;
      navigate(id === 3 ? 'hub' : 'map');
    });
  });

  appEl.querySelectorAll('[data-select-hub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedHubId = Number(btn.dataset.selectHub);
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

  // Hub search (Home)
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

  // Live Map override form & diversion trigger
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
        showToast(`Diversion activated for ${hub ? hub.name : 'hub'}.`, 'success');
        render();
      } catch (err) {
        showToast(`Could not activate diversion: ${err.message}`, 'error');
      }
    });
  }

  // Forecast selector
  const forecastSelect = document.getElementById('forecast-hub-select');
  if (forecastSelect) {
    forecastSelect.addEventListener('change', (e) => {
      refreshPredictions(e.target.value);
    });
  }

  // Route finder selectors & broadcast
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
      const note = `Direct riders to ${selectedRoute.name} (${selectedRoute.duration}, ${selectedRoute.density}% load) toward ${state.routeDest}.`;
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
        showToast(`Diversion signage broadcast for ${originHub.name}.`, 'success');
      } catch (err) {
        showToast(`Broadcast failed: ${err.message}`, 'error');
      }
    });
  }

  // Howrah platform editing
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
        showToast(`Howrah Platform ${String(num).padStart(2, '0')} updated to ${load}%.`, 'success');
        render();
      } catch (err) {
        showToast(`Platform update failed: ${err.message}`, 'error');
      }
    });
  });

  // Alerts view controls
  const toggleAlertFormBtn = document.getElementById('toggle-alert-form');
  if (toggleAlertFormBtn) {
    toggleAlertFormBtn.addEventListener('click', () => {
      state.alertFormOpen = !state.alertFormOpen;
      render();
      if (state.alertFormOpen) {
        document.getElementById('alert-message')?.focus();
      }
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
        showToast('Field incident published to network alerts.', 'success');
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
        showToast(`Failed to mark read: ${err.message}`, 'error');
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
        showToast(`Failed to reopen alert: ${err.message}`, 'error');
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
        showToast('Alert removed from queue.', 'info');
        render();
      } catch (err) {
        showToast(`Failed to remove alert: ${err.message}`, 'error');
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
        showToast('All alerts marked as read.', 'success');
        render();
      } catch (err) {
        showToast(`Failed to mark all read: ${err.message}`, 'error');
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
  if (location.hash !== `#${next}`) {
    history.replaceState(null, '', `#${next}`);
  }
  closeMobileMenu();
  window.scrollTo({ top: 0, behavior: 'auto' });
  render();
}

function applyLiveUpdates(updates) {
  for (const u of updates) {
    const existing = state.hubs.find((h) => h.id === u.id);
    if (existing) {
      existing.density = u.density;
      existing.label = u.label || densityLabel(u.density);
      existing.color = u.color || densityColor(u.density);
    }
    const color = u.color || densityColor(u.density);
    const label = u.label || densityLabel(u.density);

    const dEl = document.getElementById(`density-${u.id}`);
    if (dEl) dEl.textContent = `${u.density}%`;

    const mEl = document.getElementById(`meter-${u.id}`);
    if (mEl) {
      mEl.style.setProperty('--p', (u.density / 100).toFixed(3));
      mEl.style.backgroundColor = color;
    }

    const lEl = document.getElementById(`label-${u.id}`);
    if (lEl) {
      lEl.textContent = label;
      lEl.style.color = color;
    }

    const pinDot = document.getElementById(`pin-dot-${u.id}`);
    if (pinDot) pinDot.setAttribute('fill', color);

    const pinHalo = document.getElementById(`pin-halo-${u.id}`);
    if (pinHalo) pinHalo.setAttribute('fill', color);

    const pinPulse = document.getElementById(`pin-pulse-${u.id}`);
    if (pinPulse) {
      pinPulse.setAttribute('stroke', color);
      pinPulse.setAttribute('opacity', u.density >= 75 ? '0.7' : '0');
      pinPulse.classList.toggle('pulse-ring', u.density >= 75);
    }

    const pinVal = document.getElementById(`pin-val-${u.id}`);
    if (pinVal) {
      pinVal.textContent = `${u.density}%`;
      pinVal.setAttribute('fill', color);
    }

    if (u.id === 1) {
      const heroD = document.getElementById('hero-density-1');
      if (heroD) animateNumber(heroD, u.density, { suffix: '%', duration: 600 });
      const heroL = document.getElementById('hero-label-1');
      if (heroL) {
        heroL.textContent = label;
        heroL.style.color = color;
      }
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
        lidarLive.textContent = `${u.density}% LIVE`;
        lidarLive.style.color = color;
      }
    }

    if (u.id === 3) {
      const hubOcc = document.getElementById('hub-occupancy');
      if (hubOcc) {
        hubOcc.textContent = `${u.density}%`;
        hubOcc.style.color = color;
      }
      const hubKpiOcc = document.getElementById('hub-kpi-occ');
      if (hubKpiOcc) animateNumber(hubKpiOcc, u.density, { suffix: '%', duration: 600 });
    }

    if (u.id === state.selectedHubId) {
      const iDens = document.getElementById('inspector-density');
      if (iDens) iDens.textContent = `${u.density}%`;
      const iLbl = document.getElementById('inspector-label');
      if (iLbl) {
        iLbl.textContent = label;
        iLbl.style.color = color;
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
  if (kpiAvg) animateNumber(kpiAvg, stats.avg, { suffix: '%', duration: 600 });
  const kpiPeak = document.getElementById('kpi-peak');
  if (kpiPeak) {
    animateNumber(kpiPeak, stats.peak, { suffix: '%', duration: 600 });
    kpiPeak.style.color = densityColor(stats.peak);
  }
}

function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = `${proto}//${location.host}/`;
  let ws;
  try {
    ws = new WebSocket(url);
  } catch {
    return;
  }

  ws.addEventListener('open', () => {
    state.wsConnected = true;
  });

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
      // Ignore malformed frames
    }
  });

  ws.addEventListener('close', () => {
    state.wsConnected = false;
    setTimeout(connectWS, 3000);
  });

  ws.addEventListener('error', () => {
    ws.close();
  });
}

function initShellEvents() {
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
        const next = !state.simulationEnabled;
        const res = await fetchJSON('/api/simulation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: next })
        });
        state.simulationEnabled = Boolean(res.enabled);
        if (res.log) prependShiftLog(res.log);
        updateSimulationUI();
        showToast(
          state.simulationEnabled ? 'Live 3-second telemetry resumed.' : 'Telemetry held steady for manual entry.',
          'info'
        );
        if (state.route === 'map' || state.route === 'home' || state.route === 'hub') render();
      } catch (err) {
        showToast(`Failed to toggle stream: ${err.message}`, 'error');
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
    appEl.innerHTML = `<div class="inner-wrap"><div class="panel"><div class="panel-body">Unable to load transit telemetry (${esc(err.message)}).</div></div></div>`;
    return;
  }

  render();
  connectWS();
}

boot();
