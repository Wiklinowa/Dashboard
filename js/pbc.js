/* =========================================================
   TAB: PBC – Process Behaviour Charts (XmR charts)
   ---------------------------------------------------------
   Two sub-tabs, each with an X chart and an mR chart:
     • Throughput  – one value per week (items closed that week)
     • Cycle Time  – one value per finished item (days), in close order

   How the lines are calculated (Donald Wheeler's XmR method):
     mR        = |value − previous value|          (moving range)
     Average   = average of all values             (centre line, X̄)
     mR̄        = average of all moving ranges
     σ (sigma) = mR̄ / 1.128                        (estimated spread)
     UNPL      = X̄ + 2.66 × mR̄  (= X̄ + 3σ)         Upper Natural Process Limit
     LNPL      = X̄ − 2.66 × mR̄  (= X̄ − 3σ)         Lower Natural Process Limit
     URL       = 3.268 × mR̄                        Upper Range Limit (mR chart)
   Throughput and cycle time can never be below 0, so lower lines are shown as 0
   when the formula gives a negative number.

   Signals (Western Electric rules, based on Walter Shewhart's work):
     1. One point outside the natural process limits
     2. 2 of 3 points in a row beyond 2σ, on the same side
     3. 4 of 5 points in a row beyond 1σ, on the same side
     4. 8 points in a row on the same side of the average
   ========================================================= */

// Filter bars of the two sub-tabs: "pt" = PBC Throughput, "pc" = PBC Cycle Time.
wireFilterBar('pt', () => renderPbc());
wireFilterBar('pc', () => renderPbc());

// Which sub-tab is shown ("pt" or "pc").
let pbcView = 'pt';
document.querySelectorAll('.subtab[data-pbc]').forEach(button => {
  button.addEventListener('click', () => {
    pbcView = button.dataset.pbc;
    renderPbc();
  });
});

/** Draw the PBC tab (only the visible sub-tab, so charts get the right size). */
function renderPbc() {
  document.querySelectorAll('.subtab[data-pbc]').forEach(b => b.classList.toggle('active', b.dataset.pbc === pbcView));
  document.querySelectorAll('#tab-pbc .subpanel').forEach(p => p.classList.toggle('active', p.id === 'pbc-' + pbcView));
  if (pbcView === 'pt') renderPbcThroughput();
  else renderPbcCycleTime();
}

function renderPbcThroughput() {
  const { weeks, items } = filterBarSelection('pt');
  // One value per week – weeks with nothing closed count as 0.
  const series = weeks.map(w => ({
    label: w.name,
    value: items.filter(i => i.week === w.name).length,
    hint: formatDate(w.start)
  }));
  renderPbcView('pt', series, {
    unit: '', unitName: 'items', what: 'week', whatPlural: 'weeks',
    highMeans: 'more items were delivered than the process normally delivers',
    lowMeans: 'fewer items were delivered than the process normally delivers',
    brackets: iterationGroups(weeks),
    yTitle: 'Items closed per week'
  });
}

function renderPbcCycleTime() {
  const { items } = filterBarSelection('pc');
  // One value per finished item, in the order they were closed.
  const done = items
    .filter(i => i.ct !== null && i.close)
    .sort((a, b) => a.close - b.close || String(a.id).localeCompare(String(b.id), undefined, { numeric: true }));
  const series = done.map(i => ({
    label: '#' + i.id,
    value: i.ct,
    hint: (i.type === 'US' ? 'User Story' : i.type) + ', closed ' + formatDate(i.close)
  }));
  renderPbcView('pc', series, {
    unit: ' d', unitName: 'days', what: 'item', whatPlural: 'items',
    highMeans: 'these items took unusually long – slower than the process normally works',
    lowMeans: 'these items were finished unusually fast – quicker than the process normally works',
    brackets: null,
    yTitle: 'Cycle time (days)'
  });
}

/** All the XmR numbers for a list of values. */
function xmrStats(values) {
  const ranges = values.slice(1).map((v, i) => Math.abs(v - values[i]));
  const average = mean(values);
  const mrAverage = mean(ranges);
  const sigma = mrAverage / 1.128;
  return {
    ranges, average, mrAverage, sigma,
    unpl: average + 3 * sigma,          // = average + 2.66 × mR̄
    lnpl: average - 3 * sigma,
    url:  3.268 * mrAverage
  };
}

/**
 * Draw one PBC sub-tab: KPI tiles, X chart, mR chart and the four signal cards.
 * series = [{ label, value, hint }] in time order.
 */
function renderPbcView(prefix, series, opts) {
  const values = series.map(s => s.value);

  // An XmR chart needs at least 2 values (otherwise there is no moving range).
  if (values.length < 2) {
    renderKpis(prefix + 'Kpis', [{ label: 'Not enough data', value: '–', hint: `at least 2 ${opts.whatPlural} are needed – widen the filters`, color: 'amber' }]);
    [prefix + 'XChart', prefix + 'MrChart'].forEach(id => drawChart(id, { type: 'bar', data: { labels: [], datasets: [] } }));
    document.getElementById(prefix + 'Signals').replaceChildren();
    return;
  }

  const st = xmrStats(values);
  const atLeast0 = v => Math.max(0, v); // throughput and cycle time cannot be negative
  const fmt = v => round(v, 1) + opts.unit;
  const lowHint = v => v < 0 ? `formula gives ${round(v, 1)} → 0` : '';

  renderKpis(prefix + 'Kpis', [
    { label: 'UNPL',     value: fmt(st.unpl), hint: 'upper limit (+3σ)', color: 'red' },
    { label: 'LNPL',     value: fmt(atLeast0(st.lnpl)), hint: lowHint(st.lnpl) || 'lower limit (−3σ)', color: 'red' },
    { label: '+2 sigma', value: fmt(st.average + 2 * st.sigma), color: 'amber' },
    { label: '+1 sigma', value: fmt(st.average + st.sigma), color: 'teal' },
    { label: '−1 sigma', value: fmt(atLeast0(st.average - st.sigma)), hint: lowHint(st.average - st.sigma), color: 'teal' },
    { label: '−2 sigma', value: fmt(atLeast0(st.average - 2 * st.sigma)), hint: lowHint(st.average - 2 * st.sigma), color: 'amber' },
    { label: 'Average',  value: fmt(st.average), hint: `of ${values.length} ${opts.whatPlural}` },
    { label: 'Average mR', value: fmt(st.mrAverage), hint: 'URL = ' + fmt(st.url) }
  ]);

  const signals = findSignals(values, st);

  // Colour of each point: red = outside the limits, amber = part of another signal, blue = normal.
  const rule1Points = new Set(signals[0].flatMap(e => e.points));
  const otherPoints = new Set(signals.slice(1).flatMap(s => s.flatMap(e => e.points)));
  const pointColor = values.map((v, i) => rule1Points.has(i) ? COLORS.red : otherPoints.has(i) ? COLORS.amber : COLORS.blue);
  const big = values.map((v, i) => rule1Points.has(i) || otherPoints.has(i) ? 6 : 4);

  const labels = series.map(s => s.label);
  const flat = (value, label, color, dash, width = 2) => ({
    type: 'line', label, data: labels.map(() => round(value, 2)),
    borderColor: color, borderDash: dash, borderWidth: width, pointRadius: 0, pointHoverRadius: 0, fill: false
  });

  // Shared options for both charts.
  const useBrackets = !!opts.brackets;
  const baseOptions = (yTitle, yMax) => ({
    animation: false,
    layout: useBrackets ? { padding: { bottom: 34 } } : {},
    interaction: { mode: 'index', intersect: false },
    scales: {
      x: { offset: true, ticks: useBrackets ? { maxRotation: 0, autoSkip: false } : { autoSkip: true, maxRotation: 0 } },
      y: { min: 0, suggestedMax: yMax, title: { display: true, text: yTitle } }
    },
    plugins: {
      legend: { labels: { filter: item => item.text !== '' } }, // hide the duplicate "lower" lines
      tooltip: {
        filter: item => item.datasetIndex === 0,                 // only the data series
        callbacks: { afterLabel: ctx => series[ctx.dataIndex].hint }
      },
      iterationBrackets: { groups: opts.brackets || [] }
    }
  });

  // X chart (the Process Behaviour Chart itself)
  drawChart(prefix + 'XChart', {
    type: 'line',
    plugins: [iterationBrackets],
    data: {
      labels,
      datasets: [
        { label: opts.yTitle, data: values, borderColor: COLORS.blue, borderWidth: 2,
          pointBackgroundColor: pointColor, pointBorderColor: pointColor, pointRadius: big, pointHoverRadius: 7, tension: 0 },
        flat(st.average, 'Average', COLORS.navy, [], 2),
        flat(st.unpl, 'UNPL / LNPL', COLORS.red, [], 2),
        flat(st.lnpl, '', COLORS.red, [], 2),
        flat(st.average + 2 * st.sigma, '±2σ', COLORS.amber, [6, 4], 1.5),
        flat(st.average - 2 * st.sigma, '', COLORS.amber, [6, 4], 1.5),
        flat(st.average + st.sigma, '±1σ', COLORS.teal, [2, 4], 1.5),
        flat(st.average - st.sigma, '', COLORS.teal, [2, 4], 1.5)
      ]
    },
    options: baseOptions(opts.yTitle, Math.ceil(Math.max(st.unpl, ...values) * 1.05))
  });

  // mR chart (first value has no moving range)
  const ranges = [null, ...st.ranges];
  const rangeColor = ranges.map(r => r !== null && r > st.url ? COLORS.red : COLORS.blue);
  drawChart(prefix + 'MrChart', {
    type: 'line',
    plugins: [iterationBrackets],
    data: {
      labels,
      datasets: [
        { label: 'Moving range', data: ranges, borderColor: COLORS.light, borderWidth: 2,
          pointBackgroundColor: rangeColor, pointBorderColor: rangeColor, pointRadius: 4, pointHoverRadius: 6, spanGaps: false },
        flat(st.mrAverage, 'Average mR', COLORS.navy, [], 2),
        flat(st.url, 'URL', COLORS.red, [], 2)
      ]
    },
    options: baseOptions('Moving range (' + opts.unitName + ')', Math.ceil(Math.max(st.url, ...st.ranges) * 1.05))
  });

  renderSignalCards(prefix + 'Signals', signals, series, st, opts);
}

/* ---------- Finding the four signals ---------- */

/**
 * Returns 4 lists (one per rule) of "episodes".
 * Each episode = { side: 'above' | 'below', from, to, points: [positions of the points involved] }.
 */
function findSignals(values, st) {
  const side = (v, distance) =>   // is v beyond "average ± distance"?
    v > st.average + distance ? 'above' : v < st.average - distance ? 'below' : null;

  // Rule 1: any single point outside UNPL / LNPL.
  const rule1 = [];
  values.forEach((v, i) => {
    const s = side(v, 3 * st.sigma);
    if (s) rule1.push({ side: s, from: i, to: i, points: [i] });
  });

  return [
    rule1,
    windowRule(values, 3, 2, v => side(v, 2 * st.sigma)), // Rule 2: 2 of 3 beyond 2σ
    windowRule(values, 5, 4, v => side(v, st.sigma)),     // Rule 3: 4 of 5 beyond 1σ
    runRule(values, 8, v => side(v, 0))                   // Rule 4: 8 in a row on one side
  ];
}

/**
 * "need of size in a row" rules (2 of 3, 4 of 5): slide a window over the values;
 * overlapping windows that fire on the same side are joined into one episode.
 */
function windowRule(values, size, need, sideOf) {
  const episodes = [];
  for (let start = 0; start + size <= values.length; start++) {
    ['above', 'below'].forEach(s => {
      const hits = [];
      for (let i = start; i < start + size; i++) if (sideOf(values[i]) === s) hits.push(i);
      if (hits.length < need) return;
      const last = episodes.find(e => e.side === s && e.windowEnd >= start);
      if (last) {
        hits.forEach(i => { if (!last.points.includes(i)) last.points.push(i); });
        last.to = Math.max(last.to, hits[hits.length - 1]);
        last.windowEnd = start + size - 1;
      } else {
        episodes.push({ side: s, from: hits[0], to: hits[hits.length - 1], points: hits, windowEnd: start + size - 1 });
      }
    });
  }
  episodes.forEach(e => e.points.sort((a, b) => a - b));
  return episodes.sort((a, b) => a.from - b.from);
}

/** "length points in a row on the same side of the average". A point exactly on the average breaks the run. */
function runRule(values, length, sideOf) {
  const episodes = [];
  let runStart = 0;
  for (let i = 1; i <= values.length; i++) {
    const s = sideOf(values[runStart]);
    if (i < values.length && s && sideOf(values[i]) === s) continue;
    if (s && i - runStart >= length) {
      episodes.push({ side: s, from: runStart, to: i - 1, points: values.slice(runStart, i).map((v, k) => runStart + k) });
    }
    runStart = i;
  }
  return episodes;
}

/* ---------- Signal cards ---------- */

const SIGNAL_RULES = [
  { title: 'Signal 1 – Point outside the limits',
    rule: 'One single point above the UNPL or below the LNPL (more than 3σ from the average).',
    line: 'the natural process limits' },
  { title: 'Signal 2 – 2 of 3 beyond 2σ',
    rule: 'Two out of three points in a row are beyond +2σ or −2σ, on the same side of the average.',
    line: '2σ' },
  { title: 'Signal 3 – 4 of 5 beyond 1σ',
    rule: 'Four out of five points in a row are beyond +1σ or −1σ, on the same side of the average.',
    line: '1σ' },
  { title: 'Signal 4 – Run of 8',
    rule: 'Eight or more points in a row on the same side of the average (all above or all below).',
    line: 'the average' }
];

function renderSignalCards(containerId, signals, series, st, opts) {
  const container = document.getElementById(containerId);
  const name = i => series[i].label;
  const val = i => series[i].value + opts.unit;

  const cards = SIGNAL_RULES.map((rule, r) => {
    const episodes = signals[r];
    const card = el('div', 'card signal' + (episodes.length ? ' found' : ''));
    card.append(el('h3', '', rule.title), el('p', 'rule', rule.rule));
    card.append(el('span', 'status', episodes.length
      ? `⚠ Signal detected (${episodes.length}×)`
      : '✓ No signal'));

    if (!episodes.length) {
      card.append(el('p', 'meaning muted', 'Nothing unusual for this rule – the variation is routine (common cause).'));
      return card;
    }

    const list = el('ul');
    episodes.forEach(e => {
      const where = e.side === 'above' ? 'above' : 'below';
      let text;
      if (r === 0) {
        const limit = e.side === 'above' ? 'UNPL (' + round(st.unpl, 1) + opts.unit + ')' : 'LNPL (' + round(st.lnpl, 1) + opts.unit + ')';
        text = `${name(e.from)}: ${val(e.from)} is ${where} the ${limit}.`;
      } else if (r === 3) {
        text = `${name(e.from)} – ${name(e.to)}: ${e.points.length} ${opts.whatPlural} in a row ${where} the average (${round(st.average, 1)}${opts.unit}).`;
      } else {
        const lineValue = round(st.average + (e.side === 'above' ? 1 : -1) * (r === 1 ? 2 : 1) * st.sigma, 1);
        text = `${name(e.from)} – ${name(e.to)}: ${e.points.length} ${opts.whatPlural} ${where} ${e.side === 'above' ? '+' : '−'}${rule.line} (${lineValue}${opts.unit}): ` +
          e.points.map(i => `${name(i)} = ${val(i)}`).join(', ') + '.';
      }
      list.append(el('li', '', text));
    });
    card.append(list);

    const sides = new Set(episodes.map(e => e.side));
    const meaning = [...sides].map(s => (s === 'above' ? 'Above: ' + opts.highMeans : 'Below: ' + opts.lowMeans) + '.').join(' ');
    card.append(el('p', 'meaning', meaning + ' This is unlikely to be chance – look for a specific cause (assignable cause).'));
    return card;
  });

  container.replaceChildren(...cards);
}
