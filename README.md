# Delivery Dashboard

A static, single-page dashboard for flow metrics and forecasting.
There is **no backend, no database, and no upload**. Your Excel file is read inside your browser and goes away when you close or refresh the page.

## How to use

1. Open `index.html` in a modern browser (Chrome, Edge, Firefox). You can double-click the file, or host the folder on GitHub Pages.
2. On the **Data** tab, choose or drag in your `Project_updated.xlsx`.
3. Use the tabs. The **Wave** filter at the top applies to every tab.
4. The **🌙 Dark view / ☀️ Light view** button in the header switches the colours. The browser remembers your choice (only the word "light" or "dark" is saved, never any data).

| Tab | What it shows |
|---|---|
| **Data** | Summary numbers, an iteration summary (chosen iteration vs the previous one, with ↑/↓ arrows) and a searchable, sortable list of all work items |
| **Throughput** | Items finished per week and per iteration, plus a running total |
| **Cycle Time** | Days from Open to Close: scatterplot with percentile lines and coloured zones (double-click a dot to exclude it from the statistics, click the ✕ to restore it), distribution, per-iteration trend; tail analysis (P98 ÷ P50: above 5.6 = fat tail / unpredictable); SLE hit rate (share of items finished within the SLE, per iteration, target 85%, with a short interpretation) |
| **SPs vs CT** (Story Points vs Cycle Time) | Whether estimates predict duration (correlation, per-size statistics), User Stories only (Defects have no story points), with Iteration / Week filters |
| **PBI analysis** | PBIs only (Bugs are never included). Time spent per status (Committed, Blocked, Testing, Business Validation) from the `StatusLog` sheet: KPIs, filters like Cycle Time, status share per week (days split by calendar week, with iteration brackets), a Gantt-style PBI timeline with items above the SLE (P85) highlighted, a detail panel per PBI, average days per status per iteration, flow efficiency (active = Committed + Testing; waiting = Blocked + Business Validation), a Pareto of Blocked reasons and data quality warnings |
| **Monte Carlo** | Forecasts from a chosen **start date**: four big tiles (P50 / P85 / P95 finish dates for the remaining items and how many items are done by the **target date** or in N weeks), a "Recommended planning date" box (P85) and the risk of missing the target date (≥85% low, 50–85% moderate, <50% high). User Stories only – Defects are left out |
| **PBC** | Process Behaviour Charts (XmR) for Throughput and Cycle Time: X chart with UNPL/LNPL and ±1σ/±2σ lines, mR chart with URL, and the 4 Shewhart (Western Electric) signals explained |
| **Delivery** | User Stories: velocity, story-size mix, delivery by wave, longest-running items |
| **Bugs** | Defect count, share, cycle time and list |

## Expected Excel layout

The dashboard reads the sheet called `All`. If there is no sheet with that name, it reads the first sheet. Row 1 must contain these column headers:

`Wave, Iteration, Week, Week start, Week end, Type, ID, Open, Close, CT, Effort`

- `Type`: `US` (User Story) or `Defect`
- `CT`: cycle time in days. If it's empty, the dashboard calculates it as `Close − Open + 1`.
- `Effort`: story points. Leave it empty for defects.
- A row that has a week but no `ID` counts as a week where nothing was finished, which matters for throughput and Monte Carlo.
- `Title` (optional): shown next to the ID in PBI analysis.

### Optional sheet `StatusLog` (PBI analysis tab)

Columns: `ID, Status, Start, Reason`, with one row each time a PBI enters a status. It is joined to `All` by `ID`.

- Allowed statuses: `Committed`, `Blocked`, `Testing`, `Business Validation`, `Done`.
- Days in a status = the next row's `Start` minus this row's `Start`. The last status ends at `Done`; if there is no `Done` row, it ends at `Close` from `All`.
- Problems such as a missing Done or Committed row, an unknown status, dates out of order, IDs that appear in only one sheet, or a CT mismatch are listed as warnings. The page still works.
- If the sheet is missing, every other tab still works.

## Privacy

- The page has a Content-Security-Policy that blocks **all** network requests (`connect-src 'none'`), so it can't send data anywhere.
- It doesn't use cookies, localStorage or any other browser storage.
- `.gitignore` blocks `*.xlsx`, `*.xls` and `*.csv`, so data files can't be committed by accident.

## Files

| File | Purpose |
|---|---|
| `index.html` | Page layout and the tabs |
| `css/style.css` | Look and feel. The colours are at the top of the file. |
| `js/utils.js` | Helpers: statistics, dates, tables, charts |
| `js/data.js` | Reads the Excel file in the browser |
| `js/app.js` | One `render…` function per tab |
| `js/pbc.js` | PBC tab: XmR calculations, charts and signal detection |
| `js/items.js` | PBI analysis tab: status days, timeline and data quality checks |
| `vendor/` | Local copies of [Chart.js](https://www.chartjs.org/) (MIT) and [SheetJS](https://sheetjs.com/) (Apache-2.0), so no internet connection is needed |
