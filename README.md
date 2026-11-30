# Excel Practice & Assessment Platform

A real working app: admin creates Excel tasks → student downloads a dataset, works in Microsoft Excel, uploads the finished `.xlsx` → the backend parses the **actual workbook** and scores it against a server-side validation definition.

## Stack

- **Backend:** Node.js + Express
- **Database:** SQLite via `sql.js` (WASM — no native builds)
- **Excel processing:** ExcelJS (cell values, formulas, cached results, styles, conditional formatting) + JSZip (pivot-table & chart XML inspection)
- **QR pairing:** `qrcode` (server-generated data-URL)
- **Frontend:** vanilla JS SPAs served by Express (no build step)

## Setup

```bash
npm install
npm start          # → http://localhost:3000
```

First run auto-seeds:
- Users: `admin / admin123`, `student / student123`
- 20 realistic datasets (~100–4800 rows each) → `data/datasets/*.xlsx`
- 68 questions across all syllabus topics with real validation configs
- 3 published tests (links printed in `server.log`)

Reset everything: stop server, delete `data/app.db.bin` and `data/datasets/*.xlsx`, restart.

## Roles

- **Admin** (`/admin.html`): manage questions, datasets, tests, view submissions/analytics, create users.
- **Student**: opens `/student.html?token=<test-token>` — no login needed.

## Student flow

1. Open test link → enter name → **Start Test**
2. Scan QR with phone → phone page pairs and heartbeats every 10 s
3. Download dataset per question → work in Excel → upload `.xlsx`
4. Server validates immediately and returns per-check ✓/✗ results + score
5. All questions uploaded → **Submit Test** → final score, pass/fail, detailed results
6. **Give Up** ends the attempt as `abandoned` (confirmed via modal)

## Validation engine (`server/excel/`)

`ExcelValidator.validate(buffer, config)` loads the workbook once, then runs modular validators. Config is stored per-question in `validation_config` (JSON, admin-only — never sent to the student API):

| Key | Checks |
|---|---|
| `sheets` | required / forbidden sheet names, exact order |
| `cells` | cell values w/ tolerance |
| `formulaResults` | cached formula results (`{formula, result}` in xlsx) |
| `formulas` | formula text — `exact` / `contains` / `regex` |
| `ranges` | 2-D value grids |
| `formatting` | bold, italic, size, color, fill, numFmt, alignment, borders |
| `conditionalFormatting` | CF rules via exceljs + sheet-XML fallback |
| `pivots` | row/col/filter fields, value fields, aggregation (parsed from `pivotTableDefinition`/`pivotCacheDefinition` XML) |
| `charts` | chart type (incl. column-vs-bar via `barDir`), source range |

Score per question = `marks × passed/(passed+failed)` (skipped checks don't count). Server computes everything; the frontend only displays it.

**Formula vs value:** ExcelJS reads cached results (`<v>`) that real Excel writes on save. `formulaResults` validates the *result*; `formulas` validates the *formula text*. A typed literal can pass a value check but fails the formula check — both are used in seeds.

## Anti-cheat / QR pairing

- QR encodes `/phone.html?token=<attempt>&key=<pair_key>` (pair key is per-attempt, unguessable)
- Phone heartbeats every 10 s → `phone_last_seen`; student heartbeats carry `visible/focused/fullscreen` state
- Transitions (tab hidden, window blur, fullscreen exit, phone silent >60 s) log `attempt_events` and increment `violations`; exceeding `max_violations` auto-terminates the attempt
- Server enforces the time limit on every upload/submit

**Honest limitation:** browsers cannot lock a phone or prevent app-switching. This is detection + deterrence (monitoring signals, violation log, auto-termination), not a guarantee. A student can still use another device; treat results accordingly for high-stakes use.

## Security notes

- scrypt password hashing, httpOnly session cookies, admin middleware on `/api/admin/*`
- Test tokens & pair keys are 24-byte random; answer keys never leave the server
- Uploads: `.xlsx`-only, 15 MB cap, sanitized filenames, stored outside web root
- Workbooks are parsed, never executed — no VBA/macro execution
- Login rate-limited (10/min/IP); security headers set; JSON body limit 1 MB

## Project structure

```
server/
  index.js          Express app, static hosting, first-run seed hook
  db.js             sql.js SQLite + better-sqlite3-compatible shim, persistence to data/app.db.bin
  auth.js           sessions, admin guard, login rate limit
  util.js           scrypt hashing, tokens, filename sanitizing
  excel/            validation engine
    workbook.js     ExcelJS + JSZip helpers
    validators/     sheets, cells(formulas/results/ranges), formatting, pivot, charts
  routes/
    auth.js         login/logout/me/user creation
    admin.js        questions, datasets, tests, submissions, analytics
    student.js      test info, attempts, upload+validate, submit, giveup, heartbeat, phone
public/             index/admin/student/phone pages + css/js
scripts/
  data.js           deterministic dataset generators (20 datasets)
  seed-content.js   topics, 68 questions w/ computed validation configs, 3 tests
data/               app.db.bin, datasets/, uploads/
```

## Verified end-to-end

- Login, attempt start, QR generation, phone pair/heartbeat ✓
- Correct workbook → full marks; blank workbook → 0 with per-check failures ✓
- Formula + cached-result validation (GST column) ✓
- Pivot field/aggregation detection, conditional formatting, chart type+range ✓
- Tab-hide/blur/fullscreen violations counted; auto-terminate at limit ✓
- Submit guard (all questions required), give-up → `abandoned`, result endpoint ✓
- Admin submissions + analytics endpoints ✓

## Known limitations / TODOs

- **Pivot values**: field names & aggregation are validated from pivot XML; individual pivot *result numbers* are not recomputed (would require re-implementing the aggregation engine). Add if needed.
- **Formula results** depend on Excel having recalculated & cached values — students must save in real Excel (instructions say so implicitly; WPS/LibreOffice also write cached values).
- **Charts**: type + source-range validated; titles/formatting not.
- **No student accounts/login** — attempts are token-based (fine for private use; add auth if you want named rosters).
- **No email/notifications**, no bulk CSV export, no scheduled test windows.
- Date/time, text-function, and data-validation (dropdown) validators are partially covered via generic cell/formula checks; dedicated validators are a natural extension — the engine is data-driven so new check types slot into `server/excel/validators/`.
