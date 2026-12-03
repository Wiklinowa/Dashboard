/* =========================================================
   app.js – the dashboard itself
   1. Keeps the loaded data in memory (a JavaScript variable only –
      nothing is saved to disk, cookies or browser storage).
   2. Switches between tabs.
   3. Has one "render…" function per tab that draws its KPIs,
      charts and tables.
   ========================================================= */

/* ---------- 1. State (lives only while the page is open) ---------- */
const state = {
  data: null,        // { sheetName, weeks, items } from data.js
  tab: 'data',       // the tab currently shown
  wave: 'ALL',       // global Wave filter
  // Cycle Time: IDs of items left out of the statistics (double-click a dot on the scatterplot).
  // Kept in memory only – loading a file or reloading the page starts fresh.
  ctExcluded: new Set()
};

/** Weeks and items after applying the Wave filter. */
function filtered() {
  const keep = x => state.wave === 'ALL' || x.wave === state.wave;
  return {
    weeks: state.data.weeks.filter(keep),
    items: state.data.items.filter(keep)
  };
}

/**
 * SLE (Service Level Expectation) = 85th percentile of cycle time of ALL items in the file.
 * Filters do not change it, so it is the same number on every tab.
 */
function teamSle() {
  return percentile(state.data.items.map(i => i.ct).filter(v => v !== null && Number.isFinite(v)), 85);
}

/** Distinct iteration numbers (in order) for the given weeks. */
function iterationsOf(weeks) {
  return [...new Set(weeks.map(w => w.iteration))].filter(i => i !== null).sort((a, b) => a - b);
}

/** Distinct wave names (in order of first appearance). */
function wavesOf(weeks) {
  return [...new Set(weeks.map(w => w.wave))];
}

/* ---------- 2. Loading a file ---------- */
const fileInput = document.getElementById('fileInput');
const dropzone  = document.getElementById('dropzone');

fileInput.addEventListener('change', () => {
  if (fileInput.files[0]) loadFile(fileInput.files[0]);
  fileInput.value = ''; // allow choosing the same file again
});

// Drag & drop support
dropzone.addEventListener('dragover', e => { e.preventDefault(); dropzone.classList.add('dragover'); });
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
dropzone.addEventListener('drop', e => {
  e.preventDefault();
  dropzone.classList.remove('dragover');
  if (e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]);
});
// Stop the browser from opening a file dropped outside the drop zone.
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => e.preventDefault());

async function loadFile(file) {
  const msg = document.getElementById('loadMessage');
  msg.className = 'message';
  msg.textContent = 'Reading ' + file.name + '…';
  try {
    state.data = await readExcelFile(file);
    state.ctExcluded.clear();
    // A new file always starts with the newest iteration in the Iteration summary.
    document.getElementById('sumIteration').replaceChildren();
    if (!state.data.items.length) throw new Error('No items (rows with an ID) were found.');

    msg.className = 'message ok';
    msg.textContent = `✓ Loaded ${state.data.items.length} items across ${state.data.weeks.length} weeks from sheet "${state.data.sheetName}"` +
      (state.data.statusLog ? ` and ${state.data.statusLog.length} status entries from "StatusLog".` : '.');

    const badge = document.getElementById('fileBadge');
    badge.textContent = file.name;
    badge.classList.add('loaded');

    // Fill the Wave filter with the waves found in the file.
    const waveSelect = document.getElementById('waveFilter');
    waveSelect.replaceChildren(el('option', '', 'All waves'));
    waveSelect.firstChild.value = 'ALL';
    wavesOf(state.data.weeks).forEach(w => {
      const opt = el('option', '', w);
      opt.value = w;
      waveSelect.append(opt);
    });
    waveSelect.disabled = false;
    state.wave = 'ALL';

    renderCurrentTab();
  } catch (err) {
    state.data = null;
    msg.className = 'message error';
    msg.textContent = '✗ ' + err.message;
    console.error(err);
  }
}

document.getElementById('waveFilter').addEventListener('change', e => {
  state.wave = e.target.value;
  renderCurrentTab();
});

/* ---------- 3. Tabs ---------- */
document.querySelectorAll('.tab').forEach(button => {
  button.addEventListener('click', () => showTab(button.dataset.tab));
});
document.getElementById('goToData').addEventListener('click', e => {
  e.preventDefault();
  showTab('data');
});

// Light / dark view: switch the colours and redraw the open tab so the charts follow.
document.getElementById('themeToggle').addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  renderCurrentTab();
});

function showTab(name) {
  state.tab = name;
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  renderCurrentTab();
}

/** Which function draws which tab. */
const RENDERERS = {
  data:       renderData,
  throughput: renderThroughput,
  montecarlo: renderMonteCarlo,
  cycletime:  renderCycleTime,
  spct:       renderStoryPoints,
  pbi:        renderPbi,
  bugs:       renderBugs,
  items:      () => renderItemAnalysis(),  // in js/items.js
  pbc:        () => renderPbc()   // in js/pbc.js
};

function renderCurrentTab() {
  const noData = !state.data;
  // Analysis tabs need data; if there is none, show a friendly message instead.
  const showEmpty = noData && state.tab !== 'data';
  document.querySelectorAll('.panel').forEach(p => {
    p.classList.toggle('active', p.id === 'tab-' + state.tab && !showEmpty);
  });
  document.getElementById('emptyState').hidden = !showEmpty;
  if (!noData) RENDERERS[state.tab]();
}

/* =========================================================
   TAB: DATA – summary + searchable table of all items
   ========================================================= */
function renderData() {
  const { weeks, items } = filtered();
  const closes = items.map(i => i.close).filter(Boolean);
  const first = closes.length ? new Date(Math.min(...closes)) : null;
  const last  = closes.length ? new Date(Math.max(...closes)) : null;

  renderKpis('dataKpis', [
    { label: 'Items',   value: items.length },
    { label: 'PBIs', value: items.filter(i => i.type === 'US').length },
    { label: 'Bugs',      value: items.filter(i => i.type === 'Defect').length },
    { label: 'Weeks',        value: weeks.length, hint: `${iterationsOf(weeks).length} iterations · ${wavesOf(weeks).length} waves` },
    { label: 'Period',       value: first ? formatShortDate(first) + ' – ' + formatShortDate(last) : '–', hint: 'first to last close date' }
  ]);

  document.getElementById('dataTableCard').hidden = false;
  drawDataTable();
  renderIterationSummary();
}

/* ---------- Iteration summary (Data tab) ----------
   Key lagging numbers of one iteration, compared with the previous iteration. */
document.getElementById('sumIteration').addEventListener('change', () => renderIterationSummary());

/** All summary numbers for one iteration (null = not available). */
function iterationNumbers(n, weeks, items) {
  const done = items.filter(i => i.iteration === n && i.close);
  const ctOf = list => list.map(i => i.ct).filter(v => v !== null);
  const cts = ctOf(done);
  const usCts = ctOf(done.filter(i => i.type === 'US'));
  const bugCts = ctOf(done.filter(i => i.type === 'Defect'));
  const pct = (list, p) => list.length ? percentile(list, p) : null;
  const weekCount = weeks.filter(w => w.iteration === n).length;
  const sle = teamSle();

  // Blocked % and flow efficiency come from the StatusLog sheet (PBI analysis tab), if there is one.
  let blocked = null, flow = null;
  if (state.data.statusLog && typeof buildItemAnalysis === 'function') {
    const pbis = buildItemAnalysis().pbis.filter(p => p.iteration === n && (state.wave === 'ALL' || p.wave === state.wave));
    const total = sum(pbis.map(p => p.totalDays));
    if (total) {
      blocked = 100 * sum(pbis.map(p => p.blockedDays)) / total;
      flow = 100 * sum(pbis.map(p => p.days['Committed'] + p.days['Testing'])) / total;
    }
  }
  return {
    throughput: done.length,
    perWeek: weekCount ? done.length / weekCount : null,
    stories: done.filter(i => i.type === 'US').length,
    defects: done.filter(i => i.type === 'Defect').length,
    defectShare: done.length ? 100 * done.filter(i => i.type === 'Defect').length / done.length : null,
    p50: pct(cts, 50),       p85: pct(cts, 85),
    usP50: pct(usCts, 50),   usP85: pct(usCts, 85),
    bugP50: pct(bugCts, 50), bugP85: pct(bugCts, 85),
    sleHit: cts.length ? 100 * cts.filter(c => c <= sle).length / cts.length : null,
    blocked, flow
  };
}

// The tiles in three rows: label, how to show the value, and whether a higher number is better
// (higherIsBetter: null = neutral, the tile stays blue and only shows the change).
const days = v => v + ' d';
const SUMMARY_ROWS = [
  { title: 'Delivery', tiles: [
    { key: 'throughput',  label: 'Throughput',         fmt: v => v + ' items',   higherIsBetter: true },
    { key: 'perWeek',     label: 'Items per week',     fmt: v => round(v),       higherIsBetter: true },
    { key: 'stories',     label: 'PBIs',       fmt: v => v,              higherIsBetter: true },
    { key: 'defects',     label: 'Bugs',            fmt: v => v,              higherIsBetter: null },
    { key: 'defectShare', label: 'Bug share',       fmt: v => round(v) + '%', higherIsBetter: false, unit: ' pp' }
  ] },
  { title: 'Cycle time', tiles: [
    { key: 'p50',    label: 'CT 50th – all',          fmt: days, higherIsBetter: false, unit: ' d' },
    { key: 'p85',    label: 'CT 85th – all',          fmt: days, higherIsBetter: false, unit: ' d' },
    { key: 'usP50',  label: 'CT 50th – PBIs', fmt: days, higherIsBetter: false, unit: ' d' },
    { key: 'usP85',  label: 'CT 85th – PBIs', fmt: days, higherIsBetter: false, unit: ' d' },
    { key: 'bugP50', label: 'CT 50th – Bugs',      fmt: days, higherIsBetter: false, unit: ' d' },
    { key: 'bugP85', label: 'CT 85th – Bugs',      fmt: days, higherIsBetter: false, unit: ' d' }
  ] },
  { title: 'Flow', tiles: [
    { key: 'sleHit',  label: 'SLE hit rate',    fmt: v => round(v) + '%', higherIsBetter: true,  unit: ' pp' },
    { key: 'blocked', label: '% time Blocked',  fmt: v => round(v) + '%', higherIsBetter: false, unit: ' pp' },
    { key: 'flow',    label: 'Flow efficiency', fmt: v => round(v) + '%', higherIsBetter: true,  unit: ' pp' }
  ] }
];

function renderIterationSummary() {
  const { weeks, items } = filtered();
  const iterations = iterationsOf(weeks).filter(n => items.some(i => i.iteration === n));
  document.getElementById('sumCard').hidden = !iterations.length;
  if (!iterations.length) return;

  // Default = the latest iteration.
  const select = document.getElementById('sumIteration');
  // (An empty list has value "" – that must not be read as "Iteration 0".)
  const wanted = select.value !== '' && iterations.includes(Number(select.value)) ? select.value : String(iterations[iterations.length - 1]);
  select.replaceChildren(...iterations.map(n => { const o = el('option', '', 'Iteration ' + n); o.value = String(n); return o; }));
  select.value = wanted;

  const n = Number(wanted);
  const index = iterations.indexOf(n);
  const previous = index > 0 ? iterations[index - 1] : null;
  const now = iterationNumbers(n, weeks, items);
  const before = previous !== null ? iterationNumbers(previous, weeks, items) : null;

  const iterWeeks = weeks.filter(w => w.iteration === n);
  document.getElementById('sumInfo').textContent =
    `Iteration ${n}: ${formatDate(iterWeeks[0].start)} – ${formatDate(iterWeeks[iterWeeks.length - 1].end || iterWeeks[iterWeeks.length - 1].start)}` +
    ` (${iterWeeks.length} week${iterWeeks.length === 1 ? '' : 's'}) · SLE = ${teamSle()} days` +
    (previous !== null ? ` · compared with Iteration ${previous}` : ' · first iteration, nothing to compare with');

  // One tile: value, change vs the previous iteration, green = better / red = worse.
  const makeTile = t => {
    const value = now[t.key];
    const tile = el('div', 'kpi');
    tile.append(el('div', 'label', t.label), el('div', 'value', value === null ? '–' : t.fmt(value)));
    const old = before ? before[t.key] : null;
    if (value !== null && old !== null) {
      const diff = round(value - old);
      const better = diff === 0 || t.higherIsBetter === null ? null : (diff > 0) === t.higherIsBetter;
      const text = diff === 0 ? '= no change' : `${diff > 0 ? '↑' : '↓'} ${Math.abs(diff)}${t.unit || ''} (was ${t.fmt(old)})`;
      tile.append(el('div', 'delta ' + (better === null ? 'same' : better ? 'good' : 'bad'), text));
      if (t.key === 'blocked' || t.key === 'flow') { const c = (t.key === 'blocked' ? blockedColor : flowColor)(value); if (c) tile.classList.add(c); }
      else if (better !== null) tile.classList.add(better ? 'teal' : 'red');
    } else {
      if (value !== null && (t.key === 'blocked' || t.key === 'flow')) { const c = (t.key === 'blocked' ? blockedColor : flowColor)(value); if (c) tile.classList.add(c); }
      tile.append(el('div', 'delta same', value === null ? (t.key === 'blocked' || t.key === 'flow' ? 'no StatusLog data for this iteration' : 'no items') : before ? 'no data for the previous iteration' : '\u00a0'));
    }
    return tile;
  };

  // Three rows with a small title each. Blocked / Flow efficiency are shown only when the file has a StatusLog sheet.
  document.getElementById('sumKpis').replaceChildren(...SUMMARY_ROWS.map(row => {
    const tiles = row.tiles.filter(t => (t.key !== 'blocked' && t.key !== 'flow') || state.data.statusLog);
    const grid = el('div', 'kpis sum-row');
    grid.append(...tiles.map(makeTile));
    const wrap = el('div', 'sum-group');
    wrap.append(el('div', 'sum-title', row.title), grid);
    return wrap;
  }));
}

// Re-draw the table when the user types in the search box or changes the type filter.
document.getElementById('tableSearch').addEventListener('input', () => state.data && drawDataTable());
document.getElementById('tableType').addEventListener('change', () => state.data && drawDataTable());

function drawDataTable() {
  const search = document.getElementById('tableSearch').value.trim().toLowerCase();
  const type   = document.getElementById('tableType').value;

  const rows = filtered().items.filter(i =>
    (type === 'ALL' || i.type === type) &&
    (!search || [i.id, i.wave, i.week, i.type, typeName(i.type), 'iteration ' + i.iteration].join(' ').toLowerCase().includes(search))
  );

  renderTable('dataTable', [
    { label: 'ID',          value: r => r.id, num: true, sortValue: r => Number(r.id) },
    { label: 'Type',        value: r => r.type, render: r => typeTag(r.type) },
    { label: 'Wave',        value: r => r.wave },
    { label: 'Iteration',   value: r => r.iteration, num: true },
    { label: 'Week',        value: r => r.week, sortValue: r => r.weekStart },
    { label: 'Open',        value: r => formatDate(r.open),  sortValue: r => r.open },
    { label: 'Close',       value: r => formatDate(r.close), sortValue: r => r.close },
    { label: 'Cycle time (days)', value: r => r.ct, num: true },
    { label: 'Story points',      value: r => r.effort ?? '–', num: true, sortValue: r => r.effort ?? -1 }
  ], rows);
}

/* =========================================================
   TAB: THROUGHPUT – how many items are finished per week
   ========================================================= */

/** For every week: number of items closed, split by type. Weeks with 0 items are included. */
function weeklyThroughput(weeks, items) {
  return weeks.map(w => {
    const inWeek = items.filter(i => i.week === w.name);
    return {
      week:    w,
      total:   inWeek.length,
      us:      inWeek.filter(i => i.type === 'US').length,
      defects: inWeek.filter(i => i.type === 'Defect').length
    };
  });
}

/* ---------- Tab filter bars (Iteration / Week / Type / Effort) ----------
   Throughput, Cycle Time and SPs vs CT each have the same filter bar. The ids start
   with a short prefix: "tp" (Throughput), "ct" (Cycle Time) or "sp" (SPs vs CT),
   e.g. tpIteration, tpWeek, tpType, tpReset.
   The Effort filter is optional – only Cycle Time has it (ctEffort).
   The Type filter is optional too – SPs vs CT has none. */

/** Is this filter a drop-down with check-boxes (<details class="multi">) instead of a normal <select>? */
const isMulti = element => element.tagName === 'DETAILS';

/** Connect a filter bar to the function that redraws its tab. */
function wireFilterBar(prefix, render) {
  const iteration = document.getElementById(prefix + 'Iteration');
  const week      = document.getElementById(prefix + 'Week');
  const type      = document.getElementById(prefix + 'Type');   // may not exist
  const effort    = document.getElementById(prefix + 'Effort'); // may not exist

  iteration.addEventListener('change', () => {
    if (!isMulti(week)) week.value = 'ALL'; // a new iteration -> start with all its weeks
    render();
  });
  week.addEventListener('change', () => render());
  if (type) type.addEventListener('change', () => render());
  if (effort) effort.addEventListener('change', () => render());
  [iteration, week].filter(isMulti).forEach(multi => wireMulti(multi, render));

  document.getElementById(prefix + 'Reset').addEventListener('click', () => {
    [iteration, week].forEach(e => isMulti(e) ? setAllChecked(e, true) : (e.value = 'ALL'));
    if (type) type.value = 'ALL';
    if (effort) effort.value = 'ALL';
    render();
  });
}

/* ---------- Drop-down lists with check-boxes ----------
   Built from a plain <details> element: <summary> is the visible "button",
   the panel below it holds "Select all" / "Clear" and one check-box per option. */

function setAllChecked(multi, checked) {
  multi.querySelectorAll('input[type=checkbox]').forEach(box => { box.checked = checked; });
}

/** "Select all" / "Clear" buttons inside the panel. */
function wireMulti(multi, render) {
  multi.querySelector('.multi-panel').addEventListener('click', event => {
    const action = event.target.dataset && event.target.dataset.action;
    if (!action) return;
    setAllChecked(multi, action === 'all');
    render();
  });
}

// Close an open check-box list when clicking anywhere else (and keep only one open at a time).
document.addEventListener('click', event => {
  document.querySelectorAll('details.multi[open]').forEach(multi => {
    if (!multi.contains(event.target)) multi.open = false;
  });
});

/**
 * Fill a check-box list with options and return the values that are ticked.
 * Ticks the user already made are kept; options that are new in the list start ticked
 * (e.g. ticking an iteration adds its weeks to the Week list, already ticked).
 * options = [{ value, text }]
 */
function fillMulti(multiId, allText, pluralName, options) {
  const multi = document.getElementById(multiId);
  const panel = multi.querySelector('.multi-panel');
  const boxes = [...panel.querySelectorAll('input[type=checkbox]')];
  const previous = new Map(boxes.map(box => [box.value, box.checked]));

  // Only rebuild when the list of options changed (so the list does not jump while you tick).
  const sameOptions = boxes.length === options.length && options.every((o, i) => boxes[i].value === o.value);
  if (!sameOptions) {
    const actions = el('div', 'multi-actions');
    const selectAll = el('button', '', 'Select all'); selectAll.type = 'button'; selectAll.dataset.action = 'all';
    const clear     = el('button', '', 'Clear');      clear.type = 'button';     clear.dataset.action = 'none';
    actions.append(selectAll, clear);
    panel.replaceChildren(actions, ...options.map(o => {
      const box = el('input');
      box.type = 'checkbox';
      box.value = o.value;
      box.checked = previous.has(o.value) ? previous.get(o.value) : true;
      const label = el('label');
      label.append(box, document.createTextNode(o.text));
      return label;
    }));
  }

  // Text on the closed list: "All …", the single choice, or "3 of 8 iterations".
  const ticked = options.filter(o => panel.querySelector(`input[value="${CSS.escape(o.value)}"]`).checked);
  multi.querySelector('summary').textContent =
    ticked.length === 0              ? 'None selected' :
    ticked.length === options.length ? allText :
    ticked.length === 1              ? ticked[0].text :
    `${ticked.length} of ${options.length} ${pluralName}`;
  return ticked.map(o => o.value);
}

wireFilterBar('tp', () => renderThroughput());
wireFilterBar('ct', () => renderCycleTime());
wireFilterBar('sp', () => renderStoryPoints());

/**
 * Fill a <select> with options, keeping the current choice if it still exists.
 * options = [{ value, text }]. The first option is always "All".
 */
function fillSelect(selectId, allText, options) {
  const select = document.getElementById(selectId);
  const previous = select.value;
  select.replaceChildren();
  [{ value: 'ALL', text: allText }, ...options].forEach(o => {
    const opt = el('option', '', o.text);
    opt.value = o.value;
    select.append(opt);
  });
  select.value = options.some(o => o.value === previous) ? previous : 'ALL';
  return select.value;
}

/**
 * Apply a tab's filter bar on top of the Wave filter.
 * The Week list only offers weeks of the chosen iteration.
 * Returns { weeks, items, type } – the weeks and items that are left.
 */
function filterBarSelection(prefix) {
  const { weeks, items } = filtered();

  const iterationOptions = iterationsOf(weeks).map(n => ({ value: String(n), text: 'Iteration ' + n }));
  const weekOptions = list => list.map(w => ({ value: w.name, text: w.name + ' (' + formatShortDate(w.start) + ')' }));
  let chosenWeeks;

  if (isMulti(document.getElementById(prefix + 'Iteration'))) {
    // Check-box lists: any set of iterations, then any set of their weeks.
    const iterations = new Set(fillMulti(prefix + 'Iteration', 'All iterations', 'iterations', iterationOptions));
    const weeksInIterations = weeks.filter(w => iterations.has(String(w.iteration)));
    const chosen = new Set(fillMulti(prefix + 'Week', 'All weeks', 'weeks', weekOptions(weeksInIterations)));
    chosenWeeks = weeksInIterations.filter(w => chosen.has(w.name));
  } else {
    // Normal lists: one iteration (or all), then one week (or all).
    const iteration = fillSelect(prefix + 'Iteration', 'All iterations', iterationOptions);
    const weeksInIteration = iteration === 'ALL' ? weeks : weeks.filter(w => String(w.iteration) === iteration);
    const week = fillSelect(prefix + 'Week', 'All weeks', weekOptions(weeksInIteration));
    chosenWeeks = week === 'ALL' ? weeksInIteration : weeksInIteration.filter(w => w.name === week);
  }

  // Show the chosen period (first to last chosen week), if this bar has a place for it.
  const period = document.getElementById(prefix + 'Period');
  if (period) {
    period.textContent = chosenWeeks.length
      ? `Period: ${formatDate(chosenWeeks[0].start)} – ${formatDate(chosenWeeks[chosenWeeks.length - 1].end || chosenWeeks[chosenWeeks.length - 1].start)}` +
        ` (${chosenWeeks.length} week${chosenWeeks.length === 1 ? '' : 's'})`
      : 'Period: no weeks selected';
  }

  // Type filter: keep only PBIs or only Bugs.
  // Weeks stay in the list even if they have 0 items of that type – this keeps averages honest.
  // (SPs vs CT has no Type filter – it always looks at PBIs only.)
  const typeSelect = document.getElementById(prefix + 'Type');
  const type = typeSelect ? typeSelect.value : 'ALL';

  // Effort filter (only if this tab has one): a story-point value,
  // or "NONE" for items without an Effort value (e.g. most Bugs).
  let effort = 'ALL';
  if (document.getElementById(prefix + 'Effort')) {
    const sizes = [...new Set(items.filter(i => i.effort !== null).map(i => i.effort))].sort((a, b) => a - b);
    const options = sizes.map(s => ({ value: String(s), text: s + ' SP' }));
    if (items.some(i => i.effort === null)) options.push({ value: 'NONE', text: 'No effort' });
    effort = fillSelect(prefix + 'Effort', 'All efforts', options);
  }
  const effortMatches = i => effort === 'ALL' ||
    (effort === 'NONE' ? i.effort === null : String(i.effort) === effort);

  const weekNames = new Set(chosenWeeks.map(w => w.name));
  return {
    weeks: chosenWeeks,
    type,
    items: items.filter(i => weekNames.has(i.week) && (type === 'ALL' || i.type === type) && effortMatches(i))
  };
}

/**
 * Turn the list of weeks into bracket groups: neighbouring weeks
 * with the same iteration number become one group.
 */
function iterationGroups(weeks) {
  const groups = [];
  weeks.forEach((w, index) => {
    const last = groups[groups.length - 1];
    if (last && last.iteration === w.iteration) last.to = index;
    else groups.push({ iteration: w.iteration, label: 'Iteration ' + w.iteration, from: index, to: index });
  });
  return groups;
}

function renderThroughput() {
  const { weeks, items, type } = filterBarSelection('tp');
  const typeName = type === 'US' ? 'PBIs' : type === 'Defect' ? 'Bugs' : 'items';
  // Only show the bar series for the chosen type(s).
  const showUS = type !== 'Defect', showDefects = type !== 'US';
  const tp = weeklyThroughput(weeks, items);
  const totals = tp.map(t => t.total);
  const avg = mean(totals);

  renderKpis('tpKpis', [
    { label: 'Average per week', value: round(avg), hint: typeName + ' closed' },
    { label: 'Median per week',  value: median(totals) },
    { label: 'Best week',        value: Math.max(...totals) },
    { label: 'Weeks with zero',  value: totals.filter(t => t === 0).length, color: totals.some(t => t === 0) ? 'amber' : 'teal' },
    { label: 'Total finished',   value: sum(totals) }
  ]);

  const labels = tp.map(t => t.week.name);

  // Weekly stacked bars + average line + iteration brackets under the week labels
  drawChart('tpWeekChart', {
    type: 'bar',
    data: {
      labels,
      datasets: [
        showUS && { label: 'PBIs', data: tp.map(t => t.us), backgroundColor: COLORS.blue, stack: 's', maxBarThickness: 90 },
        showDefects && { label: 'Bugs',      data: tp.map(t => t.defects), backgroundColor: COLORS.red, stack: 's', maxBarThickness: 90 },
        referenceLine('Average ' + typeName + ' (' + round(avg) + ')', avg, labels.length, COLORS.amber)
      ].filter(Boolean) // drop the hidden series
    },
    plugins: [iterationBrackets, barTotals],
    options: {
      layout: { padding: { bottom: 34 } }, // room for the brackets
      scales: {
        x: { ticks: { maxRotation: 0, autoSkip: false } },
        y: { beginAtZero: true, grace: '12%', ticks: { precision: 0 }, title: { display: true, text: 'Items' } } // grace = headroom for the total boxes
      },
      plugins: {
        iterationBrackets: { groups: iterationGroups(weeks) },
        tooltip: {
          callbacks: {
            afterTitle: ctx => {
              const w = tp[ctx[0].dataIndex].week;
              return 'Iteration ' + w.iteration + ' · ' + formatDate(w.start) + ' – ' + formatDate(w.end);
            }
          }
        }
      }
    }
  });

  // Per iteration
  const iterations = iterationsOf(weeks);
  drawChart('tpIterChart', {
    type: 'bar',
    data: {
      labels: iterations.map(i => 'Iteration ' + i),
      datasets: [
        showUS && { label: 'PBIs', data: iterations.map(n => items.filter(i => i.iteration === n && i.type === 'US').length), backgroundColor: COLORS.blue, stack: 's', maxBarThickness: 90 },
        showDefects && { label: 'Bugs',      data: iterations.map(n => items.filter(i => i.iteration === n && i.type === 'Defect').length), backgroundColor: COLORS.red, stack: 's', maxBarThickness: 90 }
      ].filter(Boolean)
    },
    plugins: [barTotals],
    options: {
      scales: { y: { beginAtZero: true, grace: '12%', ticks: { precision: 0 } } } // grace = headroom for the total boxes
    }
  });

  // Running total
  let running = 0;
  drawChart('tpCumChart', {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: typeName.charAt(0).toUpperCase() + typeName.slice(1) + ' finished (cumulative)',
        data: totals.map(t => (running += t)),
        borderColor: COLORS.teal,
        backgroundColor: 'rgba(52,168,83,.15)',
        fill: true,
        tension: 0.2
      }]
    },
    options: { scales: { y: { beginAtZero: true } } }
  });
}

/* =========================================================
   TAB: MONTE CARLO – forecasting from past weekly throughput
   Two questions:
     1) When will it be done?   (how many weeks to finish the backlog)
     2) What will we get?        (how many items by the target date / in N weeks)
   ========================================================= */
const mcRender = () => state.data && renderMonteCarlo();
document.getElementById('mcRun').addEventListener('click', mcRender);
// Input data range: which past iterations / weeks the simulation learns from.
wireFilterBar('mc', mcRender);
['mcRuns', 'mcHorizon', 'mcWeeks'].forEach(id => document.getElementById(id).addEventListener('change', mcRender));

// Start and target dates are filled in automatically until you pick your own date.
['mcStart', 'mcTarget'].forEach(id => {
  const input = document.getElementById(id);
  input.dataset.auto = '1';
  input.addEventListener('change', () => {
    if (input.value) delete input.dataset.auto; else input.dataset.auto = '1';
    mcRender();
  });
});

// Backlog: the slider, the number box and the big green number always show the same value.
(function wireBacklog() {
  const slider = document.getElementById('mcBacklogSlider');
  const box = document.getElementById('mcBacklog');
  const big = document.getElementById('mcBacklogValue');
  slider.addEventListener('input', () => { box.value = slider.value; big.textContent = slider.value; });
  slider.addEventListener('change', mcRender); // re-run when the slider is released
  box.addEventListener('change', () => {
    const v = clamp(box.value, 1, 5000, 20);
    box.value = v; slider.value = Math.min(v, Number(slider.max)); big.textContent = v;
    mcRender();
  });
})();

/** Long date for the big tiles, e.g. "19 July 2026". */
function formatLongDate(date) {
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}
/** Date input value ("2026-04-27") -> Date at UTC midnight, or null. */
function readDateInput(input) {
  const d = input.value ? new Date(input.value + 'T00:00:00Z') : null;
  return d && !isNaN(d) ? d : null;
}
/** Date -> date input value ("2026-04-27"). */
function toInputValue(date) {
  return date.toISOString().slice(0, 10);
}

/**
 * Colour for a bar, from the chance (0–100) that this result (or better) happens.
 * Same bands as the legend: 0–50% red, 51–70% orange, 71–84% yellow, 85%+ green.
 */
function likelihoodColor(pct) {
  const css = getComputedStyle(document.documentElement);
  const name = pct >= 85 ? '--lk-green' : pct > 70 ? '--lk-yellow' : pct > 50 ? '--lk-orange' : '--lk-red';
  return css.getPropertyValue(name).trim();
}

/**
 * Stability of the input data: compares the average weekly throughput of the first
 * and the second half of the chosen weeks. A big difference (over 25%) means the team's
 * pace changed, so the past is a weaker guide to the future.
 */
function stabilityOf(samples) {
  if (samples.length < 4) return null;
  const half = Math.floor(samples.length / 2);
  const first = mean(samples.slice(0, half)), second = mean(samples.slice(samples.length - half));
  const all = mean(samples);
  return all ? round(100 * Math.abs(first - second) / all, 1) : null;
}

/** Smallest and largest value without "Math.min(...list)" (that can fail for 100,000 values). */
function minMax(values) {
  let min = Infinity, max = -Infinity;
  values.forEach(v => { if (v < min) min = v; if (v > max) max = v; });
  return [min, max];
}

function renderMonteCarlo() {
  // --- Settings ---
  const runs    = clamp(document.getElementById('mcRuns').value, 1000, 100000, 10000);
  const backlog = clamp(document.getElementById('mcBacklog').value, 1, 5000, 20);
  const horizon = document.getElementById('mcHorizon').value;
  document.getElementById('mcBacklogLabel').textContent = backlog;
  document.getElementById('mcBacklogValue').textContent = backlog;
  document.getElementById('mcWeeksBox').hidden = horizon !== 'weeks';

  // --- Input data range (Iteration / Week filter) – PBIs only ---
  const { weeks, items } = filterBarSelection('mc');
  const relevant = items.filter(i => i.type === 'US');
  const samples = weeklyThroughput(weeks, relevant).map(t => t.total); // e.g. [0, 1, 0, 4, 4, 4, …]

  // --- Dates ---
  // Default start = the day after the last week in the data; default target = 12 weeks later.
  const allWeeks = filtered().weeks;
  const lastWeekEnd = allWeeks.length ? allWeeks[allWeeks.length - 1].end : null;
  const startInput = document.getElementById('mcStart');
  const targetInput = document.getElementById('mcTarget');
  if (startInput.dataset.auto && lastWeekEnd) startInput.value = toInputValue(addDays(lastWeekEnd, 1));
  const today = new Date();
  const start = readDateInput(startInput) || new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
  if (targetInput.dataset.auto) targetInput.value = toInputValue(addDays(start, 12 * 7 - 1));
  const target = readDateInput(targetInput);

  // A forecast of n weeks ends on the last day of week n (start + 7n − 1 days).
  const finishDate = n => addDays(start, n * 7 - 1);
  // Number of full weeks between the start date and the target date (both included).
  const weeksToTarget = target ? Math.floor((Math.round((target - start) / DAY_MS) + 1) / 7) : 0;
  const weeksA = horizon === 'weeks' ? clamp(document.getElementById('mcWeeks').value, 1, 104, 6) : weeksToTarget;
  const horizonText = horizon === 'weeks' ? `in the next ${weeksA} weeks` : `by ${target ? formatDate(target) : 'the target date'}`;
  document.getElementById('mcHorizonLabel').textContent = horizonText;

  // --- Something missing? Show a clear message instead of a forecast ---
  const problem = !samples.length
    ? 'No weeks selected in the input data range.'
    : sum(samples) === 0
      ? 'Not enough data – no PBIs were finished in the selected weeks.'
      : !target || weeksToTarget < 1
        ? 'The target date must be at least one full week (7 days) after the start date.'
        : '';
  const errorBox = document.getElementById('mcError');
  errorBox.textContent = problem;
  errorBox.hidden = !problem;
  if (problem) {
    ['mcTiles', 'mcItemTiles', 'mcPlan'].forEach(id => document.getElementById(id).replaceChildren());
    renderSummary('mcHowManyChartSummary', []);
    ['mcHowManyChart', 'mcWhenChart'].forEach(id => drawChart(id, { type: 'bar', data: { labels: [], datasets: [] } }));
    return;
  }

  const pick = () => samples[Math.floor(Math.random() * samples.length)];
  const stability = stabilityOf(samples);
  const stabilityText = stability === null ? 'Stability: not enough weeks'
    : `Stability = ${stability}% (keep below 25%)`;

  // ================= 1) WHEN WILL IT BE DONE? =================
  // Each simulation: keep picking random past weeks until the backlog is done.
  const MAX_WEEKS = 520; // safety stop (10 years)
  const howLong = [];
  for (let r = 0; r < runs; r++) {
    let done = 0, w = 0;
    while (done < backlog && w < MAX_WEEKS) { done += pick(); w++; }
    howLong.push(w);
  }
  // 85% confidence = 85th percentile (85% of simulations finished by then).
  const b50 = percentile(howLong, 50), b85 = percentile(howLong, 85), b95 = percentile(howLong, 95);

  const tile = (cls, label, value, hint, help) => {
    const box = el('div', 'mc-tile ' + cls);
    const q = el('span', 'help', '?');
    q.title = help;
    box.append(q, el('div', 'label', label), el('div', 'value', value), el('div', 'hint', hint));
    return box;
  };
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  document.getElementById('mcTiles').replaceChildren(
    tile('p50', 'P50 finish', formatLongDate(finishDate(b50)), plural(b50, 'week') + ' from start',
      `Half of the simulations finished all ${backlog} items by this date – a 50/50 chance. Good as an internal team target.`),
    tile('p85', 'P85 finish', formatLongDate(finishDate(b85)), plural(b85, 'week') + ' from start',
      `85% of the simulations finished all ${backlog} items by this date. Recommended date for planning.`),
    tile('p95', 'P95 finish', formatLongDate(finishDate(b95)), plural(b95, 'week') + ' from start',
      `95% of the simulations finished all ${backlog} items by this date. Use it for contractual or critical commitments.`)
  );

  // Chart: bar colour = chance of being finished by that week (cumulative, from the left).
  const histB = histogram(howLong);
  let soFar = 0;
  const doneByPct = histB.counts.map(c => { soFar += c; return 100 * soFar / runs; });
  drawChart('mcWhenChart', {
    type: 'bar',
    data: {
      labels: histB.labels,
      datasets: [{ label: 'Simulations', data: histB.counts, backgroundColor: doneByPct.map(likelihoodColor), categoryPercentage: 0.95, barPercentage: 0.95 }]
    },
    options: {
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: {
          title: ctx => `${plural(Number(ctx[0].label), 'week')} – finish by ${formatDate(finishDate(Number(ctx[0].label)))}`,
          label: ctx => `${ctx.raw.toLocaleString('en-GB')} simulations · ${round(doneByPct[ctx.dataIndex], 0)}% likely to be done by then`
        } }
      },
      scales: {
        x: { title: { display: true, text: `Weeks to complete ${backlog} items (from ${formatDate(start)}) | ${stabilityText}` } },
        y: { title: { display: true, text: 'Number of simulations' } }
      }
    }
  });

  // Recommended planning date + risk for the target date
  const onTime = round(100 * howLong.filter(w => w <= weeksToTarget).length / runs, 0);
  const risk = onTime >= 85 ? 'low' : onTime >= 50 ? 'moderate' : 'high';
  const riskText = {
    low: 'Low risk – the target date is safe to communicate.',
    moderate: 'Moderate risk – keep a buffer or reduce scope, and watch the forecast every iteration.',
    high: 'High risk – the target date is unlikely. Move the date or cut scope.'
  }[risk];
  const main = el('div', 'plan-main');
  main.append(
    el('h3', '', 'Recommended planning date'),
    el('div', 'plan-date', formatLongDate(finishDate(b85))),
    el('div', 'plan-sub', `P85 · ${plural(b85, 'week')} from ${formatDate(start)} · ${backlog} items`),
    el('div', 'plan-note', `🎯 Team internal target: ${formatDate(finishDate(b50))} (P50) – do not communicate it as a commitment.`),
    el('div', 'plan-note', `📄 Contractual or critical commitment: ${formatDate(finishDate(b95))} (P95).`),
    el('div', 'plan-note', '🔄 Update the forecast after every iteration – it is a rolling forecast.')
  );
  const riskBox = el('div', 'plan-risk ' + risk);
  riskBox.append(
    el('h3', '', `Risk for target date ${formatDate(target)}`),
    el('div', 'risk-pct', onTime + '%'),
    el('div', 'plan-sub', `of simulations finished all ${backlog} items within ${plural(weeksToTarget, 'week')}`),
    el('span', 'risk-badge ' + risk, risk[0].toUpperCase() + risk.slice(1) + ' risk'),
    el('div', '', riskText),
    el('div', 'plan-note', '≥ 85%: low risk · 50–85%: moderate risk · < 50%: high risk')
  );
  document.getElementById('mcPlan').replaceChildren(main, riskBox);

  // ================= 2) WHAT WILL WE GET? =================
  // Each simulation: pick N random past weeks and add up their throughput.
  const howMany = [];
  for (let r = 0; r < runs; r++) {
    let total = 0;
    for (let w = 0; w < weeksA; w++) total += pick();
    howMany.push(total);
  }
  // "85% likely" = 85% of simulations reached AT LEAST this many items -> 15th percentile.
  const a50 = percentile(howMany, 50), a85 = percentile(howMany, 15), a95 = percentile(howMany, 5);
  const scope = n => `${Math.min(100, round(100 * n / backlog, 0))}% of backlog`;
  document.getElementById('mcItemTiles').replaceChildren(
    tile('p50', '50% likely', '≥ ' + a50 + ' items', scope(a50),
      `Half of the simulations finished at least ${a50} items ${horizonText}.`),
    tile('p85', '85% likely', '≥ ' + a85 + ' items', scope(a85) + ' – recommended',
      `85% of the simulations finished at least ${a85} items ${horizonText}. Recommended number for planning.`),
    tile('p95', '95% likely', '≥ ' + a95 + ' items', scope(a95),
      `95% of the simulations finished at least ${a95} items ${horizonText}. The "safe" number.`)
  );

  // Chart: bar colour = chance of getting AT LEAST this many items (cumulative, from the right).
  const histA = histogram(howMany);
  let fromRight = 0;
  const atLeastPct = new Array(histA.counts.length);
  for (let i = histA.counts.length - 1; i >= 0; i--) { fromRight += histA.counts[i]; atLeastPct[i] = 100 * fromRight / runs; }
  drawChart('mcHowManyChart', {
    type: 'bar',
    data: {
      labels: histA.labels,
      datasets: [{ label: 'Simulations', data: histA.counts, backgroundColor: atLeastPct.map(likelihoodColor), categoryPercentage: 0.95, barPercentage: 0.95 }]
    },
    options: {
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: {
          title: ctx => `${ctx[0].label} items`,
          label: ctx => `${ctx.raw.toLocaleString('en-GB')} simulations · ${round(atLeastPct[ctx.dataIndex], 0)}% likely to get at least this many`
        } }
      },
      scales: {
        x: { title: { display: true, text: `Items completed in ${plural(weeksA, 'week')} | ${stabilityText}` } },
        y: { title: { display: true, text: 'Number of simulations' } }
      }
    }
  });

  // Executive summary under chart 2
  const avgTp = mean(samples);
  const zeroWeeks = samples.filter(v => v === 0).length;
  const [minA, maxA] = minMax(howMany);
  const histMode = histA.counts.indexOf(Math.max(...histA.counts));
  renderSummary('mcHowManyChartSummary', [
    `${horizonText[0].toUpperCase() + horizonText.slice(1)} (${plural(weeksA, 'full week')} from ${formatDate(start)}) the team will most likely finish about ${a50} items (50% chance of ${a50} or more).`,
    `For a commitment, use ${a85} items – 85% of the ${runs.toLocaleString('en-GB')} simulations reached at least that many. ` +
      `${a95} items is the "safe" number (95%).`,
    `The most frequent result was ${histA.labels[histMode]} items (${round(100 * histA.counts[histMode] / runs)}% of simulations); ` +
      `results range from ${minA} to ${maxA} items.`,
    `Based on ${plural(samples.length, 'past week')} of PBIs only, Bugs left out (average ${round(avgTp)} per week` +
      (zeroWeeks ? `, ${plural(zeroWeeks, 'week')} with nothing finished` : '') + ').',
    stability === null ? '' : stability <= 25
      ? `Stability is ${stability}% (below 25%): the pace in the first and second half of the input weeks is similar, so the forecast is trustworthy.`
      : `Stability is ${stability}% (above 25%): the team's pace changed between the first and second half of the input weeks. ` +
        'Consider choosing only the recent iterations in the input data range.'
  ].filter(Boolean));
}

/** Executive summary box: a short list of sentences under a chart (empty list = hide). */
function renderSummary(id, sentences) {
  const box = document.getElementById(id);
  box.hidden = !sentences.length;
  const list = el('ul');
  sentences.forEach(t => list.append(el('li', '', t)));
  box.replaceChildren(el('h3', '', 'Executive summary'), list);
}

/** Turn an input value into a whole number between min and max. */
function clamp(value, min, max, fallback) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : fallback;
}

/* =========================================================
   TAB: CYCLE TIME – how long items take from Open to Close
   ========================================================= */
const isExcluded = item => state.ctExcluded.has(String(item.id));

// Redraw without animation (used after excluding/restoring a dot, so the other dots stay still).
let ctQuiet = false;
// Type whose items above the SLE are highlighted on the scatterplot ('US', 'Defect' or null).
let ctHighlight = null;
function renderCycleTimeQuietly() {
  ctQuiet = true;
  try { renderCycleTime(); } finally { ctQuiet = false; }
}

function renderCycleTime() {
  const { weeks, items, type } = filterBarSelection('ct');
  const finished = items.filter(i => i.ct !== null && i.close);
  // "done" = the items used for all statistics; excluded items are only drawn as a black X.
  const done = finished.filter(i => !isExcluded(i));
  const excluded = finished.filter(isExcluded);
  const cts = done.map(i => i.ct);
  updateExcludedInfo(excluded.length);

  // Nothing left after filtering (e.g. no defects in the chosen week): clear the tab and say so.
  if (!finished.length) {
    renderKpiRows('ctKpis', [{ title: 'Cycle time', tiles: [{ label: 'No finished items', value: '–', hint: 'for the selected filters', color: 'amber' }] }]);
    ['ctScatter', 'ctHist', 'ctIter'].forEach(id => drawChart(id, { type: 'bar', data: { labels: [], datasets: [] } }));
    renderTable('ctTable', statColumns('Group'), []);
    renderTailAnalysis([]);
    return;
  }

  // Only show the series for the chosen type(s).
  const showUS = type !== 'Defect', showDefects = type !== 'US';
  const hasStats = cts.length > 0; // false when every dot has been excluded
  const p50 = hasStats ? percentile(cts, 50) : null;
  const p85 = hasStats ? percentile(cts, 85) : null;
  const p95 = hasStats ? percentile(cts, 95) : null;

  // ---- Tiles: "All items" on top; PBIs and Bugs in folded rows below ----
  // SLE per class = 85th percentile of that class in the iterations BEFORE the first chosen one
  // (e.g. Iteration 5 is measured against iterations 1–4, never against itself).
  // When there is no earlier iteration (e.g. Iteration 1 or "All iterations"), the shown data is used.
  const all = filtered();
  const iterOfWeek = new Map(all.weeks.map(w => [w.name, w.iteration]));
  const iterOf = i => iterOfWeek.get(i.week) ?? i.iteration;
  const firstIter = Math.min(...weeks.map(w => w.iteration));
  const aboveByType = {};
  const classRow = (typeKey, name) => {
    const list = hasStats ? done.filter(i => i.type === typeKey) : [];
    const c = list.map(i => i.ct);
    if (!c.length) return { title: name, collapsible: true, note: 'none in the filters',
      tiles: [{ label: `CT 50th – ${name}`, value: '–', hint: `no ${name} in the filters` }] };
    const history = all.items.filter(i => i.type === typeKey && i.ct !== null && i.close && !isExcluded(i) && iterOf(i) < firstIter);
    const sle = history.length ? percentile(history.map(i => i.ct), 85) : percentile(c, 85);
    const histIters = [...new Set(history.map(iterOf))].sort((a, b) => a - b);
    const source = history.length
      ? `P85 of ${name} in iteration${histIters.length > 1 ? `s ${histIters[0]}–${histIters[histIters.length - 1]}` : ' ' + histIters[0]}`
      : 'no earlier iterations – P85 of the shown data';
    const above = list.filter(i => i.ct > sle);
    aboveByType[typeKey] = above;
    const active = ctHighlight === typeKey;
    return { title: name, collapsible: true, note: `SLE ${sle} d · ${above.length} above SLE`, tiles: [
      { label: `CT 50th – ${name}`, value: percentile(c, 50) + ' d', hint: `${c.length} ${name}` },
      { label: `CT 85th – ${name}`, value: percentile(c, 85) + ' d', hint: 'of the shown data' },
      { label: `CT 95th – ${name}`, value: percentile(c, 95) + ' d' },
      { label: `SLE – ${name}`, value: sle + ' d', hint: source },
      { label: `${name} above SLE`, value: above.length,
        hint: `of ${list.length} ${name} · ` + (active ? 'shown in red on the scatterplot – click to hide' : 'click to show on the scatterplot'),
        color: above.length ? 'red' : 'teal', active,
        onClick: () => { ctHighlight = active ? null : typeKey; renderCycleTimeQuietly(); },
        help: `SLE (Service Level Expectation) for ${name} = ${sle} days (${source}). ` +
              'Items above it took longer than the team normally promises for this class – worth discussing.' }
    ] };
  };
  renderKpiRows('ctKpis', hasStats ? [
    { title: 'All items', tiles: [
      { label: 'Average – All',  value: round(mean(cts)) + ' d' },
      { label: 'CT 50th – All',  value: p50 + ' d', hint: 'half of items finish within' },
      { label: 'CT 85th – All',  value: p85 + ' d', hint: 'typical service level' },
      { label: 'CT 95th – All',  value: p95 + ' d' },
      { label: 'Longest – All',  value: Math.max(...cts) + ' d' }
    ] },
    showUS && classRow('US', 'PBIs'),
    showDefects && classRow('Defect', 'Bugs')
  ].filter(Boolean) : [{ title: 'Cycle time', tiles: [{ label: 'All points excluded', value: '–', hint: 'click an X on the scatterplot to bring it back', color: 'amber' }] }]);
  const highlighted = (ctHighlight && aboveByType[ctHighlight]) || [];

  // Scatterplot: x = close date, y = cycle time, one series per type (+ one for excluded items).
  const toPoint = i => ({ x: i.close.getTime(), y: i.ct, id: i.id });
  const xs = finished.map(i => i.close.getTime());
  const xMin = Math.min(...xs), xMax = Math.max(...xs);
  // Percentile lines. When two or three lines have the same value (e.g. 85th = 95th),
  // their dashes are interleaved (orange-red-orange-red…) so every colour stays visible.
  const lines = [['50th', p50], ['85th', p85], ['95th', p95]];
  const pLine = (label, value, color) => {
    const twins = lines.filter(([, v]) => v === value);              // lines on this height
    const same = twins.length;
    const place = twins.findIndex(([l]) => l === label);             // 0, 1 or 2
    const dash = same > 1 ? [12, 12 * (same - 1)] : [6, 4];
    return {
      type: 'line', label: `${label} (${value} d)`,
      data: [{ x: xMin, y: value }, { x: xMax, y: value }],
      borderColor: color, borderDash: dash, borderDashOffset: same > 1 ? -12 * place : 0,
      borderWidth: 2, pointRadius: 0
    };
  };

  // Y axis: always leave free space above the highest dot / line (about 15%),
  // rounded up to a "nice" number, so the top line never sits on the chart's edge.
  const yTop = Math.max(...finished.map(i => i.ct), hasStats ? p95 : 0, 1);
  const yStep = yTop <= 10 ? 2 : yTop <= 30 ? 5 : 10;
  const yMax = Math.ceil((yTop * 1.15 + 1) / yStep) * yStep;

  // Coloured zones behind the dots: green below the median, yellow up to the 85th,
  // orange up to the 95th, red above it (light colours so the dots stay readable).
  const zones = hasStats ? [
    { from: 0,   to: p50,  color: 'rgba(52, 168, 83, .14)' },   // green
    { from: p50, to: p85,  color: 'rgba(227, 197, 62, .22)' },  // yellow
    { from: p85, to: p95,  color: 'rgba(242, 140, 40, .18)' },  // orange
    { from: p95, to: null, color: 'rgba(224, 57, 90, .15)' }    // red
  ] : [];

  drawChart('ctScatter', {
    type: 'scatter',
    plugins: [yBands],
    data: {
      datasets: [
        // Highlighted items above the SLE: big red dots with a dark ring, drawn on top of everything.
        highlighted.length && { label: 'Above SLE', data: highlighted.map(toPoint), order: -1,
          pointStyle: ctHighlight === 'Defect' ? 'triangle' : 'circle', pointRadius: 10, pointHoverRadius: 12,
          backgroundColor: COLORS.red, borderColor: '#6B0A1F', borderWidth: 3 },
        // While highlighting, the other dots are faded so the red ones stand out at first glance.
        showUS && { label: 'PBIs', data: done.filter(i => i.type === 'US').map(toPoint), backgroundColor: COLORS.blue + (highlighted.length ? '55' : ''), pointRadius: 5 },
        showDefects && { label: 'Bugs', data: done.filter(i => i.type === 'Defect').map(toPoint), backgroundColor: COLORS.red + (highlighted.length ? '55' : ''), pointRadius: 5, pointStyle: 'triangle' },
        // Excluded items: a thick black X ("crossRot" is Chart.js' name for an X shape)
        excluded.length && { label: 'Excluded', data: excluded.map(toPoint), excluded: true,
          pointStyle: 'crossRot', pointRadius: 7, pointHoverRadius: 8, borderColor: COLORS.ink, borderWidth: 3, pointHoverBorderWidth: 3 },
        hasStats && pLine('50th', p50, COLORS.teal),
        hasStats && pLine('85th', p85, COLORS.amber),
        hasStats && pLine('95th', p95, COLORS.red)
      ].filter(Boolean) // drop the hidden series
    },
    options: {
      ...(ctQuiet && { animation: false }),
      scales: {
        // A little padding left/right so dots at the edges (or a single day) are not cut off.
        x: { type: 'linear', min: xMin - 2 * DAY_MS, max: xMax + 2 * DAY_MS,
             ticks: { callback: v => formatShortDate(new Date(v)) }, title: { display: true, text: 'Close date' } },
        y: { beginAtZero: true, max: yMax, title: { display: true, text: 'Cycle time (days)' } }
      },
      plugins: {
        yBands: { bands: zones },
        tooltip: {
          callbacks: {
            label: ctx => !ctx.raw.id ? ctx.dataset.label
              : `#${ctx.raw.id}: ${ctx.raw.y} days (closed ${formatDate(new Date(ctx.raw.x))})` +
                (ctx.dataset.excluded ? ' – excluded, click to restore' : ' – double-click to exclude')
          }
        }
      }
    }
  });

  if (!hasStats) {
    ['ctHist', 'ctIter'].forEach(id => drawChart(id, { type: 'bar', data: { labels: [], datasets: [] } }));
    renderTable('ctTable', statColumns('Group'), []);
    renderTailAnalysis([]);
    return;
  }

  // Histogram in 5-day ranges
  const hist = binnedHistogram(cts, 5);
  drawChart('ctHist', {
    type: 'bar',
    data: { labels: hist.labels, datasets: [{ label: 'Items', data: hist.counts, backgroundColor: COLORS.blue }] },
    plugins: [barValues], // number above each bar
    options: {
      plugins: { legend: { display: false } },
      scales: {
        x: { title: { display: true, text: 'Cycle time (days)' } },
        y: { beginAtZero: true, ticks: { precision: 0 }, title: { display: true, text: 'Items' } }
      }
    }
  });

  // Average and median per iteration
  const iterations = iterationsOf(weeks);
  const ctOfIter = n => done.filter(i => i.iteration === n).map(i => i.ct);
  drawChart('ctIter', {
    type: 'bar',
    data: {
      labels: iterations.map(i => 'Iteration ' + i),
      datasets: [
        // null = no bar (an iteration with no finished items of this type is not "0 days")
        { label: 'Average', data: iterations.map(n => ctOfIter(n).length ? round(mean(ctOfIter(n))) : null), backgroundColor: COLORS.blue, maxBarThickness: 90 },
        { label: 'Median',  data: iterations.map(n => ctOfIter(n).length ? median(ctOfIter(n)) : null), backgroundColor: COLORS.light, maxBarThickness: 90 }
      ]
    },
    plugins: [barValues], // number above each bar
    options: { scales: { y: { beginAtZero: true, grace: '12%', title: { display: true, text: 'Days' } } } }
  });

  // Statistics table (rows for a hidden type are left out)
  const groups = [
    { name: 'All items',    list: cts },
    showUS      && { name: 'PBIs', list: done.filter(i => i.type === 'US').map(i => i.ct) },
    showDefects && { name: 'Bugs',      list: done.filter(i => i.type === 'Defect').map(i => i.ct) }
  ].filter(Boolean);
  renderTable('ctTable', statColumns('Group'), type === 'ALL' ? groups : groups.slice(1));
  renderTailAnalysis(done);
}

/* ---------- Excluding dots on the Cycle Time scatterplot ----------
   Double-click a dot -> the item is left out of all statistics on this tab and drawn as a black X.
   Click an X -> the item is back in the statistics with its normal shape. */

/** The item (dot) under the mouse on the scatterplot, or null. */
function scatterPointAt(event) {
  const chart = Chart.getChart('ctScatter');
  if (!chart) return null;
  const hit = chart.getElementsAtEventForMode(event, 'nearest', { intersect: true }, false)[0];
  if (!hit) return null;
  const dataset = chart.data.datasets[hit.datasetIndex];
  const point = dataset.data[hit.index];
  return point && point.id !== undefined ? { id: String(point.id), excluded: !!dataset.excluded } : null;
}

const ctScatterCanvas = document.getElementById('ctScatter');
ctScatterCanvas.addEventListener('dblclick', event => {
  const point = scatterPointAt(event);
  if (point && !point.excluded) { state.ctExcluded.add(point.id); renderCycleTimeQuietly(); }
});
ctScatterCanvas.addEventListener('click', event => {
  const point = scatterPointAt(event);
  if (point && point.excluded) { state.ctExcluded.delete(point.id); renderCycleTimeQuietly(); }
});
document.getElementById('ctRestore').addEventListener('click', () => {
  state.ctExcluded.clear();
  renderCycleTime();
});

/** Show "N excluded · Restore all" on the filter bar only when something is excluded. */
function updateExcludedInfo(countInView) {
  const button = document.getElementById('ctRestore');
  const total = state.ctExcluded.size;
  button.hidden = total === 0;
  button.textContent = `Restore ${total} excluded point${total === 1 ? '' : 's'}` +
    (countInView < total ? ` (${countInView} in view)` : '');
}

/** Standard columns for a statistics table (count, min, average, percentiles, max). */
function statColumns(firstLabel) {
  const safe = (fn) => r => (r.list.length ? fn(r.list) : '–');
  return [
    { label: firstLabel, value: r => r.name, sortValue: r => r.sort ?? r.name },
    { label: 'Items',   value: r => r.list.length, num: true },
    { label: 'Min',     value: safe(l => Math.min(...l)), num: true },
    { label: 'Average', value: safe(l => round(mean(l))), num: true },
    { label: 'Median',  value: safe(l => percentile(l, 50)), num: true },
    { label: '85th %',  value: safe(l => percentile(l, 85)), num: true },
    { label: '95th %',  value: safe(l => percentile(l, 95)), num: true },
    { label: 'Max',     value: safe(l => Math.max(...l)), num: true }
  ];
}

/* ---------- Tail analysis (Cycle Time tab) ----------
   Tail ratio = P98 / P50 of cycle time.
   > 5.6  -> fat tail: a few items take far longer than usual, so the process is hard to predict.
   <= 5.6 -> thin tail: even the slowest items stay close to the typical one – predictable. */
const TAIL_LIMIT = 5.6;

function tailStats(cts) {
  if (!cts.length) return null;
  const p50 = percentile(cts, 50), p98 = percentile(cts, 98);
  return { n: cts.length, p50, p98, ratio: p50 ? p98 / p50 : null };
}

function renderTailAnalysis(done) {
  const all = tailStats(done.map(i => i.ct));
  const verdict = document.getElementById('tailVerdict');
  const scale = document.getElementById('tailScale');

  if (!all || all.ratio === null) {
    renderKpis('tailKpis', [{ label: 'Tail ratio', value: '–', hint: 'no items for the selected filters', color: 'amber' }]);
    scale.replaceChildren();
    verdict.replaceChildren();
    renderTable('tailTable', [], []);
    return;
  }

  const fat = all.ratio > TAIL_LIMIT;
  renderKpis('tailKpis', [
    { label: '50th percentile', value: all.p50 + ' d', hint: 'typical item' },
    { label: '98th percentile', value: all.p98 + ' d', hint: 'almost the slowest item' },
    { label: 'Tail ratio (P98 ÷ P50)', value: round(all.ratio, 2), hint: 'limit ' + TAIL_LIMIT, color: fat ? 'red' : 'teal' },
    { label: 'Tail', value: fat ? 'Fat' : 'Thin', hint: fat ? 'unpredictable' : 'predictable', color: fat ? 'red' : 'teal' }
  ]);

  // Simple scale from 0 to 2 × the limit (or further if needed), with the 5.6 limit and the team's value.
  const max = Math.max(TAIL_LIMIT * 2, Math.ceil(all.ratio + 1));
  const at = v => (100 * Math.min(v, max) / max) + '%';
  const thin = el('div', 'tail-zone thin', 'Thin tail – predictable');
  thin.style.width = at(TAIL_LIMIT);
  const fatZone = el('div', 'tail-zone fat', 'Fat tail – unpredictable');
  const limit = el('div', 'tail-limit', TAIL_LIMIT);
  limit.style.left = at(TAIL_LIMIT);
  const marker = el('div', 'tail-marker', round(all.ratio, 2));
  marker.style.left = at(all.ratio);
  const bar = el('div', 'tail-bar');
  bar.append(thin, fatZone, limit, marker);
  scale.replaceChildren(bar);

  // Summary + interpretation in plain words.
  const times = round(all.ratio, 1);
  const lines = [
    `Result: the tail ratio is ${round(all.ratio, 2)} (${all.p98} d ÷ ${all.p50} d), ${fat ? 'above' : 'at or below'} the limit of ${TAIL_LIMIT} – the team has a ${fat ? 'FAT' : 'THIN'} tail.`,
    `What it means: half of the items finish within ${all.p50} days, and 98% within ${all.p98} days – the slowest items take about ${times}× as long as a typical one.`,
    fat
      ? 'Interpretation: a few items take much longer than the rest, so a forecast or a promise based on the typical cycle time is risky. ' +
        'Look at the items in the tail on the scatterplot (top of the chart): why did they wait – blocked, too big, waiting for others? ' +
        'Splitting big items, limiting work in progress and acting on aging items early usually make the tail thinner.'
      : 'Interpretation: even the slowest items stay reasonably close to the typical one, so the process is predictable ' +
        'and the percentiles (e.g. the 85th as an SLE) can be trusted for forecasts and commitments. Keep watching the items above the 85th percentile.'
  ];
  if (all.n < 50) {
    lines.push(`Note: only ${all.n} items – with fewer than 50 items the 98th percentile is almost the slowest single item, so treat the result with care.`);
  }
  verdict.className = 'tail-verdict ' + (fat ? 'fat' : 'thin');
  verdict.replaceChildren(...lines.map(t => el('p', '', t)));

  // Per type (only types that have items).
  const rows = [['All items', done], ['PBIs', done.filter(i => i.type === 'US')], ['Bugs', done.filter(i => i.type === 'Defect')]]
    .map(([name, list]) => ({ name, ...tailStats(list.map(i => i.ct)) }))
    .filter(r => r.n && r.ratio !== null);
  renderTable('tailTable', [
    { label: 'Group', value: r => r.name },
    { label: 'Items', value: r => r.n, num: true },
    { label: 'P50', value: r => r.p50 + ' d', sortValue: r => r.p50, num: true },
    { label: 'P98', value: r => r.p98 + ' d', sortValue: r => r.p98, num: true },
    { label: 'Tail ratio', value: r => round(r.ratio, 2), num: true },
    { label: 'Tail', value: r => (r.ratio > TAIL_LIMIT ? 'Fat – unpredictable' : 'Thin – predictable') + (r.n < 50 ? ' (few items)' : '') }
  ], rows);
}

/* =========================================================
   TAB: STORY POINTS vs CYCLE TIME – do estimates predict duration?
   ========================================================= */
function renderStoryPoints() {
  // The filter bar (Iteration / Week) decides which items are used.
  // Bugs are always left out: they have no story points.
  const { items } = filterBarSelection('sp');
  const finished  = items.filter(i => i.type === 'US' && i.ct !== null);
  const estimated = finished.filter(i => i.effort !== null);
  const unestimatedStories = finished.filter(i => i.effort === null).length;
  const r = pearson(estimated.map(i => i.effort), estimated.map(i => i.ct));

  renderKpis('spKpis', [
    { label: 'Estimated PBIs', value: estimated.length,
      hint: estimated.length ? `${unestimatedStories} PBIs without estimate` : 'no items with story points in this selection' },
    { label: 'Correlation (r)',   value: round(r, 2), hint: describeCorrelation(r), color: Math.abs(r) < 0.3 ? 'amber' : 'teal' },
    { label: 'Explained by size', value: Math.round(r * r * 100) + '%', hint: 'of cycle-time variation (r²)' },
    { label: 'Avg days per point', value: round(sum(estimated.map(i => i.ct)) / (sum(estimated.map(i => i.effort)) || 1)) }
  ]);

  // Scatter: small sideways offset ("jitter") so stacked dots with equal values stay visible.
  const sizes = [...new Set(estimated.map(i => i.effort))].sort((a, b) => a - b);
  const counter = {};
  const points = estimated.map(i => {
    const key = i.effort + '|' + i.ct;
    const n = (counter[key] = (counter[key] || 0) + 1) - 1;
    return { x: i.effort + (n % 2 ? 1 : -1) * Math.ceil(n / 2) * 0.12, y: i.ct, id: i.id, sp: i.effort };
  });

  drawChart('spScatter', {
    type: 'scatter',
    data: { datasets: [{ label: 'PBI', data: points, backgroundColor: 'rgba(46,109,164,.7)', pointRadius: 6 }] },
    options: {
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: ctx => `#${ctx.raw.id}: ${ctx.raw.sp} SP, ${ctx.raw.y} days` } }
      },
      scales: {
        x: { type: 'linear', min: 0, ticks: { stepSize: 1 }, title: { display: true, text: 'Story points' } },
        y: { beginAtZero: true, title: { display: true, text: 'Cycle time (days)' } }
      }
    }
  });

  // Median and 85th percentile per size
  const ctFor = sp => estimated.filter(i => i.effort === sp).map(i => i.ct);
  drawChart('spBar', {
    type: 'bar',
    data: {
      labels: sizes.map(s => s + ' SP'),
      datasets: [
        { label: 'Median',          data: sizes.map(s => percentile(ctFor(s), 50)), backgroundColor: COLORS.blue },
        { label: '85th percentile', data: sizes.map(s => percentile(ctFor(s), 85)), backgroundColor: COLORS.amber }
      ]
    },
    options: { scales: { y: { beginAtZero: true, title: { display: true, text: 'Days' } } } }
  });

  renderTable('spTable', statColumns('Story points'),
    sizes.map(s => ({ name: s + ' SP', sort: s, list: ctFor(s) })));
}

/* =========================================================
   TAB: PBI ANALYSIS – PBIs: velocity, size, waves
   ========================================================= */
function renderPbi() {
  const { weeks, items } = filtered();
  const pbis = items.filter(i => i.type === 'US');
  const points = pbis.map(i => i.effort || 0);
  const iterations = iterationsOf(weeks);
  const spPerIter = iterations.map(n => sum(pbis.filter(i => i.iteration === n).map(i => i.effort || 0)));

  renderKpis('pbiKpis', [
    { label: 'PBIs delivered',      value: pbis.length },
    { label: 'Story points',        value: sum(points) },
    { label: 'Avg size',            value: round(mean(pbis.filter(i => i.effort !== null).map(i => i.effort))) + ' SP' },
    { label: 'Avg velocity',        value: round(mean(spPerIter)) + ' SP', hint: 'per iteration' },
    { label: 'Median cycle time',   value: median(pbis.map(i => i.ct).filter(v => v !== null)) + ' d' }
  ]);

  // Velocity: story points (bars) + number of PBIs (line, right axis)
  const avgVelocity = mean(spPerIter);
  drawChart('pbiVelocity', {
    type: 'bar',
    data: {
      labels: iterations.map(i => 'Iteration ' + i),
      datasets: [
        { label: 'Story points', data: spPerIter, backgroundColor: COLORS.blue, yAxisID: 'y' },
        { type: 'line', label: 'PBIs', data: iterations.map(n => pbis.filter(i => i.iteration === n).length),
          borderColor: COLORS.teal, backgroundColor: COLORS.teal, yAxisID: 'y2', tension: 0.2, order: -1 },
        { ...referenceLine('Avg velocity (' + round(avgVelocity) + ')', avgVelocity, iterations.length, COLORS.amber), yAxisID: 'y' }
      ]
    },
    options: {
      scales: {
        y:  { beginAtZero: true, title: { display: true, text: 'Story points' } },
        y2: { beginAtZero: true, position: 'right', grid: { drawOnChartArea: false }, ticks: { precision: 0 }, title: { display: true, text: 'PBIs' } }
      }
    }
  });

  // How many stories of each size
  const sizes = [...new Set(pbis.filter(i => i.effort !== null).map(i => i.effort))].sort((a, b) => a - b);
  const labels = sizes.map(s => s + ' SP');
  const counts = sizes.map(s => pbis.filter(i => i.effort === s).length);
  const unestimated = pbis.filter(i => i.effort === null).length;
  if (unestimated) { labels.push('No estimate'); counts.push(unestimated); }
  drawChart('pbiSize', {
    type: 'bar',
    data: { labels, datasets: [{ label: 'PBIs', data: counts, backgroundColor: COLORS.teal }] },
    options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } }
  });

  // By wave: PBIs and story points
  const waves = wavesOf(weeks);
  drawChart('pbiWave', {
    type: 'bar',
    data: {
      labels: waves,
      datasets: [
        { label: 'PBIs',         data: waves.map(w => pbis.filter(i => i.wave === w).length), backgroundColor: COLORS.navy },
        { label: 'Story points', data: waves.map(w => sum(pbis.filter(i => i.wave === w).map(i => i.effort || 0))), backgroundColor: COLORS.light }
      ]
    },
    options: { scales: { y: { beginAtZero: true } } }
  });

  // Top 10 by cycle time
  const top = [...pbis].filter(i => i.ct !== null).sort((a, b) => b.ct - a.ct).slice(0, 10);
  renderTable('pbiTop', [
    { label: 'ID',     value: r => r.id, num: true, sortValue: r => Number(r.id) },
    { label: 'Wave',   value: r => r.wave },
    { label: 'Open',   value: r => formatDate(r.open),  sortValue: r => r.open },
    { label: 'Close',  value: r => formatDate(r.close), sortValue: r => r.close },
    { label: 'Days',   value: r => r.ct, num: true },
    { label: 'SP',     value: r => r.effort ?? '–', num: true, sortValue: r => r.effort ?? -1 }
  ], top);
}

/* =========================================================
   TAB: BUGS – bug volume, share and speed
   ========================================================= */
function renderBugs() {
  const { weeks, items } = filtered();
  const bugs = items.filter(i => i.type === 'Defect');
  const bugCt = bugs.map(i => i.ct).filter(v => v !== null);
  const usCt  = items.filter(i => i.type === 'US').map(i => i.ct).filter(v => v !== null);

  renderKpis('bugKpis', [
    { label: 'Bugs closed',     value: bugs.length },
    { label: 'Bug share',       value: (items.length ? Math.round(bugs.length / items.length * 100) : 0) + '%', hint: 'of all finished items' },
    { label: 'Median bug CT',   value: (bugCt.length ? median(bugCt) : '–') + ' d', hint: 'PBIs: ' + median(usCt) + ' d' },
    { label: '85th % bug CT',   value: (bugCt.length ? percentile(bugCt, 85) : '–') + ' d' },
    { label: 'Weeks with bugs', value: new Set(bugs.map(b => b.week)).size + ' / ' + weeks.length }
  ]);

  const tp = weeklyThroughput(weeks, items);
  drawChart('bugWeek', {
    type: 'bar',
    data: {
      labels: tp.map(t => t.week.name),
      datasets: [{ label: 'Bugs', data: tp.map(t => t.defects), backgroundColor: COLORS.red }]
    },
    plugins: [iterationBrackets], // brackets under the weeks, like on Throughput
    options: {
      layout: { padding: { bottom: 34 } }, // room for the brackets
      plugins: { legend: { display: false }, iterationBrackets: { groups: iterationGroups(weeks) } },
      scales: {
        // Short labels ("W5" instead of "Week 5") so they fit in the half-width card; the tooltip shows the full name.
        x: { ticks: { maxRotation: 0, autoSkip: false, callback(v) { return String(this.getLabelForValue(v)).replace(/^Week\s*/i, 'W'); } } },
        y: { beginAtZero: true, ticks: { precision: 0 } }
      }
    }
  });

  // Per wave: stacked US vs defects; tooltip shows the defect percentage.
  const waves = wavesOf(weeks);
  const usPerWave  = waves.map(w => items.filter(i => i.wave === w && i.type === 'US').length);
  const bugPerWave = waves.map(w => bugs.filter(i => i.wave === w).length);
  drawChart('bugWave', {
    type: 'bar',
    data: {
      labels: waves,
      datasets: [
        { label: 'PBIs', data: usPerWave,  backgroundColor: COLORS.blue, stack: 's' },
        { label: 'Bugs',      data: bugPerWave, backgroundColor: COLORS.red,  stack: 's' }
      ]
    },
    options: {
      scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
      plugins: {
        tooltip: {
          callbacks: {
            footer: ctx => {
              const i = ctx[0].dataIndex, total = usPerWave[i] + bugPerWave[i];
              return 'Bug share: ' + (total ? Math.round(bugPerWave[i] / total * 100) : 0) + '%';
            }
          }
        }
      }
    }
  });

  renderTable('bugTable', [
    { label: 'ID',        value: r => r.id, num: true, sortValue: r => Number(r.id) },
    { label: 'Wave',      value: r => r.wave },
    { label: 'Iteration', value: r => r.iteration, num: true },
    { label: 'Week',      value: r => r.week, sortValue: r => r.weekStart },
    { label: 'Open',      value: r => formatDate(r.open),  sortValue: r => r.open },
    { label: 'Close',     value: r => formatDate(r.close), sortValue: r => r.close },
    { label: 'Cycle time (days)', value: r => r.ct, num: true }
  ], bugs);
}

/* Start on the Data tab. */
renderCurrentTab();
