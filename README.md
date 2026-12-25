# FitOutRate — Interior Fit-Out Rate Analysis Web Application

A responsive quantity surveying and construction costing web application for preparing, storing, revising, and exporting interior fit-out rate analyses. Built with React, TypeScript, Vite, Tailwind CSS, IndexedDB, SheetJS (`xlsx`), and `jsPDF` + AutoTable.

## Features

- **Dashboard**: KPI summary, recently updated analyses, recent library records, and an interactive **Item Rate Inspector & Cost Structure** breakdown bar.
- **Material Rate Library**: Centralized reusable database with search, category/unit/brand filters, sorting, duplicate warnings, rate history tracking, custom columns (text, number, currency, percentage, date, dropdown), and Excel/CSV import & export.
- **Labour Rate Library**: Separate centralized database for trade/productivity-based labour rates with the same full management capabilities.
- **Rate Analysis Builder**: Dynamic breakdown table with `+ Create New Rate Analysis` (always creates a clean empty sheet), searchable library pickers, inline `+ Add New Material / Labour` (saves to library and inserts immediately), custom columns with explicit calculation rules, stale-rate lock & explicit refresh banner, transparent ordered markup waterfall, revision snapshots, and live currency/decimal totals.
- **Master Rate Analysis Register**: Searchable, filterable, sortable, paginated register with multi-select export, read-only preview, duplicate, delete, and stale-rate notices.
- **Exports & Backups**:
  - Multi-page **PDF reports** with company name/logo, metadata table, wrapping columns, repeating headers, markup summary, signature block, and live preview.
  - Structured **4-sheet Excel workbooks** (`Rate Analysis`, `Material Details`, `Labour Details`, `Calculation Summary`) with live Excel formulas.
  - Validated **JSON full backup & restore** with safe **Merge** or **Replace** modes.

## Local Development

```bash
npm install
npm run dev
```

## Automated Tests

Run the calculation engine, custom column rule, stale-rate, duplicate detection, and backup validation test suite:

```bash
npx tsx src/utils/calculations.test.ts
```

## Production Build

```bash
npm run build
```

For deployment under a repository subpath on GitHub Pages:

```bash
VITE_BASE_PATH=/your-repo-name/ npm run build
```

## GitHub Pages Deployment

1. Push this repository to GitHub with `main` as the default branch.
2. In GitHub **Settings → Pages**, set **Source** to **GitHub Actions**.
3. The included `.github/workflows/deploy.yml` runs the calculation tests, builds `./dist` with the correct repository base path, and publishes automatically.
4. Hash-based routing (`#/dashboard`, `#/builder`, `#/register`, `#/materials`, `#/labour`, `#/settings`) ensures refreshing any page never returns a 404 on static hosting.

## Storage & Scaling Beyond GitHub Pages

GitHub Pages provides static hosting only—no shared database. By default, **FitOutRate** persists all records locally in your browser's **IndexedDB** (`src/db/database.ts`). Data survives refreshes and restarts on the same browser, and is isolated per device/user. Always download periodic JSON backups via **Settings & Data**.

Because the persistence layer is cleanly decoupled in `src/db/database.ts`, you can upgrade to free multi-user, multi-node synchronization using:

- **Supabase (Free Tier PostgreSQL + Auth + Realtime)** — best relational database for QS teams with row-level security and audit logs.
- **Firebase Firestore (Spark Free Tier)** — instant cross-device sync with built-in offline cache.
- **PocketBase (Self-Hosted SQLite + Realtime)** — single free binary runnable on an office server or Oracle Always-Free VM.
- **CouchDB + PouchDB** — true multi-master offline-first replication directly with browser IndexedDB.
