const API = location.origin;
const mainEl = document.getElementById('m');
const navEl = document.getElementById('nav');
const toastEl = document.getElementById('toast');

const PAGES = [
  'Home',
  'Live Map',
  'Predictions',
  'Routes',
  'Transit Hub',
  'LiDAR',
  'Analytics',
  'Alerts',
  'About'
];

const FORECAST_STEPS = [
  { label: 'Now', offset: 0 },
  { label: '+15 min', offset: 15 },
  { label: '+30 min', offset: 30 },
  { label: '+60 min', offset: 60 }
];

const state = {
  currentPage: 'Home',
  selectedHubId: 1,
  selectedRouteIndex: 0,
  forecastIndex: 0,
  wsConnected: false,
  latestHubs: [],
  toastTimer: null
};

const densityLabel = (v) =>
  v >= 90 ? 'critical' : v >= 75 ? 'high' : v >= 50 ? 'moderate' : 'low';

const densityColor = (v) =>
  v >= 90 ? '#ef4444' : v >= 75 ? '#fb8c28' : v >= 50 ? '#f7c93e' : '#4ade80';

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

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
  return res.json();
}

const get = (path) => request(path);

const card = (title, body) =>
  `<section class="c"><h3>${esc(title)}</h3>${body}</section>`;

const rows = (items) =>
  items
    .map(([k, v]) => `<div class="r"><span>${esc(k)}</span><b>${esc(v)}</b></div>`)
    .join('');

const bars = (items) =>
  items
    .map(([k, v]) => {
      const safe = Math.max(0, Math.min(100, Number(v) || 0));
      const color = densityColor(safe);
      return `<div class="r"><span>${esc(k)}</span><b style="color:${color}">${safe}%</b></div>
        <div class="bar"><u style="width:${safe}%;background:${color}"></u></div>`;
    })
    .join('');

const page = (heading, left, right) =>
  `<h1>${esc(heading)}</h1><div class="g"><div>${left}</div>${right ? `<div>${right}</div>` : ''}</div>`;

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  if (state.toastTimer) clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    toastEl.classList.remove('show');
  }, 2400);
}

const MAP_LAYOUT = {
  1: { x: 420, y: 192, lx: 18, ly: -14, anchor: 'start' },  // Sealdah Station
  2: { x: 306, y: 204, lx: -16, ly: -12, anchor: 'end' },   // Esplanade
  3: { x: 214, y: 146, lx: -16, ly: -12, anchor: 'end' },   // Howrah Station
  4: { x: 320, y: 278, lx: 18, ly: 4, anchor: 'start' },    // Park Street
  5: { x: 112, y: 256, lx: 0, ly: -30, anchor: 'middle' },  // Shalimar
  6: { x: 526, y: 78, lx: 0, ly: -30, anchor: 'middle' }    // Dum Dum Junction
};

function projectHub(hub) {
  const layout = MAP_LAYOUT[hub.id];
  if (layout) return layout;
  const minLng = 88.27;
  const maxLng = 88.45;
  const minLat = 22.545;
  const maxLat = 22.635;
  const x = 60 + ((hub.lng - minLng) / (maxLng - minLng)) * 540;
  const y = 300 - ((hub.lat - minLat) / (maxLat - minLat)) * 250;
  return { x: Math.round(x), y: Math.round(y), lx: 0, ly: -14, anchor: 'middle' };
}

function renderLineChart(values, labels, strokeColor, height = 160) {
  const w = 480;
  const padL = 36;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const innerW = w - padL - padR;
  const innerH = height - padT - padB;
  const pts = values.map((v, i) => {
    const x = values.length > 1 ? padL + (i * innerW) / (values.length - 1) : padL + innerW / 2;
    const clamped = Math.max(0, Math.min(100, Number(v) || 0));
    const y = padT + innerH - (clamped / 100) * innerH;
    return { x, y, v: clamped, label: labels[i] ?? '' };
  });
  const linePts = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPts = `${padL},${padT + innerH} ${linePts} ${padL + innerW},${padT + innerH}`;
  const grid = [0, 25, 50, 75, 100]
    .map((tick) => {
      const y = padT + innerH - (tick / 100) * innerH;
      return `<line x1="${padL}" y1="${y}" x2="${padL + innerW}" y2="${y}" stroke="#1c3048" stroke-dasharray="3 3"/>
        <text x="${padL - 6}" y="${y + 4}" text-anchor="end" font-size="10" fill="#7c96b4">${tick}%</text>`;
    })
    .join('');
  const xLabels = pts
    .map(
      (p) =>
        `<text x="${p.x.toFixed(1)}" y="${height - 8}" text-anchor="middle" font-size="10" fill="#7c96b4">${esc(p.label)}</text>`
    )
    .join('');
  const dots = pts
    .map(
      (p) =>
        `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="${strokeColor}" stroke="#0a1727" stroke-width="1.5"/>`
    )
    .join('');

  return `<svg viewBox="0 0 ${w} ${height}" role="img" aria-label="Crowd trend chart">
    ${grid}
    <polygon points="${areaPts}" fill="${strokeColor}" fill-opacity="0.16"/>
    <polyline fill="none" stroke="${strokeColor}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${linePts}"/>
    ${dots}
    ${xLabels}
  </svg>`;
}

function renderKolkataMap(hubs) {
  const pins = hubs
    .map((h) => {
      const { x, y, lx, ly, anchor } = projectHub(h);
      const color = densityColor(h.density);
      const isSelected = h.id === state.selectedHubId;
      const shortName = h.name.replace(' Station', '').replace(' Junction', '');
      const valY = ly + 15;
      return `<g class="hub-pin" data-hub-id="${h.id}" role="button" tabindex="0" aria-label="${esc(h.name)} ${h.density}% ${densityLabel(h.density)}">
        <circle cx="${x}" cy="${y}" r="${isSelected ? 22 : 16}" fill="${color}" fill-opacity="0.18" id="pin-halo-${h.id}"/>
        <circle class="dot" cx="${x}" cy="${y}" r="${isSelected ? 9 : 7}" fill="${color}" stroke="#07111f" stroke-width="2" id="pin-dot-${h.id}"/>
        <text x="${x + lx}" y="${y + ly}" text-anchor="${anchor}" font-size="12" font-weight="600" fill="#e8eef7">${esc(shortName)}</text>
        <text x="${x + lx}" y="${y + valY}" text-anchor="${anchor}" font-size="12" font-weight="700" fill="${color}" id="pin-val-${h.id}">${h.density}%</text>
      </g>`;
    })
    .join('');

  return `<div class="viz">
    <svg viewBox="0 0 660 350" role="img" aria-label="Kolkata transit hub density map">
      <defs>
        <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
          <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#12243b" stroke-width="1"/>
        </pattern>
      </defs>
      <rect width="660" height="350" fill="url(#grid)"/>
      <path d="M 272,0 C 242,75 268,140 238,200 C 208,255 242,300 206,350" fill="none" stroke="#143a59" stroke-width="30" stroke-linecap="round"/>
      <path d="M 272,0 C 242,75 268,140 238,200 C 208,255 242,300 206,350" fill="none" stroke="#1c567d" stroke-width="2.5" stroke-dasharray="6 6"/>
      <path d="M 112,256 L 214,146 L 306,204 L 420,192" fill="none" stroke="#31587d" stroke-width="2.5"/>
      <path d="M 320,278 L 306,204 L 420,192 L 526,78" fill="none" stroke="#22e0e0" stroke-opacity="0.5" stroke-width="2.5"/>
      <text x="190" y="64" font-size="11" fill="#5c9bc4">Hooghly River</text>
      ${pins}
    </svg>
    <div class="map-legend">
      <span>Click a station pin to inspect its live load.</span>
      <span class="live-row" style="margin-top:0"><span class="live-dot ${state.wsConnected ? '' : 'off'}" data-ws-dot></span><span data-ws-text>${state.wsConnected ? 'Live stream connected' : 'Connecting…'}</span></span>
    </div>
  </div>`;
}

function renderRouteDiagram(routes) {
  const paths = [
    { d: 'M 100,145 Q 300,55 500,145', lx: 300, ly: 66 },
    { d: 'M 100,145 Q 300,145 500,145', lx: 300, ly: 132 },
    { d: 'M 100,145 Q 300,235 500,145', lx: 300, ly: 222 }
  ];
  const lines = routes
    .map((r, i) => {
      const p = paths[i] || paths[0];
      const active = i === state.selectedRouteIndex;
      const color = densityColor(r.density);
      return `<path d="${p.d}" fill="none" stroke="${active ? '#22e0e0' : color}" stroke-width="${active ? 5 : 2.5}" stroke-opacity="${active ? 1 : 0.55}" stroke-dasharray="${active ? 'none' : '7 5'}"/>
        <rect x="${p.lx - 68}" y="${p.ly - 14}" width="136" height="24" rx="8" fill="#0d1b2d" stroke="${active ? '#22e0e0' : '#243a55'}"/>
        <text x="${p.lx}" y="${p.ly + 2}" text-anchor="middle" font-size="11" font-weight="600" fill="${active ? '#22e0e0' : '#dbe7f5'}">${esc(r.name)} · ${r.density}%</text>`;
    })
    .join('');

  return `<div class="viz">
    <svg viewBox="0 0 600 260" role="img" aria-label="Route comparison between Sealdah Station and Esplanade">
      <rect width="600" height="260" fill="#0a1727"/>
      ${lines}
      <circle cx="100" cy="145" r="14" fill="#ef4444" fill-opacity="0.22"/>
      <circle cx="100" cy="145" r="7" fill="#ef4444" stroke="#07111f" stroke-width="2"/>
      <text x="100" y="182" text-anchor="middle" font-size="12" font-weight="700" fill="#e8eef7">Sealdah</text>
      <circle cx="500" cy="145" r="14" fill="#fb8c28" fill-opacity="0.22"/>
      <circle cx="500" cy="145" r="7" fill="#fb8c28" stroke="#07111f" stroke-width="2"/>
      <text x="500" y="182" text-anchor="middle" font-size="12" font-weight="700" fill="#e8eef7">Esplanade</text>
    </svg>
  </div>`;
}

function renderPlatformDiagram(platforms) {
  const maxW = 480;
  const rowsSvg = platforms
    .map((p, i) => {
      const y = 34 + i * 28;
      const w = Math.max(8, Math.round((p.load / 100) * maxW));
      const color = densityColor(p.load);
      return `<text x="20" y="${y + 13}" font-size="11" fill="#b7c9de">P${p.number}</text>
        <rect x="52" y="${y}" width="${maxW}" height="18" rx="4" fill="#162940"/>
        <rect x="52" y="${y}" width="${w}" height="18" rx="4" fill="${color}"/>
        <text x="${52 + maxW + 10}" y="${y + 13}" font-size="11" font-weight="700" fill="${color}">${p.load}%</text>`;
    })
    .join('');

  return `<div class="viz">
    <svg viewBox="0 0 600 ${48 + platforms.length * 28}" role="img" aria-label="Howrah Station platform load diagram">
      <text x="20" y="20" font-size="12" font-weight="700" fill="#e8eef7">Howrah Station · Live Platform Occupancy</text>
      ${rowsSvg}
    </svg>
  </div>`;
}

function renderLidarRadar(density) {
  const color = densityColor(density);
  const blips = [
    [138, 120, 4], [190, 108, 3.5], [145, 195, 4.5], [212, 168, 3],
    [118, 164, 3.5], [174, 145, 5], [198, 204, 3], [162, 86, 3],
    [104, 128, 2.5], [225, 134, 3.5], [160, 224, 3.5], [130, 152, 4]
  ]
    .map(
      ([cx, cy, r]) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" fill-opacity="0.85"/>`
    )
    .join('');

  return `<div class="viz">
    <svg viewBox="0 0 600 320" role="img" aria-label="LiDAR crowd density radar visualization">
      <rect width="600" height="320" fill="#081422"/>
      <g transform="translate(140, 0)">
        <circle cx="160" cy="160" r="130" fill="#0d2236" stroke="#1f4260"/>
        <circle cx="160" cy="160" r="95" fill="none" stroke="#1b3a55" stroke-dasharray="4 4"/>
        <circle cx="160" cy="160" r="60" fill="none" stroke="#1b3a55" stroke-dasharray="4 4"/>
        <circle cx="160" cy="160" r="26" fill="none" stroke="#22e0e0" stroke-opacity="0.4"/>
        <line x1="30" y1="160" x2="290" y2="160" stroke="#17324a"/>
        <line x1="160" y1="30" x2="160" y2="290" stroke="#17324a"/>
        <g class="radar-sweep">
          <path d="M160,160 L160,30 A130,130 0 0,1 272,95 Z" fill="#22e0e0" fill-opacity="0.16"/>
          <line x1="160" y1="160" x2="160" y2="30" stroke="#22e0e0" stroke-width="2"/>
        </g>
        ${blips}
        <circle cx="160" cy="160" r="5" fill="#22e0e0"/>
      </g>
      <text x="24" y="34" font-size="12" font-weight="700" fill="#22e0e0">SEALDAH CONCOURSE SCAN</text>
      <text x="24" y="54" font-size="11" fill="#8fb0cf">Range: 120m · 18 active LiDAR nodes</text>
      <text x="24" y="294" font-size="11" fill="${color}" font-weight="700" id="lidar-live-text">Live density: ${density}% (${densityLabel(density).toUpperCase()})</text>
    </svg>
  </div>`;
}

function renderDonutChart(distribution) {
  const r = 64;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const segs = distribution
    .map((d) => {
      const len = (d.value / 100) * c;
      const seg = `<circle cx="90" cy="90" r="${r}" fill="none" stroke="${d.color}" stroke-width="24"
        stroke-dasharray="${len.toFixed(2)} ${(c - len).toFixed(2)}"
        stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 90 90)"/>`;
      offset += len;
      return seg;
    })
    .join('');

  return `<svg viewBox="0 0 180 180" style="max-width:190px" role="img" aria-label="Crowd density distribution chart">
    <circle cx="90" cy="90" r="${r}" fill="none" stroke="#182b42" stroke-width="24"/>
    ${segs}
    <text x="90" y="88" text-anchor="middle" font-size="16" font-weight="700" fill="#e8eef7">6 hubs</text>
    <text x="90" y="106" text-anchor="middle" font-size="11" fill="#9eb3cc">live split</text>
  </svg>`;
}

function updateWsIndicator() {
  document.querySelectorAll('[data-ws-dot]').forEach((el) => {
    el.classList.toggle('off', !state.wsConnected);
  });
  document.querySelectorAll('[data-ws-text]').forEach((el) => {
    el.textContent = state.wsConnected ? 'Live stream connected' : 'Reconnecting…';
  });
}

function applyLiveUpdate(updates) {
  state.latestHubs = updates;
  for (const u of updates) {
    const color = densityColor(u.density);
    const label = densityLabel(u.density).toUpperCase();

    const valEl = document.getElementById(`density-${u.id}`);
    if (valEl) {
      valEl.textContent = `${u.density}%`;
      valEl.style.color = color;
    }

    const barFill = document.querySelector(`#bar-${u.id} u`);
    if (barFill) {
      barFill.style.width = `${u.density}%`;
      barFill.style.backgroundColor = color;
    }

    const metaEl = document.getElementById(`label-${u.id}`);
    if (metaEl) {
      metaEl.textContent = label;
    }

    const pinDot = document.getElementById(`pin-dot-${u.id}`);
    if (pinDot) pinDot.setAttribute('fill', color);

    const pinHalo = document.getElementById(`pin-halo-${u.id}`);
    if (pinHalo) pinHalo.setAttribute('fill', color);

    const pinVal = document.getElementById(`pin-val-${u.id}`);
    if (pinVal) {
      pinVal.textContent = `${u.density}%`;
      pinVal.setAttribute('fill', color);
    }

    if (state.currentPage === 'Transit Hub' && u.id === 3) {
      const occ = document.getElementById('hub-occupancy');
      if (occ) {
        occ.textContent = `${u.density}%`;
        occ.style.color = color;
      }
    }

    if (state.currentPage === 'LiDAR' && u.id === 1) {
      const lt = document.getElementById('lidar-live-text');
      if (lt) {
        lt.textContent = `Live density: ${u.density}% (${label})`;
        lt.setAttribute('fill', color);
      }
    }
  }
}

const VIEWS = {
  Home: async () => {
    const hubs = await get('/api/hubs');
    state.latestHubs = hubs;
    const primary = hubs[0];
    const primaryColor = densityColor(primary.density);
    return `<section class="hero">
      <h2>SEE THE CROWD<em>BEFORE IT BUILDS.</em></h2>
      <p>Predict urban congestion. Monitor crowd movement. Discover smarter ways to move across Kolkata&rsquo;s transit hubs.</p>
      <div class="f">
        <button type="button" class="p" data-go="Live Map">Explore Live Map</button>
        <button type="button" data-go="Predictions">View Predictions</button>
      </div>
      <div class="f">
        <div class="c hero-stat">
          <div class="small">${esc(primary.name)}</div>
          <div class="n" id="density-${primary.id}" style="color:${primaryColor}">${primary.density}%</div>
          <div class="live-row">
            <span class="live-dot ${state.wsConnected ? '' : 'off'}" data-ws-dot></span>
            <span>Crowd density &middot; <span id="label-${primary.id}">${densityLabel(primary.density).toUpperCase()}</span></span>
          </div>
        </div>
      </div>
    </section>`;
  },

  'Live Map': async () => {
    const [hubs, pred] = await Promise.all([get('/api/hubs'), get('/api/predictions')]);
    state.latestHubs = hubs;
    const forecastValues = [
      pred.now,
      pred.forecasts[0]?.level ?? pred.now,
      pred.forecasts[1]?.level ?? pred.now,
      pred.forecasts[2]?.level ?? pred.now
    ];
    const activeForecast = forecastValues[state.forecastIndex] ?? pred.now;
    const activeStep = FORECAST_STEPS[state.forecastIndex] ?? FORECAST_STEPS[0];

    const list = hubs
      .map((h) => {
        const color = densityColor(h.density);
        const selClass = h.id === state.selectedHubId ? 'selected' : '';
        return `<div class="c hub-card ${selClass}" id="hub-card-${h.id}">
          <div class="r" style="padding-top:0">
            <b>${esc(h.name)}</b>
            <b id="density-${h.id}" style="color:${color}">${h.density}%</b>
          </div>
          <div class="bar" id="bar-${h.id}"><u style="width:${h.density}%;background:${color}"></u></div>
          <div class="small"><span id="label-${h.id}">${densityLabel(h.density).toUpperCase()}</span> &bull; ${h.inflow.toLocaleString()} inflow/hr</div>
        </div>`;
      })
      .join('');

    const forecastCard = `<section class="c">
      <h3 id="forecast-heading">Sealdah Forecast: ${activeStep.label}</h3>
      <div class="n" id="forecast-val" style="color:${densityColor(activeForecast)}">${activeForecast}%</div>
      <div class="range-wrap">
        <input type="range" id="forecast-slider" min="0" max="3" step="1" value="${state.forecastIndex}" aria-label="Forecast time offset">
        <span class="small" id="forecast-lbl">${activeStep.label}</span>
      </div>
    </section>`;

    const legendCard = card(
      'Density key',
      rows([
        ['Low', 'Under 50%'],
        ['Moderate', '50–74%'],
        ['High', '75–89%'],
        ['Critical', '90%+']
      ])
    );

    const html = page(
      'Live Crowd Map',
      renderKolkataMap(hubs) + forecastCard + legendCard,
      list
    );

    return {
      html,
      bind: () => {
        const slider = document.getElementById('forecast-slider');
        if (slider) {
          slider.addEventListener('input', () => {
            const idx = Number(slider.value);
            state.forecastIndex = idx;
            const val = forecastValues[idx] ?? pred.now;
            const step = FORECAST_STEPS[idx] ?? FORECAST_STEPS[0];
            const valEl = document.getElementById('forecast-val');
            const lblEl = document.getElementById('forecast-lbl');
            const headEl = document.getElementById('forecast-heading');
            if (valEl) {
              valEl.textContent = `${val}%`;
              valEl.style.color = densityColor(val);
            }
            if (lblEl) lblEl.textContent = step.label;
            if (headEl) headEl.textContent = `Sealdah Forecast: ${step.label}`;
          });
        }
        document.querySelectorAll('.hub-pin').forEach((pin) => {
          const select = () => {
            const id = Number(pin.getAttribute('data-hub-id'));
            state.selectedHubId = id;
            document.querySelectorAll('.hub-card').forEach((c) => {
              c.classList.toggle('selected', c.id === `hub-card-${id}`);
            });
            hubs.forEach((h) => {
              const halo = document.getElementById(`pin-halo-${h.id}`);
              const dot = document.getElementById(`pin-dot-${h.id}`);
              if (halo) halo.setAttribute('r', h.id === id ? '22' : '16');
              if (dot) dot.setAttribute('r', h.id === id ? '9' : '7');
            });
          };
          pin.addEventListener('click', select);
          pin.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              select();
            }
          });
        });
      }
    };
  },

  Predictions: async () => {
    const [pred, hubs] = await Promise.all([get('/api/predictions'), get('/api/hubs')]);
    const values = [
      45,
      56,
      78,
      pred.now,
      pred.forecasts[0]?.level ?? 93,
      pred.forecasts[1]?.level ?? 88,
      pred.forecasts[2]?.level ?? 70
    ];
    const labels = ['-45m', '-30m', '-15m', 'Now', '+15m', '+30m', '+60m'];
    const peak = Math.max(...(pred.forecasts.map((f) => f.level).concat(pred.now)));
    const first = pred.forecasts[0];
    const topRisk = [...hubs]
      .sort((a, b) => b.density - a.density)
      .slice(0, 5)
      .map((h) => [h.name, h.density]);

    return page(
      'Next Move: Predictive Intelligence',
      `<div class="viz" style="padding:14px">${renderLineChart(values, labels, '#ef4444', 240)}</div>` +
        card(
          `Forecast outlook · ${pred.hub}`,
          `<div class="n" style="color:${densityColor(peak)}">${peak}%</div>
           <p class="muted">Surge peak expected in about ${first?.offset ?? 15} minutes at ${esc(pred.hub)}.</p>`
        ),
      card('Forecast by offset', bars(pred.forecasts.map((f) => [`+${f.offset} min`, f.level]))) +
        card('Top risk locations', bars(topRisk))
    );
  },

  Routes: async () => {
    const routes = await get('/api/routes');
    if (state.selectedRouteIndex >= routes.length) state.selectedRouteIndex = 0;

    const optionsHtml = routes
      .map((r, i) => {
        const active = i === state.selectedRouteIndex;
        return `<button type="button" class="route-btn ${active ? 'on' : ''}" data-route-idx="${i}" aria-pressed="${active}">
          <b>${esc(r.name)}</b> &middot; ${esc(r.duration)} &middot; ${esc(r.distance)}
          <div class="small" style="margin-top:4px">Crowd density <span style="color:${densityColor(r.density)};font-weight:700">${r.density}% (${densityLabel(r.density)})</span></div>
        </button>`;
      })
      .join('');

    const html = page(
      'Find your smarter route',
      renderRouteDiagram(routes),
      card('Sealdah to Esplanade', optionsHtml)
    );

    return {
      html,
      bind: () => {
        document.querySelectorAll('[data-route-idx]').forEach((btn) => {
          btn.addEventListener('click', () => {
            state.selectedRouteIndex = Number(btn.getAttribute('data-route-idx'));
            go('Routes');
          });
        });
      }
    };
  },

  'Transit Hub': async () => {
    const [hub, platforms, sensors] = await Promise.all([
      get('/api/hubs/3'),
      get('/api/hubs/3/platforms'),
      get('/api/hubs/3/sensors')
    ]);
    return page(
      `Hub Watch: ${hub.name}`,
      renderPlatformDiagram(platforms) +
        card('Platforms', bars(platforms.map((p) => [`Platform ${p.number}`, p.load]))),
      card(
        'Live metrics',
        `<div class="n" id="hub-occupancy" style="color:${densityColor(hub.density)};margin-bottom:8px">${hub.density}%</div>` +
          rows([
            ['Inflow', `${hub.inflow.toLocaleString()}/hr`],
            ['Outflow', `${hub.outflow.toLocaleString()}/hr`],
            ['Avg. dwell', `${hub.dwell} min`]
          ])
      ) +
        card(
          'Sensor array',
          rows([
            ['Status', sensors.status],
            ['Coverage', `${sensors.coverage}%`],
            ['Active nodes', `${sensors.active_nodes}/${sensors.total_nodes}`],
            ['Latency', `${sensors.latency} ms`]
          ])
        )
    );
  },

  LiDAR: async () => {
    const l = await get('/api/lidar');
    return page(
      'LiDAR Vision (live)',
      renderLidarRadar(l.density),
      card(
        'Sensor status',
        rows([
          ['Status', l.status],
          ['Coverage', `${l.coverage}%`],
          ['Active nodes', `${l.active_nodes}/${l.total_nodes}`],
          ['Latency', `${l.latency} ms`]
        ])
      ) +
        card(
          'Crowd estimate',
          `<div class="n">${esc(l.estimate)}</div>
           <p class="small" style="margin:6px 0 10px">Density ${l.density}% (${densityLabel(l.density)}), ${esc(l.per_minute)}</p>` +
            rows(l.zones.map((z) => [z.name, z.value]))
        )
    );
  },

  Analytics: async () => {
    const a = await get('/api/analytics');
    const labels = a.trend.map((t) => {
      const d = new Date(t.ts);
      return Number.isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}:00`;
    });
    return page(
      'City Pulse',
      card('Hourly crowd trend', renderLineChart(a.trend.map((t) => t.value), labels, '#3b9cf5', 220)) +
        card(
          'Congestion by mode',
          [
            ['Metro', 44, '#22e0e0'],
            ['Rail', 32, '#3b9cf5'],
            ['Bus', 14, '#fb8c28'],
            ['Foot traffic', 10, '#94a3b8']
          ]
            .map(
              ([k, v, c]) => `<div class="r"><span>${k}</span><b style="color:${c}">${v}%</b></div>
                <div class="bar"><u style="width:${v}%;background:${c}"></u></div>`
            )
            .join('')
        ),
      card(
        'Today',
        rows([
          ['Footfall', `${a.today.footfall.toLocaleString()} (+4.2%)`],
          ['Average density', `${a.today.avg_density}%`],
          ['Peak', `${a.today.peak}%`],
          ['Sensors online', `${a.today.sensors_online}%`]
        ])
      ) +
        card(
          'Distribution',
          `<div class="dist-wrap">${renderDonutChart(a.distribution)}</div>` +
            rows(a.distribution.map((d) => [d.name, `${d.value}%`]))
        )
    );
  },

  Alerts: async () => {
    const alerts = await get('/api/alerts');
    const unreadCount = alerts.filter((a) => !a.read).length;
    const listHtml = alerts.length
      ? alerts
          .map(
            (a) => `<div class="alert-item ${esc(a.type)} ${a.read ? 'is-read' : ''}">
              <div>
                <div class="t">${esc(a.message)}</div>
                <div class="m">${esc(a.location)} &bull; ${esc(a.ago)} ago${a.read ? ' &middot; Read' : ''}</div>
              </div>
              <div class="alert-actions">
                ${
                  a.read
                    ? '<span class="badge-read">Read</span>'
                    : `<button type="button" class="btn-sm" data-read-id="${a.id}" aria-label="Mark alert ${esc(a.message)} as read">Mark read</button>`
                }
              </div>
            </div>`
          )
          .join('')
      : '<div class="c">No alerts right now.</div>';

    const html = page(
      'Alerts',
      listHtml,
      card(
        'Summary',
        `<div class="n" id="unread-count">${unreadCount}</div>
         <p class="small" style="margin-bottom:12px">Unread alert${unreadCount === 1 ? '' : 's'}</p>
         <button type="button" id="mark-all-btn" ${unreadCount === 0 ? 'disabled' : ''}>Mark all as read</button>`
      )
    );

    return {
      html,
      bind: () => {
        document.querySelectorAll('[data-read-id]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const id = btn.getAttribute('data-read-id');
            try {
              await request(`/api/alerts/${id}/read`, { method: 'POST' });
              showToast('Alert marked as read');
              go('Alerts');
            } catch (err) {
              showToast(`Could not update alert: ${err.message}`);
            }
          });
        });

        const markAllBtn = document.getElementById('mark-all-btn');
        if (markAllBtn) {
          markAllBtn.addEventListener('click', async () => {
            try {
              await request('/api/alerts/read-all', { method: 'POST' });
              showToast('All alerts marked as read');
              go('Alerts');
            } catch (err) {
              showToast(`Could not mark alerts read: ${err.message}`);
            }
          });
        }
      }
    };
  },

  About: async () =>
    page(
      'Sense the city. Predict the crowd. Move smarter.',
      `<img class="hero-img" src="/assets/hero.jpg" alt="Aerial night view of Kolkata transit network">` +
        card(
          'Platform overview',
          `<p>CrowdFlow monitors six major Kolkata transit hubs in real time, forecasts surge density up to 60 minutes ahead, and highlights lower-congestion routes for commuters and operators.</p>`
        ),
      card(
        'Coverage',
        rows([
          ['Transit hubs', '6 major stations'],
          ['Forecast window', 'Up to +60 min'],
          ['Sensor nodes', '18 per hub'],
          ['Update stream', 'Every 3 seconds']
        ])
      )
    )
};

async function go(pageName) {
  if (!VIEWS[pageName]) return;
  state.currentPage = pageName;
  navEl.querySelectorAll('button').forEach((b) => {
    const active = b.textContent === pageName;
    b.classList.toggle('on', active);
    if (active) {
      b.setAttribute('aria-current', 'page');
    } else {
      b.removeAttribute('aria-current');
    }
  });
  mainEl.innerHTML = '<div class="c small">Loading&hellip;</div>';
  try {
    const result = await VIEWS[pageName]();
    if (state.currentPage !== pageName) return;
    if (typeof result === 'string') {
      mainEl.innerHTML = result;
    } else {
      mainEl.innerHTML = result.html;
      if (result.bind) result.bind();
    }
    mainEl.querySelectorAll('[data-go]').forEach((btn) => {
      btn.addEventListener('click', () => go(btn.getAttribute('data-go')));
    });
    updateWsIndicator();
  } catch (err) {
    mainEl.innerHTML = `<div class="c">Unable to load ${esc(pageName)}: ${esc(err.message)}</div>`;
  }
  window.scrollTo(0, 0);
}

for (const pageName of PAGES) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = pageName;
  btn.addEventListener('click', () => go(pageName));
  navEl.append(btn);
}

const brand = navEl.querySelector('[data-nav]');
if (brand) {
  brand.addEventListener('click', (e) => {
    e.preventDefault();
    go('Home');
  });
}

function connectWS() {
  const wsProto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${wsProto}//${location.host}/`);
  ws.addEventListener('open', () => {
    state.wsConnected = true;
    updateWsIndicator();
  });
  ws.addEventListener('message', (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'crowd_update' && Array.isArray(msg.hubs)) {
        applyLiveUpdate(msg.hubs);
      }
    } catch {
      // ignore malformed messages
    }
  });
  ws.addEventListener('close', () => {
    state.wsConnected = false;
    updateWsIndicator();
    setTimeout(connectWS, 2000);
  });
  ws.addEventListener('error', () => {
    ws.close();
  });
}

connectWS();
go('Home');
