/* =========================================================
   utils.js – small reusable helpers
   (statistics, dates, building tables/KPI tiles, charts)
   Nothing in here knows about tabs; app.js uses these tools.
   ========================================================= */

/* ---------- Colour palette (keep in sync with css/style.css) ---------- */
const COLORS = {
  navy:  '#1F3A5F',
  blue:  '#2E6DA4',
  teal:  '#34A853',  // green (good)
  yellow:'#E3C53E',  // yellow (watch)
  amber: '#F28C28',  // orange (warning)
  red:   '#E0395A',  // red (bad / bugs)
  slate: '#5B6B7F',
  light: '#9DB4CC',
  ink:   '#000000',  // black: the ✕ of excluded points
  box:   '#E4E8EE',  // grey total boxes above bars
  boxLine: '#C9D1DB'
};

/* ---------- Statistics ---------- */

function sum(values) {
  return values.reduce((total, v) => total + v, 0);
}

function mean(values) {
  return values.length ? sum(values) / values.length : 0;
}

function median(values) {
  return percentile(values, 50);
}

/**
 * Percentile using the "nearest rank" method – the standard in flow metrics.
 * Example: percentile(cycleTimes, 85) = "85% of items finished in this many days or fewer".
 */
function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(Math.max(rank, 1), sorted.length) - 1];
}

/** Pearson correlation: -1 (opposite) … 0 (no relation) … +1 (move together). */
function pearson(xs, ys) {
  const n = xs.length;
  if (n < 2) return 0;
  const mx = mean(xs), my = mean(ys);
  let top = 0, sx = 0, sy = 0;
  for (let i = 0; i < n; i++) {
    top += (xs[i] - mx) * (ys[i] - my);
    sx  += (xs[i] - mx) ** 2;
    sy  += (ys[i] - my) ** 2;
  }
  return sx && sy ? top / Math.sqrt(sx * sy) : 0;
}

/** Turn a correlation number into plain words. */
function describeCorrelation(r) {
  const a = Math.abs(r);
  const strength = a < 0.1 ? 'no' : a < 0.3 ? 'a weak' : a < 0.5 ? 'a moderate' : 'a strong';
  const direction = a < 0.1 ? '' : r > 0 ? ' positive' : ' negative';
  return `${strength}${direction} relationship`;
}

/** Round to a fixed number of decimals (default 1). */
function round(value, decimals = 1) {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

/** Group an array into an object: { key: [items…] }. */
function groupBy(items, keyFn) {
  const groups = {};
  items.forEach(item => {
    const key = keyFn(item);
    (groups[key] = groups[key] || []).push(item);
  });
  return groups;
}

/* ---------- Dates ---------- */
/* All dates are kept in UTC so time zones never shift a day. */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Excel stores dates as "days since 1899-12-30". Convert to a JS Date. */
function excelSerialToDate(serial) {
  return new Date(Math.round((serial - 25569) * DAY_MS));
}

/** Format a Date as e.g. "12 Jan 2026". */
function formatDate(date) {
  if (!date) return '';
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** Short form for chart axes, e.g. "12 Jan". */
function formatShortDate(date) {
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });
}

function addDays(date, days) {
  return new Date(date.getTime() + days * DAY_MS);
}

/* ---------- Building HTML safely ---------- */
/* We always use textContent (never innerHTML with data) so that
   text inside the Excel file can never run as code. */

/** Create an element: el('td', 'num', '42') -> <td class="num">42</td> */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

/**
 * Fill a container with KPI tiles.
 * tiles = [{ label, value, hint, color, help }]
 *   color: '' (blue, neutral), 'teal' (green, good), 'amber' (orange, warning), 'yellow', 'red' (bad)
 *   help:  optional text shown when hovering the "?" in the corner
 */
/**
 * Tiles in rows with a small title each (like the Data tab): rows = [{ title, tiles, collapsible, note }].
 * A "collapsible" row is folded by default (click its title to open it); open rows stay open after a redraw.
 */
function renderKpiRows(containerId, rows) {
  const box = document.getElementById(containerId);
  const key = row => containerId + '-' + row.title.replace(/\W+/g, '');
  const wasOpen = new Set([...box.querySelectorAll('details[open]')].map(d => d.dataset.key));
  box.replaceChildren(...rows.map(row => {
    const grid = el('div', 'kpis sum-row');
    grid.id = key(row);
    if (!row.collapsible) {
      const wrap = el('div', 'sum-group');
      wrap.append(el('div', 'sum-title', row.title), grid);
      return wrap;
    }
    const wrap = el('details', 'sum-group fold');
    wrap.dataset.key = key(row);
    wrap.open = wasOpen.has(key(row));
    wrap.append(el('summary', 'sum-title', row.title + (row.note ? ' · ' + row.note : '')), grid);
    return wrap;
  }));
  rows.forEach(row => renderKpis(key(row), row.tiles));
}

/* Tile colours always mean the same thing:
   blue (no colour) = just information, green = good, yellow/orange = worth a look, red = a problem. */

/** % time Blocked: < 5% green (incidents), 5–15% yellow (look at the causes), > 15% red (systemic problem). */
function blockedColor(pct) { return pct === null || pct === undefined ? '' : pct < 5 ? 'teal' : pct <= 15 ? 'yellow' : 'red'; }

/** Flow efficiency: > 40% green, 15–40% yellow, < 15% red. */
function flowColor(pct) { return pct === null || pct === undefined ? '' : pct > 40 ? 'teal' : pct >= 15 ? 'yellow' : 'red'; }

function renderKpis(containerId, tiles) {
  const box = document.getElementById(containerId);
  box.replaceChildren();
  tiles.forEach(t => {
    const tile = el('div', 'kpi ' + (t.color || '') + (t.onClick ? ' clickable' : '') + (t.active ? ' active' : ''));
    if (t.onClick) { tile.addEventListener('click', t.onClick); tile.title = t.clickTitle || ''; }
    if (t.help) { const q = el('span', 'help', '?'); q.title = t.help; tile.append(q); }
    tile.append(el('div', 'label', t.label), el('div', 'value', t.value));
    if (t.hint) tile.append(el('div', 'hint', t.hint));
    box.append(tile);
  });
}

/**
 * Fill a <table> with data.
 * columns = [{ label, value: row => …, num: true/false, render: row => Node (optional) }]
 * Clicking a header sorts by that column (click again to reverse).
 */
function renderTable(tableId, columns, rows) {
  const table = document.getElementById(tableId);
  let sortIndex = -1, sortAsc = true;

  function draw() {
    let data = rows;
    if (sortIndex >= 0) {
      const get = columns[sortIndex].sortValue || columns[sortIndex].value;
      data = [...rows].sort((a, b) => {
        const va = get(a), vb = get(b);
        const cmp = (va ?? '') > (vb ?? '') ? 1 : (va ?? '') < (vb ?? '') ? -1 : 0;
        return sortAsc ? cmp : -cmp;
      });
    }

    const thead = el('thead');
    const headRow = el('tr');
    columns.forEach((col, i) => {
      const arrow = i === sortIndex ? (sortAsc ? ' ▲' : ' ▼') : '';
      const th = el('th', col.num ? 'num' : '', col.label + arrow);
      th.addEventListener('click', () => {
        sortAsc = sortIndex === i ? !sortAsc : true;
        sortIndex = i;
        draw();
      });
      headRow.append(th);
    });
    thead.append(headRow);

    const tbody = el('tbody');
    data.forEach(row => {
      const tr = el('tr');
      columns.forEach(col => {
        const td = el('td', col.num ? 'num' : '');
        if (col.render) td.append(col.render(row));
        else td.textContent = col.value(row) ?? '';
        tr.append(td);
      });
      tbody.append(tr);
    });
    if (!data.length) {
      const tr = el('tr');
      const td = el('td', 'muted', 'No rows to show');
      td.colSpan = columns.length;
      tr.append(td);
      tbody.append(tr);
    }

    table.replaceChildren(thead, tbody);
  }

  draw();
}

/** Display name of an item type: "US" -> "PBI", "Defect" -> "Bug". */
function typeName(type) {
  return type === 'US' ? 'PBI' : type === 'Defect' ? 'Bug' : type;
}

/** Coloured label for an item type. */
function typeTag(type) {
  return el('span', 'tag ' + type, typeName(type));
}

/* ---------- Charts (Chart.js) ---------- */

// Default look for every chart.
Chart.defaults.font.family = '"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
Chart.defaults.color = COLORS.slate;
Chart.defaults.maintainAspectRatio = false;
Chart.defaults.plugins.legend.labels.boxWidth = 12;
// Keep legend entries in the order the datasets are listed (even when a line is drawn on top).
Chart.defaults.plugins.legend.labels.sort = (a, b) => a.datasetIndex - b.datasetIndex;

/* ---------- Light / dark view ----------
   The page colours live in css/style.css (":root" and ":root[data-theme=dark]").
   Charts are drawn on a canvas, so their text, grid and helper colours are switched here.
   Only the word "light" or "dark" is saved in the browser (localStorage) – no project data. */
const CHART_THEMES = {
  light: { navy: '#1F3A5F', slate: '#5B6B7F', ink: '#000000', box: '#E4E8EE', boxLine: '#C9D1DB', grid: 'rgba(0, 0, 0, .1)' },
  dark:  { navy: '#C9D7E8', slate: '#9AA9BA', ink: '#FFFFFF', box: '#2A3646', boxLine: '#46566B', grid: 'rgba(255, 255, 255, .12)' }
};

function applyTheme(theme) {
  const t = CHART_THEMES[theme] ? theme : 'light';
  const c = CHART_THEMES[t];
  document.documentElement.dataset.theme = t;
  Object.assign(COLORS, { navy: c.navy, slate: c.slate, ink: c.ink, box: c.box, boxLine: c.boxLine });
  Chart.defaults.color = c.slate;
  Chart.defaults.borderColor = c.grid;
  const button = document.getElementById('themeToggle');
  if (button) button.textContent = t === 'dark' ? '☀️ Light view' : '🌙 Dark view';
  try { localStorage.setItem('dashboardTheme', t); } catch (e) { /* private mode – just don't remember */ }
}

let savedTheme = 'light';
try { savedTheme = localStorage.getItem('dashboardTheme') || 'light'; } catch (e) { /* ignore */ }
applyTheme(savedTheme);

// Remember every chart so we can delete it before drawing a new one
// on the same canvas (Chart.js requires this).
const chartRegistry = {};

/**
 * Bar charts: make the value axis a bit taller than the highest bar,
 * so no bar touches the top of the chart. Skipped when a chart already sets its own max or grace.
 */
function addBarHeadroom(config) {
  const datasets = (config.data && config.data.datasets) || [];
  const hasBars = config.type === 'bar' || datasets.some(d => d && d.type === 'bar');
  if (!hasBars) return;
  config.options = config.options || {};
  config.options.scales = config.options.scales || {};
  const axis = config.options.indexAxis === 'y' ? 'x' : 'y';
  const scale = config.options.scales[axis] = config.options.scales[axis] || {};
  if (scale.max === undefined && scale.grace === undefined) scale.grace = '10%';
}

/** Draw (or redraw) a chart on the canvas with the given id. */
function drawChart(canvasId, config) {
  addBarHeadroom(config);
  if (chartRegistry[canvasId]) chartRegistry[canvasId].destroy();
  chartRegistry[canvasId] = new Chart(document.getElementById(canvasId), config);
}

/**
 * Chart.js plugin that draws "brackets" under the x-axis labels,
 * grouping neighbouring bars – e.g. two weeks that form one iteration:
 *
 *    Week 3   Week 4
 *   └────────────────┘
 *      Iteration 2
 *
 * Usage in a chart config:
 *   plugins: [iterationBrackets],
 *   options: { plugins: { iterationBrackets: { groups: [{ label, from, to }] } } }
 * where "from"/"to" are the positions (0, 1, 2 …) of the first/last bar in the group.
 */
const iterationBrackets = {
  id: 'iterationBrackets',
  afterDraw(chart, args, options) {
    const groups = (options && options.groups) || [];
    const x = chart.scales.x;
    if (!groups.length || !x) return;

    const ctx = chart.ctx;
    const halfBar = x.width / chart.data.labels.length / 2; // half the width of one week
    const top = x.bottom + 4;                               // just below the week labels
    const tick = 6;                                         // height of the bracket ends

    ctx.save();
    ctx.strokeStyle = COLORS.slate;
    ctx.fillStyle = COLORS.navy;
    ctx.lineWidth = 1.5;
    ctx.font = '600 12px ' + Chart.defaults.font.family;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    groups.forEach(g => {
      const left  = x.getPixelForValue(g.from) - halfBar + 4;
      const right = x.getPixelForValue(g.to) + halfBar - 4;
      ctx.beginPath();
      ctx.moveTo(left, top);
      ctx.lineTo(left, top + tick);
      ctx.lineTo(right, top + tick);
      ctx.lineTo(right, top);
      ctx.stroke();
      ctx.fillText(g.label, (left + right) / 2, top + tick + 4);
    });
    ctx.restore();
  }
};

/**
 * Chart.js plugin that writes the TOTAL of each (stacked) column above it,
 * inside a small grey box:   ┌───┐
 *                            │ 4 │
 *                            └───┘
 *                            █████
 * Only visible bar series are counted (lines such as "Average" are ignored),
 * so the number follows the legend and the filters.
 * Usage: plugins: [barTotals]  (add y-axis "grace" so the box fits)
 */
const barTotals = {
  id: 'barTotals',
  afterDatasetsDraw(chart) {
    const yScale = chart.scales.y;
    const count = chart.data.labels.length;
    const ctx = chart.ctx;

    ctx.save();
    ctx.font = '600 11px ' + Chart.defaults.font.family;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let index = 0; index < count; index++) {
      let total = 0, top = yScale.getPixelForValue(0), x = null;

      chart.data.datasets.forEach((dataset, d) => {
        const isBar = !dataset.type || dataset.type === 'bar';
        if (!isBar || !chart.isDatasetVisible(d)) return;
        const bar = chart.getDatasetMeta(d).data[index];
        if (!bar) return;
        total += Number(dataset.data[index]) || 0;
        x = bar.x;
        top = Math.min(top, bar.y);
      });
      if (x === null) continue;

      // Grey box with the number, a few pixels above the column
      const text = String(total);
      const width = Math.max(ctx.measureText(text).width + 10, 20);
      const height = 18;
      const boxTop = top - height - 4;
      ctx.fillStyle = COLORS.box;
      ctx.strokeStyle = COLORS.boxLine;
      ctx.beginPath();
      ctx.roundRect(x - width / 2, boxTop, width, height, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = COLORS.navy;
      ctx.fillText(text, x, boxTop + height / 2 + 0.5);
    }
    ctx.restore();
  }
};

/**
 * Chart.js plugin that writes the VALUE of every single bar above it, in the same
 * small grey box as barTotals. Use it for bars side by side (not stacked),
 * e.g. "Average" and "Median" per iteration. Empty bars (null) get no box.
 * Usage: plugins: [barValues]
 */
const barValues = {
  id: 'barValues',
  afterDatasetsDraw(chart) {
    const ctx = chart.ctx;
    ctx.save();
    ctx.font = '600 11px ' + Chart.defaults.font.family;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    chart.data.datasets.forEach((dataset, d) => {
      const isBar = !dataset.type || dataset.type === 'bar';
      if (!isBar || !chart.isDatasetVisible(d)) return;
      chart.getDatasetMeta(d).data.forEach((bar, index) => {
        const value = dataset.data[index];
        if (value === null || value === undefined) return;
        const text = String(value);
        const width = Math.max(ctx.measureText(text).width + 10, 20);
        const height = 18;
        const boxTop = bar.y - height - 4;
        ctx.fillStyle = COLORS.box;
        ctx.strokeStyle = COLORS.boxLine;
        ctx.beginPath();
        ctx.roundRect(bar.x - width / 2, boxTop, width, height, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = COLORS.navy;
        ctx.fillText(text, bar.x, boxTop + height / 2 + 0.5);
      });
    });
    ctx.restore();
  }
};

/**
 * Chart.js plugin that paints coloured horizontal bands behind a chart,
 * e.g. the cycle-time zones below/between/above the percentiles.
 * Usage: plugins: [yBands], options: { plugins: { yBands: { bands: [{ from, to, color }] } } }
 * ("to: null" = up to the top of the chart).
 */
const yBands = {
  id: 'yBands',
  beforeDatasetsDraw(chart, args, options) {
    const bands = (options && options.bands) || [];
    const y = chart.scales.y, area = chart.chartArea;
    if (!bands.length || !y) return;
    const ctx = chart.ctx;
    ctx.save();
    bands.forEach(b => {
      const top = b.to === null ? area.top : Math.max(area.top, y.getPixelForValue(b.to));
      const bottom = Math.min(area.bottom, y.getPixelForValue(b.from));
      if (bottom <= top) return;
      ctx.fillStyle = b.color;
      ctx.fillRect(area.left, top, area.right - area.left, bottom - top);
    });
    ctx.restore();
  }
};

/** Horizontal reference line (e.g. average or percentile) for bar/line charts. */
function referenceLine(label, value, length, color) {
  return {
    type: 'line',
    label: label,
    data: Array(length).fill(value),
    borderColor: color,
    borderDash: [6, 4],
    borderWidth: 2,
    pointRadius: 0,
    fill: false,
    order: -1 // draw on top of the bars
  };
}

/**
 * Count how often each whole number appears – used for histograms.
 * Returns { labels: [min..max], counts: [...] }
 */
function histogram(values) {
  if (!values.length) return { labels: [], counts: [] };
  let min = Infinity, max = -Infinity; // a loop, because Math.min(...values) fails for very long lists
  values.forEach(v => { if (v < min) min = v; if (v > max) max = v; });
  const labels = [], counts = [];
  for (let v = min; v <= max; v++) { labels.push(v); counts.push(0); }
  values.forEach(v => counts[v - min]++);
  return { labels, counts };
}

/**
 * Group values into ranges (bins) of a fixed width – used for cycle-time histograms.
 * Example with width 5: "1–5", "6–10", …
 */
function binnedHistogram(values, width) {
  if (!values.length) return { labels: [], counts: [] };
  const max = Math.max(...values);
  const labels = [], counts = [];
  for (let start = 1; start <= max; start += width) {
    labels.push(`${start}–${start + width - 1}`);
    counts.push(values.filter(v => v >= start && v < start + width).length);
  }
  return { labels, counts };
}
