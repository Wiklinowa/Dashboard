/* =========================================================
   Item analysis tab
   Joins the "All" sheet (CT, Effort, Iteration, Type, Wave, Title)
   with the "StatusLog" sheet (ID, Status, Start, Reason) by ID and shows
   how long each item spent in each status.

   Rules (agreed with the team):
   - StatusLog is sorted by ID, then Start.
   - Days in a status = Start of the next row − Start of this row (calendar days).
     The last status ends at the "Done" row, or at Close from "All" when there is no Done row.
   - All segments of the same status are added up per item.
   - Cycle time = CT from "All". A warning is shown when it differs from
     (Done − first Committed + 1).
   - SLE = 85th percentile of CT of all items in the file (filters do not change it).
   ========================================================= */

/* ---------- Statuses and their colours (the same everywhere on this page) ---------- */
const STATUSES = ['Committed', 'Blocked', 'Testing', 'Business Validation'];   // statuses that have a duration
const DONE = 'Done';                                                           // end marker, no duration
const STATUS_COLORS = {
  'Committed':           '#2E6DA4',  // blue
  'Blocked':             '#E0395A',  // red
  'Testing':             '#E3C53E',  // yellow
  'Business Validation': '#7B5EA7'   // purple
};

// Flow efficiency: share of status days in which the item was actively worked on.
// Active = Committed + Testing. Waiting = Blocked + Business Validation.
const ACTIVE_STATUSES = ['Committed', 'Testing'];
const flowEfficiency = (days, total) => (total ? Math.round(100 * sum(ACTIVE_STATUSES.map(s => days[s])) / total) : null);
const pctText = v => (v === null ? '–' : v + '%');

/** Whole calendar days between two UTC dates. */
const daysBetween = (from, to) => Math.round((to - from) / DAY_MS);

/** Find the official spelling of a status name ("business  validation" -> "Business Validation"). */
function normaliseStatus(name) {
  const key = name.replace(/\s+/g, ' ').trim().toLowerCase();
  return [...STATUSES, DONE].find(s => s.toLowerCase() === key) || null;
}

/* ---------- 1. Build one record per item + the data quality warnings ---------- */

/**
 * Returns { pbis: [...], warnings: [...], sle }.
 * Each item = { id, title, type, wave, iteration, effort, ct, close,
 *              segments: [{ status, start, end, days, reason }],
 *              days: { status: total }, totalDays, blockedDays, reason, doneDate, history }
 * Cached until a new file is loaded.
 */
let itemAnalysisCache = null;
function buildItemAnalysis() {
  if (itemAnalysisCache && itemAnalysisCache.data === state.data) return itemAnalysisCache;

  const warnings = [];
  const log = state.data.statusLog || [];
  const itemsById = new Map(state.data.items.map(i => [String(i.id), i]));

  // Group the log rows per ID (original sheet order kept for the "dates out of order" check).
  const logById = groupBy(log, e => e.id);

  // Check: status names outside the allowed list.
  log.filter(e => !normaliseStatus(e.status)).forEach(e =>
    warnings.push(`Row ${e.row}: item ${e.id} has an unknown status “${e.status || '(empty)'}” – it is ignored.`));
  log.filter(e => !e.start).forEach(e =>
    warnings.push(`Row ${e.row}: item ${e.id} has no valid Start date – the row is ignored.`));

  // Check: IDs in StatusLog but not in "All", and the other way round.
  Object.keys(logById).filter(id => !itemsById.has(id)).forEach(id =>
    warnings.push(`Item ${id} is in StatusLog but not in the “All” sheet – it is not shown.`));
  const notInLog = [...itemsById.keys()].filter(id => !logById[id]);
  if (notInLog.length) {
    warnings.push(`${notInLog.length} item${notInLog.length === 1 ? '' : 's'} in the “All” sheet ${notInLog.length === 1 ? 'has' : 'have'} no StatusLog rows and ${notInLog.length === 1 ? 'is' : 'are'} not shown: ` +
      notInLog.join(', ') + '.');
  }

  const pbis = [];
  Object.entries(logById).forEach(([id, rawRows]) => {
    const item = itemsById.get(id);
    if (!item) return;

    // Check: dates out of order in the sheet (before we sort them).
    const valid = rawRows.filter(e => e.start && normaliseStatus(e.status));
    for (let i = 1; i < valid.length; i++) {
      if (valid[i].start < valid[i - 1].start) {
        warnings.push(`Item ${id}: dates are out of order in the sheet (row ${valid[i].row} is earlier than row ${valid[i - 1].row}). Rows were sorted by Start.`);
        break;
      }
    }

    // Sort by Start (same date: keep sheet order).
    const rows = valid
      .map(e => ({ ...e, status: normaliseStatus(e.status) }))
      .sort((a, b) => a.start - b.start || a.row - b.row);

    const doneIndex = rows.findIndex(e => e.status === DONE);
    const firstCommitted = rows.find(e => e.status === 'Committed');

    // Check: missing Done / missing Committed.
    if (doneIndex < 0) {
      warnings.push(`Item ${id}: no “Done” row – the last status ends at Close from the “All” sheet` +
        (item.close ? ` (${formatDate(item.close)}).` : ', but Close is empty too.'));
    }
    if (!firstCommitted) warnings.push(`Item ${id}: no “Committed” row.`);
    if (firstCommitted && rows[0].status !== 'Committed') {
      warnings.push(`Item ${id}: has status “${rows[0].status}” before the first “Committed”.`);
    }
    if (doneIndex >= 0 && doneIndex < rows.length - 1) {
      warnings.push(`Item ${id}: has ${rows.length - 1 - doneIndex} row(s) after “Done” – they are ignored.`);
    }

    // The moment the work ended: the Done row, otherwise Close from "All".
    const working = doneIndex >= 0 ? rows.slice(0, doneIndex) : rows;
    const endDate = doneIndex >= 0 ? rows[doneIndex].start : item.close;

    // Segments: each row lasts until the next row (or until the end date).
    const segments = working.map((e, i) => {
      const end = i + 1 < working.length ? working[i + 1].start : endDate;
      return {
        status: e.status, start: e.start, end: end || e.start,
        days: end ? Math.max(0, daysBetween(e.start, end)) : 0,
        reason: e.reason
      };
    });

    const days = Object.fromEntries(STATUSES.map(s => [s, 0]));
    segments.forEach(s => { days[s.status] += s.days; });
    const totalDays = sum(Object.values(days));

    // Check: CT in "All" against the CT calculated from StatusLog.
    if (firstCommitted && endDate && item.ct !== null) {
      const calculated = daysBetween(firstCommitted.start, endDate) + 1;
      if (calculated !== item.ct) {
        warnings.push(`Item ${id}: CT in “All” is ${item.ct} days, but StatusLog gives ${calculated} days ` +
          `(${formatDate(endDate)} − ${formatDate(firstCommitted.start)} + 1).`);
      }
    }

    // Reason shown on the timeline: reasons of Blocked entries, otherwise the last reason given.
    const blockedReasons = [...new Set(segments.filter(s => s.status === 'Blocked' && s.reason).map(s => s.reason))];
    const anyReason = [...segments].reverse().find(s => s.reason);

    pbis.push({
      id, title: item.title, type: item.type, wave: item.wave, iteration: item.iteration,
      effort: item.effort, ct: item.ct, close: item.close,
      segments, days, totalDays,
      blockedDays: days['Blocked'],
      flowEff: flowEfficiency(days, totalDays),
      reason: blockedReasons.length ? blockedReasons.join(', ') : (anyReason ? anyReason.reason : ''),
      doneDate: endDate,
      hasDone: doneIndex >= 0,
      history: rows
    });
  });

  // SLE = 85th percentile of CT over all items of the dataset (with or without StatusLog).
  const sle = teamSle();

  itemAnalysisCache = { data: state.data, pbis, warnings, sle };
  return itemAnalysisCache;
}

/* ---------- 2. Filters (the same bar as on Cycle Time) ---------- */

wireFilterBar('ia', () => renderItemAnalysis());
document.getElementById('iaSort').addEventListener('change', () => renderItemAnalysis());

/** Last day of a week (Week end, or 6 days after Week start when Week end is empty). */
const weekEnd = w => w.end || addDays(w.start, 6);

/**
 * items left after the Wave filter and this page's filter bar.
 * A item is kept when it was in progress in at least one chosen week.
 * Returns { weeks, pbis }.
 */
function itemAnalysisSelection(pbis) {
  // Fills the Iteration / Week / Effort lists and gives the chosen weeks.
  const { weeks } = filterBarSelection('ia');
  const type = document.getElementById('iaType').value;
  const effort = document.getElementById('iaEffort').value;

  const inWeeks = p => p.segments.length && weeks.some(w =>
    p.segments[0].start <= weekEnd(w) && p.doneDate >= w.start);

  return {
    weeks,
    pbis: pbis.filter(p =>
      (state.wave === 'ALL' || p.wave === state.wave) && inWeeks(p) &&
      (type === 'ALL' || p.type === type) &&
      (effort === 'ALL' || (effort === 'NONE' ? p.effort === null : String(p.effort) === effort)))
  };
}

/**
 * Days per status in each week, counted day by day:
 * a segment from 9 Jan to 16 Jan counts the days 9…15 Jan, each in its own week.
 */
function statusDaysPerWeek(weeks, pbis) {
  return weeks.map(w => {
    const days = Object.fromEntries(STATUSES.map(s => [s, 0]));
    const from = w.start.getTime(), to = weekEnd(w).getTime();
    pbis.forEach(p => p.segments.forEach(s => {
      for (let t = s.start.getTime(); t < s.end.getTime(); t += DAY_MS) {
        if (t >= from && t <= to) days[s.status]++;
      }
    }));
    return { week: w, days, total: sum(Object.values(days)) };
  });
}

/* ---------- 3. Draw the page ---------- */

let iaSelectedId = null;   // item shown in the detail panel

function renderItemAnalysis() {
  const hasLog = !!state.data.statusLog;
  document.getElementById('iaNoLog').hidden = hasLog;
  document.getElementById('iaPage').hidden = !hasLog;
  if (!hasLog) return;

  const { pbis, warnings, sle } = buildItemAnalysis();
  const { weeks, pbis: shown } = itemAnalysisSelection(pbis);

  renderItemKpis(shown, sle);
  renderItemWarnings(warnings);

  // One group per iteration (in order).
  const byIteration = groupBy(shown, p => p.iteration);
  const iterations = Object.keys(byIteration).map(Number).sort((a, b) => a - b);
  const groups = iterations.map(n => {
    const list = byIteration[n];
    const days = Object.fromEntries(STATUSES.map(s => [s, sum(list.map(p => p.days[s]))]));
    return { iteration: n, count: list.length, days, total: sum(Object.values(days)) };
  });

  renderStatusShare(statusDaysPerWeek(weeks, shown));
  renderShareNote(shown);
  renderAverageDays(groups);
  renderTimeline(shown, sle);
  renderItemDetail(shown, sle);
  renderCfd(shown, weeks);
  renderBlockedPareto(shown);
}

/** KPI cards: number of items, median CT, SLE, total days, % time Blocked. */
function renderItemKpis(shown, sle) {
  const cts = shown.map(p => p.ct).filter(v => v !== null);
  const totalDays = sum(shown.map(p => p.totalDays));
  const blocked = sum(shown.map(p => p.blockedDays));
  renderKpis('iaKpis', [
    { label: 'Items', value: shown.length, hint: 'with a status history' },
    { label: 'Median CT', value: cts.length ? median(cts) + ' d' : '–', hint: 'cycle time, 50%', color: 'teal' },
    { label: 'SLE (P85)', value: sle + ' d', hint: '85% of all items finish within', color: 'amber' },
    { label: 'Total days', value: totalDays, hint: 'sum of all status days' },
    { label: '% time Blocked', value: totalDays ? round(100 * blocked / totalDays) + '%' : '–',
      hint: blocked + ' blocked days', color: 'red' },
    { label: 'Flow efficiency', value: pctText(flowEfficiency(
        Object.fromEntries(STATUSES.map(s => [s, sum(shown.map(p => p.days[s]))])), totalDays)),
      hint: 'active days (Committed + Testing)', color: 'teal' }
  ]);
}

/** The data quality list (collapsible, never stops the page). */
function renderItemWarnings(warnings) {
  const box = document.getElementById('iaWarnings');
  box.classList.toggle('ok', warnings.length === 0);
  box.querySelector('summary').textContent = warnings.length
    ? `⚠ Data quality: ${warnings.length} warning${warnings.length === 1 ? '' : 's'}`
    : '✓ Data quality: no problems found';
  box.querySelector('ul').replaceChildren(...warnings.map(w => el('li', '', w)));
}

/** Build a simple HTML table: header row + body rows of cells (text or Node). */
function fillSimpleTable(tableId, headers, rows) {
  const table = document.getElementById(tableId);
  const head = el('thead'), headRow = el('tr');
  headers.forEach(h => headRow.append(el('th', '', h)));
  head.append(headRow);
  const body = el('tbody');
  rows.forEach(cells => {
    const tr = el('tr');
    cells.forEach(c => {
      const td = el('td');
      c instanceof Node ? td.append(c) : (td.textContent = c);
      tr.append(td);
    });
    body.append(tr);
  });
  table.replaceChildren(head, body);
}

/** Section 3: 100% stacked bars per week (with iteration brackets) + table with days, % and ↑ ↓ against the previous week. */
function renderStatusShare(weekRows) {
  const share = (r, s) => (r.total ? 100 * r.days[s] / r.total : 0);

  drawChart('iaShareChart', {
    type: 'bar',
    data: {
      labels: weekRows.map(r => r.week.name),
      datasets: STATUSES.map(s => ({
        label: s, backgroundColor: STATUS_COLORS[s], maxBarThickness: 90,
        data: weekRows.map(r => round(share(r, s)))
      }))
    },
    plugins: [iterationBrackets],
    options: {
      maintainAspectRatio: false,
      layout: { padding: { bottom: 34 } }, // room for the iteration brackets
      scales: {
        x: { stacked: true, ticks: { maxRotation: 0, autoSkip: false, font: { size: 13 } } },
        y: { stacked: true, min: 0, max: 110, ticks: { stepSize: 10, callback: v => (v <= 100 ? v + '%' : ''), font: { size: 13 } } } // 110 = room above the 100% bars
      },
      plugins: {
        iterationBrackets: { groups: iterationGroups(weekRows.map(r => r.week)) },
        legend: { labels: { font: { size: 14 } } },
        tooltip: { callbacks: {
          afterTitle: c => {
            const w = weekRows[c[0].dataIndex].week;
            return 'Iteration ' + w.iteration + ' · ' + formatDate(w.start) + ' – ' + formatDate(weekEnd(w));
          },
          label: c => `${c.dataset.label}: ${c.raw}% (${weekRows[c.dataIndex].days[c.dataset.label]} days)`
        } }
      }
    }
  });

  // Table: one row per week that has status days (empty weeks are left out to keep it short),
  // one column per status ("12 d" + "34% ↑ 5 pp" compared with the previous week in the table).
  const withData = weekRows.filter(r => r.total > 0);
  fillSimpleTable('iaShareTable', ['Week', ...STATUSES, 'Total days'], withData.map((r, index) => {
    const previous = withData[index - 1];
    const name = el('span', '', r.week.name);
    name.append(el('span', 'sub', 'Iteration ' + r.week.iteration + ' · ' + formatShortDate(r.week.start)));
    return [name, ...STATUSES.map(s => {
      const cell = el('span', '', r.days[s] + ' d');
      const pct = el('span', 'sub', r.total ? round(share(r, s)) + '%' : '–');
      if (r.total && previous && previous.total) {
        const diff = round(share(r, s) - share(previous, s));
        pct.append(diff > 0 ? el('span', 'arrow-up', ` ↑ ${diff} pp`)
                 : diff < 0 ? el('span', 'arrow-down', ` ↓ ${Math.abs(diff)} pp`)
                 : el('span', 'arrow-same', ' = 0 pp'));
      }
      cell.append(pct);
      return cell;
    }), String(r.total)];
  }));
}

/** Note under the week chart: status days that fall outside every week of the "All" sheet. */
function renderShareNote(shown) {
  const allWeeks = filtered().weeks;
  let outside = 0;
  shown.forEach(p => p.segments.forEach(s => {
    for (let t = s.start.getTime(); t < s.end.getTime(); t += DAY_MS) {
      if (!allWeeks.some(w => t >= w.start.getTime() && t <= weekEnd(w).getTime())) outside++;
    }
  }));
  document.getElementById('iaShareNote').textContent = outside
    ? `Note: ${outside} status day${outside === 1 ? '' : 's'} fall${outside === 1 ? 's' : ''} before the first or after the last week of the “All” sheet and ${outside === 1 ? 'is' : 'are'} not in this chart.`
    : '';
}

/** Section 5: average days per status per item, per iteration (grouped bars + table). */
function renderAverageDays(groups) {
  const avg = (g, s) => round(g.days[s] / g.count);

  drawChart('iaAvgChart', {
    type: 'bar',
    data: {
      labels: groups.map(g => 'Iteration ' + g.iteration),
      datasets: STATUSES.map(s => ({
        label: s, backgroundColor: STATUS_COLORS[s], maxBarThickness: 90, data: groups.map(g => avg(g, s))
      }))
    },
    options: {
      maintainAspectRatio: false,
      scales: {
        x: { ticks: { font: { size: 14 } } },
        y: { beginAtZero: true, title: { display: true, text: 'Average days per item' }, ticks: { font: { size: 13 } } }
      },
      plugins: {
        legend: { labels: { font: { size: 14 } } },
        tooltip: { callbacks: { label: c => `${c.dataset.label}: ${c.raw} days per item` } }
      }
    }
  });

  fillSimpleTable('iaAvgTable', ['Iteration', 'Items', ...STATUSES, 'Total', 'Flow efficiency'],
    groups.map(g => ['Iteration ' + g.iteration, String(g.count),
      ...STATUSES.map(s => String(avg(g, s))), String(round(g.total / g.count)),
      pctText(flowEfficiency(g.days, g.total))]));
}

/* ---------- 4. item timeline (Gantt-style, plain HTML) ---------- */

// One shared tooltip for all timeline segments.
const iaTip = el('div', 'tl-tip');
iaTip.hidden = true;
document.body.append(iaTip);

function sortPbis(list) {
  const how = document.getElementById('iaSort').value;
  const byId = (a, b) => a.id.localeCompare(b.id, undefined, { numeric: true });
  return [...list].sort(
    how === 'blocked' ? (a, b) => b.blockedDays - a.blockedDays || byId(a, b) :
    how === 'done'    ? (a, b) => (a.doneDate || Infinity) - (b.doneDate || Infinity) || byId(a, b) :
                        (a, b) => (b.ct ?? -1) - (a.ct ?? -1) || byId(a, b));
}

function renderTimeline(shown, sle) {
  // Legend
  document.getElementById('iaLegend').replaceChildren(...STATUSES.map(s => {
    const item = el('span'), swatch = el('i');
    swatch.style.background = STATUS_COLORS[s];
    item.append(swatch, document.createTextNode(s));
    return item;
  }), (() => {
    const item = el('span'), mark = el('i', 'tl-done-key');
    mark.style.background = 'var(--navy)';
    mark.style.transform = 'rotate(45deg) scale(.8)';
    item.append(mark, document.createTextNode('Done (or Close)'));
    return item;
  })());

  const box = document.getElementById('iaTimeline');
  if (!shown.length) {
    box.replaceChildren(el('p', 'muted', 'No items match the filters.'));
    return;
  }

  // Shared date axis: from the earliest start to the latest end.
  const first = Math.min(...shown.flatMap(p => p.segments.map(s => s.start.getTime())));
  const last = Math.max(...shown.flatMap(p => p.segments.map(s => s.end.getTime())));
  const span = Math.max(last - first, DAY_MS);
  const pos = date => (100 * (date.getTime() - first) / span) + '%';

  // Axis ticks: about 6 dates, plus light grid lines.
  const ticks = [];
  const stepDays = Math.max(1, Math.ceil(span / DAY_MS / 6));
  for (let t = first; t <= last; t += stepDays * DAY_MS) ticks.push(new Date(t));
  const gridLines = () => ticks.map(t => { const g = el('div', 'tl-grid'); g.style.left = pos(t); return g; });

  // Header row
  const head = el('div', 'tl-row tl-head');
  const axis = el('div', 'tl-axis');
  ticks.forEach(t => { const s = el('span', '', formatShortDate(t)); s.style.left = pos(t); axis.append(s); });
  head.append(el('div', '', 'Item'), axis, el('div', 'tl-num', 'Effort'), el('div', 'tl-num', 'CT'),
    el('div', 'tl-num', 'Blocked'), el('div', 'tl-num', 'Flow eff.'), el('div', '', 'Reason'));

  const rows = sortPbis(shown).map(p => {
    const exceptional = p.ct !== null && p.ct > sle;
    const row = el('div', 'tl-row tl-pbi' + (exceptional ? ' exceptional' : '') + (p.id === iaSelectedId ? ' selected' : ''));
    row.dataset.id = p.id;
    row.title = 'Click to see the full status history';

    const label = el('div', 'tl-label');
    label.append(el('b', '', p.id));
    if (exceptional) label.append(el('span', 'flag', '▲ above SLE'));
    if (p.title) label.append(el('span', 'tl-title', p.title));

    const track = el('div', 'tl-track');
    track.append(...gridLines());
    p.segments.forEach(s => {
      const seg = el('div', 'tl-seg');
      seg.style.left = pos(s.start);
      seg.style.width = (100 * (s.end - s.start) / span) + '%';
      seg.style.background = STATUS_COLORS[s.status];
      seg.dataset.tip = `${s.status}\n${formatDate(s.start)} → ${formatDate(s.end)}\n${s.days} day${s.days === 1 ? '' : 's'}` +
        (s.reason ? `\nReason: ${s.reason}` : '');
      track.append(seg);
    });
    if (p.doneDate) {
      const done = el('div', 'tl-done');
      done.style.left = pos(p.doneDate);
      done.dataset.tip = (p.hasDone ? 'Done' : 'End = Close from “All” (no Done row)') + `\n${formatDate(p.doneDate)}`;
      track.append(done);
    }

    row.append(label, track,
      el('div', 'tl-num', p.effort === null ? '–' : p.effort + ' SP'),
      el('div', 'tl-num', p.ct === null ? '–' : p.ct + ' d'),
      el('div', 'tl-num', p.blockedDays + ' d'),
      el('div', 'tl-num', pctText(p.flowEff)),
      el('div', 'tl-reason', p.reason || '–'));
    if (p.reason) row.lastChild.title = p.reason;
    return row;
  });

  box.replaceChildren(head, ...rows);
}

// Tooltip on the timeline segments.
const iaTimelineBox = document.getElementById('iaTimeline');
iaTimelineBox.addEventListener('mousemove', event => {
  const target = event.target.closest('[data-tip]');
  if (!target) { iaTip.hidden = true; return; }
  iaTip.textContent = target.dataset.tip;
  iaTip.hidden = false;
  const x = Math.min(event.clientX + 14, window.innerWidth - iaTip.offsetWidth - 8);
  iaTip.style.left = x + 'px';
  iaTip.style.top = (event.clientY + 16) + 'px';
});
iaTimelineBox.addEventListener('mouseleave', () => { iaTip.hidden = true; });

// Click a item -> show (or hide, on a second click) its detail panel.
iaTimelineBox.addEventListener('click', event => {
  const row = event.target.closest('.tl-pbi');
  if (!row) return;
  iaSelectedId = iaSelectedId === row.dataset.id ? null : row.dataset.id;
  renderItemAnalysis();
  if (iaSelectedId) document.getElementById('iaDetail').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

/* ---------- 5. Detail panel: the full status history of one item ---------- */

function renderItemDetail(shown, sle) {
  const panel = document.getElementById('iaDetail');
  const p = shown.find(x => x.id === iaSelectedId);
  panel.hidden = !p;
  if (!p) return;

  const head = el('div', 'card-head');
  head.append(el('h2', '', 'Item ' + p.id + (p.title ? ' – ' + p.title : '')));
  const close = el('button', 'btn btn-light', 'Close');
  close.addEventListener('click', () => { iaSelectedId = null; renderItemAnalysis(); });
  head.append(close);

  const facts = el('div', 'detail-facts');
  [['Type', typeName(p.type)], ['Iteration', p.iteration], ['Wave', p.wave],
   ['Effort', p.effort === null ? '–' : p.effort + ' SP'],
   ['CT', p.ct === null ? '–' : p.ct + ' days' + (p.ct > sle ? ` (above SLE of ${sle})` : '')],
   ['Status days', p.totalDays], ['Blocked', p.blockedDays + ' days'], ['Flow efficiency', pctText(p.flowEff)]].forEach(([k, v]) => {
    const f = el('span'); f.append(el('b', '', k + ': '), document.createTextNode(v)); facts.append(f);
  });

  // History table: every row of StatusLog for this item, sorted by Start.
  const table = el('table', 'ia-table');
  table.id = 'iaDetailTable';
  panel.replaceChildren(head, facts, table);

  const segmentFor = new Map(p.segments.map((s, i) => [i, s]));
  let segIndex = 0;
  fillSimpleTable('iaDetailTable', ['#', 'Status', 'Start', 'End', 'Days', 'Reason'], p.history.map((e, i) => {
    const isDone = e.status === DONE;
    const seg = !isDone ? segmentFor.get(segIndex++) : null;
    const name = el('span');
    if (!isDone) {
      const dot = el('i'); dot.className = 'dot';
      dot.style.cssText = `display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:8px;background:${STATUS_COLORS[e.status]}`;
      name.append(dot);
    }
    name.append(document.createTextNode(e.status));
    return [String(i + 1), name, formatDate(e.start),
      seg ? formatDate(seg.end) + (i === p.history.length - 1 && !p.history.some(h => h.status === DONE) ? ' (Close)' : '') : '–',
      seg ? String(seg.days) : '–', e.reason || '–'];
  }));
}

/* ---------- 6. Cumulative Flow Diagram ---------- */

const CFD_DONE_COLOR = '#9AA9B9';

/**
 * For every day: how many items are in each status.
 * A item counts as Done from its Done date (or Close when there is no Done row).
 * Days are limited to the chosen weeks.
 */
function renderCfd(shown, weeks) {
  const starts = shown.filter(p => p.segments.length).map(p => p.segments[0].start.getTime());
  if (!starts.length || !weeks.length) { drawChart('iaCfdChart', { type: 'line', data: { labels: [], datasets: [] } }); return; }
  const ends = shown.map(p => p.doneDate.getTime());
  const from = Math.max(Math.min(...starts), weeks[0].start.getTime());
  // +1 day so the last step (e.g. the final Done) is visible
  const to = Math.min(Math.max(...ends) + DAY_MS, weekEnd(weeks[weeks.length - 1]).getTime());

  const days = [];
  for (let t = from; t <= to; t += DAY_MS) days.push(t);

  // Status of one item on day t (null = not started yet).
  const statusOn = (p, t) => {
    if (t >= p.doneDate.getTime()) return DONE;
    const seg = p.segments.find(s => t >= s.start.getTime() && t < s.end.getTime());
    return seg ? seg.status : null;
  };
  const counts = days.map(t => {
    const c = Object.fromEntries([...STATUSES, DONE].map(s => [s, 0]));
    shown.forEach(p => { const s = statusOn(p, t); if (s) c[s]++; });
    return c;
  });

  // Bottom to top: Done, Business Validation, Testing, Blocked, Committed.
  const bands = [DONE, 'Business Validation', 'Testing', 'Blocked', 'Committed'];
  drawChart('iaCfdChart', {
    type: 'line',
    data: {
      labels: days.map(t => formatShortDate(new Date(t))),
      datasets: bands.map((s, i) => {
        const color = s === DONE ? CFD_DONE_COLOR : STATUS_COLORS[s];
        return {
          label: s, data: counts.map(c => c[s]),
          borderColor: color, backgroundColor: color + 'CC',
          fill: i === 0 ? 'origin' : '-1', pointRadius: 0, borderWidth: 1, stepped: true
        };
      })
    },
    options: {
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: { ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 14, font: { size: 13 } } },
        y: { stacked: true, beginAtZero: true, ticks: { precision: 0, font: { size: 13 } }, title: { display: true, text: 'Items' } }
      },
      plugins: {
        legend: { reverse: true, labels: { font: { size: 14 } } },
        tooltip: { itemSort: (a, b) => b.datasetIndex - a.datasetIndex }
      }
    }
  });
}

/* ---------- 7. Pareto of Blocked reasons ---------- */

function renderBlockedPareto(shown) {
  // Add up the Blocked days per Reason (each Blocked segment counts once).
  const byReason = {};
  shown.forEach(p => p.segments.filter(s => s.status === 'Blocked').forEach(s => {
    const reason = s.reason || '(no reason given)';
    const r = byReason[reason] = byReason[reason] || { reason, days: 0, times: 0, pbis: new Set() };
    r.days += s.days; r.times++; r.pbis.add(p.id);
  }));
  const rows = Object.values(byReason).sort((a, b) => b.days - a.days || b.times - a.times);
  const total = sum(rows.map(r => r.days));
  let running = 0;
  rows.forEach(r => { r.share = total ? 100 * r.days / total : 0; running += r.days; r.cumulative = total ? 100 * running / total : 0; });

  drawChart('iaParetoChart', {
    type: 'bar',
    data: {
      labels: rows.map(r => r.reason),
      datasets: [
        { label: 'Blocked days', data: rows.map(r => r.days), backgroundColor: STATUS_COLORS['Blocked'], maxBarThickness: 90, order: 2 },
        { type: 'line', label: 'Cumulative %', data: rows.map(r => round(r.cumulative)), yAxisID: 'y1',
          borderColor: COLORS.navy, backgroundColor: COLORS.navy, pointRadius: 4, order: 1 }
      ]
    },
    options: {
      maintainAspectRatio: false,
      scales: {
        x: { ticks: { font: { size: 14 } } },
        y: { beginAtZero: true, ticks: { precision: 0, font: { size: 13 } }, title: { display: true, text: 'Blocked days' } },
        y1: { position: 'right', min: 0, max: 110, grid: { drawOnChartArea: false },
              ticks: { stepSize: 20, callback: v => (v <= 100 ? v + '%' : '') } }
      },
      plugins: { legend: { labels: { font: { size: 14 } } } }
    }
  });

  fillSimpleTable('iaParetoTable', ['Reason', 'Blocked days', 'Share', 'Cumulative', 'Times blocked', 'Items'],
    rows.map(r => [r.reason, String(r.days), round(r.share) + '%', round(r.cumulative) + '%', String(r.times), [...r.pbis].join(', ')]));

  // Short summary: which reasons cause (about) 80% of the blocked days.
  const top = [];
  for (const r of rows) { top.push(r); if (r.cumulative >= 80) break; }
  renderSummary('iaParetoSummary', !rows.length ? ['No Blocked time for the selected items.'] : [
    `${total} blocked day${total === 1 ? '' : 's'} in ${sum(rows.map(r => r.times))} blocking event${sum(rows.map(r => r.times)) === 1 ? '' : 's'}, ${rows.length} different reason${rows.length === 1 ? '' : 's'}.`,
    `The biggest cause is “${rows[0].reason}” with ${rows[0].days} days (${round(rows[0].share)}% of all blocked time).`,
    rows.length > 1
      ? `${top.map(r => '“' + r.reason + '”').join(' and ')} together cause ${round(top[top.length - 1].cumulative)}% of the blocked days – start improving there.`
      : 'Only one reason so far – removing it would remove all blocked time.'
  ]);
}
