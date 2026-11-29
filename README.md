# Delivery Dashboard

A static, single-page dashboard for flow metrics and forecasting.
There is **no backend, no database, and no upload**. Your Excel file is read inside your browser and goes away when you close or refresh the page.

## How to use

1. Open `index.html` in a modern browser (Chrome, Edge, Firefox). You can double-click the file, or host the folder on GitHub Pages.
2. On the **Data** tab, choose or drag in your `Project_updated.xlsx`.
3. Use the tabs. The **Wave** filter at the top applies to every tab.

| Tab | What it shows |
|---|---|
| **Data** | Summary numbers and a searchable, sortable list of all work items |
| **Throughput** | Items finished per week and per iteration, plus a running total |
| **Cycle Time** | Days from Open to Close: scatterplot with percentile lines (double-click a dot to exclude it from the statistics, click the ✕ to restore it), distribution, per-iteration trend |
| **SPs vs CT** (Story Points vs Cycle Time) | Whether estimates predict duration (correlation, per-size statistics) |
| **Item analysis** | (empty for now – coming soon) |
| **Monte Carlo** | Forecasts: "How many items in N weeks?" and "When will X items be done?" (50 / 85 / 95 % likelihood) |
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
| `vendor/` | Local copies of [Chart.js](https://www.chartjs.org/) (MIT) and [SheetJS](https://sheetjs.com/) (Apache-2.0), so no internet connection is needed |
