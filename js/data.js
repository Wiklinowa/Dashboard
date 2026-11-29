/* =========================================================
   data.js – reads the Excel file IN THE BROWSER
   The file is never sent anywhere: FileReader reads it from
   your disk into memory, and SheetJS (XLSX) decodes it here.
   ========================================================= */

/**
 * Which Excel column holds which field.
 * Matching ignores upper/lower case and extra spaces, and several
 * alternative names are accepted, so small header changes still work.
 */
const COLUMN_NAMES = {
  wave:      ['wave'],
  iteration: ['iteration', 'sprint'],
  week:      ['week'],
  weekStart: ['week start', 'weekstart'],
  weekEnd:   ['week end', 'weekend'],
  type:      ['type', 'work item type'],
  id:        ['id'],
  open:      ['open', 'opened', 'start', 'created'],
  close:     ['close', 'closed', 'done', 'end'],
  ct:        ['ct', 'cycle time'],
  effort:    ['effort', 'story points', 'sp'],
  title:     ['title', 'name', 'summary']   // optional
};

/** Columns of the optional "StatusLog" sheet (used by the Item analysis tab). */
const STATUS_LOG_COLUMNS = {
  id:     ['id'],
  status: ['status', 'state'],
  start:  ['start', 'date', 'start date'],
  reason: ['reason', 'comment', 'note']
};

const REQUIRED_COLUMNS = ['week', 'type', 'id', 'open', 'close'];

/** Read a File object and return a Promise with the parsed dataset. */
function readExcelFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('The file could not be read.'));
    reader.onload = event => {
      try {
        const workbook = XLSX.read(new Uint8Array(event.target.result), { type: 'array' });
        resolve(parseWorkbook(workbook));
      } catch (err) {
        reject(err);
      }
    };
    reader.readAsArrayBuffer(file);
  });
}

/** Turn the workbook into a clean list of weeks and work items. */
function parseWorkbook(workbook) {
  // Use the sheet called "All" if it exists, otherwise the first sheet.
  const sheetName = workbook.SheetNames.includes('All') ? 'All' : workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];

  // header: 1 -> each row is a plain array; raw: true -> dates stay as Excel numbers.
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null });
  if (rows.length < 2) throw new Error('The sheet "' + sheetName + '" is empty.');

  // Find the position of each column from the header row.
  const header = rows[0].map(h => String(h ?? '').trim().toLowerCase());
  const col = {};
  Object.entries(COLUMN_NAMES).forEach(([field, names]) => {
    col[field] = header.findIndex(h => names.includes(h));
  });
  const missing = REQUIRED_COLUMNS.filter(f => col[f] < 0);
  if (missing.length) {
    throw new Error('Missing column(s): ' + missing.join(', ') + '. Found: ' + rows[0].join(', '));
  }

  const get = (row, field) => (col[field] >= 0 ? row[col[field]] : null);

  const weeksByName = {};   // every week in the sheet, even weeks with 0 items
  const items = [];         // one entry per work item (rows that have an ID)

  rows.slice(1).forEach(row => {
    const weekName = get(row, 'week');
    if (weekName === null || weekName === '') return; // skip fully blank rows

    const weekStart = toDate(get(row, 'weekStart'));
    const week = {
      name:      String(weekName).trim(),
      wave:      String(get(row, 'wave') ?? 'Unassigned').trim(),
      iteration: get(row, 'iteration'),
      start:     weekStart,
      end:       toDate(get(row, 'weekEnd'))
    };
    if (!weeksByName[week.name]) weeksByName[week.name] = week;

    const id = get(row, 'id');
    if (id === null || id === '') return; // a week with no finished items

    const open  = toDate(get(row, 'open'));
    const close = toDate(get(row, 'close'));

    // Cycle time: use the value from the file; if missing, calculate it
    // the same way the spreadsheet does: Close - Open + 1 (calendar days).
    let ct = Number(get(row, 'ct'));
    if (!Number.isFinite(ct) && open && close) {
      ct = Math.round((close - open) / DAY_MS) + 1;
    }

    const effort = Number(get(row, 'effort'));

    items.push({
      id:        String(id),
      type:      normaliseType(get(row, 'type')),
      wave:      week.wave,
      iteration: week.iteration,
      week:      week.name,
      weekStart: week.start,
      open:      open,
      close:     close,
      ct:        Number.isFinite(ct) ? ct : null,
      effort:    get(row, 'effort') !== null && Number.isFinite(effort) ? effort : null,
      title:     String(get(row, 'title') ?? '').trim()   // '' when there is no Title
    });
  });

  // Weeks in calendar order.
  const weeks = Object.values(weeksByName).sort((a, b) => (a.start || 0) - (b.start || 0));

  return { sheetName, weeks, items, statusLog: parseStatusLog(workbook) };
}

/**
 * Read the optional "StatusLog" sheet: one row per status entry.
 * Returns null when the sheet does not exist, otherwise
 * [{ id, status, start, reason, row }] in the order of the sheet
 * ("row" = Excel row number, used in data quality messages).
 */
function parseStatusLog(workbook) {
  const sheetName = workbook.SheetNames.find(n => n.replace(/\s+/g, '').toLowerCase() === 'statuslog');
  if (!sheetName) return null;

  const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, raw: true, defval: null });
  if (!rows.length) return [];
  const header = rows[0].map(h => String(h ?? '').trim().toLowerCase());
  const col = {};
  Object.entries(STATUS_LOG_COLUMNS).forEach(([field, names]) => {
    col[field] = header.findIndex(h => names.includes(h));
  });
  if (col.id < 0 || col.status < 0 || col.start < 0) {
    throw new Error('Sheet "' + sheetName + '" needs the columns ID, Status and Start. Found: ' + rows[0].join(', '));
  }
  const get = (row, field) => (col[field] >= 0 ? row[col[field]] : null);

  const entries = [];
  rows.slice(1).forEach((row, index) => {
    const id = get(row, 'id');
    if (id === null || String(id).trim() === '') return; // blank row
    entries.push({
      id:     String(id).trim(),
      status: String(get(row, 'status') ?? '').trim(),
      start:  toDate(get(row, 'start')),
      reason: String(get(row, 'reason') ?? '').trim(),
      row:    index + 2
    });
  });
  return entries;
}

/** Excel dates arrive as numbers; sometimes as text. Return a UTC Date or null. */
function toDate(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return excelSerialToDate(value);
  const parsed = new Date(String(value).trim() + 'T00:00:00Z');
  if (!isNaN(parsed)) return parsed;
  const loose = new Date(value);
  return isNaN(loose) ? null : new Date(Date.UTC(loose.getFullYear(), loose.getMonth(), loose.getDate()));
}

/** Treat "US", "User Story", "Story" as US and "Defect", "Bug" as Defect. */
function normaliseType(value) {
  const t = String(value ?? '').trim().toLowerCase();
  if (['us', 'user story', 'story', 'pbi'].includes(t)) return 'US';
  if (['defect', 'bug'].includes(t)) return 'Defect';
  return String(value ?? 'Other').trim() || 'Other';
}
