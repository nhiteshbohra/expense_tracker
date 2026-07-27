# 360-Degree Workspace Code Audit & Architectural Review

**Target Workspace**: `e:\expense_tracker`  
**Application Name**: Hermes Personal Expense Tracker  
**Date**: July 27, 2026  
**Auditor**: Antigravity AI  

---

## Executive Summary

Hermes is a lightweight personal finance application consisting of an **Express REST API server**, a **Discord bot**, an embedded **SQLite database**, a **free-text natural language parser**, and a single-page **HTML/CSS/JS web dashboard**.

While the application demonstrates clever usage of modern Node.js features (such as standard library `node:sqlite`), the architecture suffers from **duplicate bot implementations**, **broken date comparison logic in SQL queries**, **unauthenticated API endpoints**, **lack of input validation/sanitization**, **unpaginated database queries**, and **zero test coverage**.

---

## Workspace Architecture Overview

```mermaid
graph TD
    User[Discord User] -->|Commands & Text| DiscordBot[Discord Bot Service]
    WebUser[Web Browser User] -->|HTTP / SSE| ExpressApp[Express Web Server & API]
    
    subgraph Core Services
        ExpressApp -->|Query / Insert| DB[(SQLite Database - node:sqlite)]
        ExpressApp -->|Parse Text| Parser[Free-Text Parser]
        DiscordBot -->|Query / Insert| DB
        DiscordBot -->|Parse Text| Parser
    end
    
    ExpressApp -->|SSE Events| WebUser
```

### Key Architectural Flaws Identified:
1. **Duplicate Discord Bot Implementation**: `server.js` contains a complete inline copy of `bot-discord.js`. Running both starts two competing bot clients on the same token.
2. **Date Format & Query Incompatibility**: Dates are saved as `DD/MM/YYYY, HH:mm`. Standard lexicographical string comparison in SQLite (`date >= ?`) produces incorrect results.
3. **Flat Directory & Missing Abstractions**: Lack of modular structure (`routes/`, `services/`, `controllers/`, `models/`, `public/`).

---

## Detailed Findings Grouped by Severity

---

### 🚨 CRITICAL SEVERITY

#### 1. Duplicate Discord Bot Subsystem & Competing Instances
* **File path**: [server.js](file:///e:/expense_tracker/server.js#L107-L383) & [bot-discord.js](file:///e:/expense_tracker/bot-discord.js#L1-L277)
* **Function/Class**: `startDiscordBot()` / Main execution loop
* **Problem**: `server.js` contains an entire copy of the Discord bot initialization, event handling, modal building, and slash command registration that is virtually identical to `bot-discord.js`. Running `npm start` and `npm run bot` simultaneously launches two bot processes connected to the exact same Gateway WebSocket.
* **Why it matters**: Dual bot processes cause duplicated transaction logging, duplicate replies to user Discord messages, database lock contention on SQLite, and Discord Gateway rate-limiting or token bans. Furthermore, `bot-discord.js` attempts to POST to `/api/events-internal` (line 29), an endpoint that does not exist in `server.js`.
* **Recommended fix**: Remove `startDiscordBot()` entirely from `server.js`. Keep `server.js` focused solely on HTTP API/Web Serving, and import shared business logic services into `bot-discord.js`.
* **Improved code example**:
```javascript
// server.js - Clean decoupling
'use strict';
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const transactionsRouter = require('./routes/transactions');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

app.use('/api/transactions', transactionsRouter);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
```

---

#### 2. Broken SQL Date Range Filtering
* **File path**: [db.js](file:///e:/expense_tracker/db.js#L97-L108) & [parser.js](file:///e:/expense_tracker/parser.js#L75-L79)
* **Function/Class**: `getAll({ type, category, wallet, from, to, search })`
* **Problem**: Dates are stored in `transactions.date` as strings like `"26/07/2026, 11:54"`. The query in `db.js` uses string comparison: `AND date >= ?` and `AND date <= ?`.
* **Why it matters**: Lexicographical comparison on `"DD/MM/YYYY"` fails completely. For instance, `"01/12/2025"` is string-evaluated as LESS than `"15/01/2026"` because `'0' < '1'`, failing year and month ordering. Queries filtered by date range yield erroneous data.
* **Recommended fix**: Store dates in standard ISO-8601 UTC format (`YYYY-MM-DDTHH:mm:ss.sssZ` or `YYYY-MM-DD HH:mm:ss`). Format dates on presentation only in the UI/Bot.
* **Improved code example**:
```javascript
// db.js - ISO Date Storage & Proper Querying
function getAll({ type, category, wallet, from, to, search } = {}) {
  let q = 'SELECT * FROM transactions WHERE 1=1';
  const params = [];
  if (type) { q += ' AND type = ?'; params.push(type); }
  if (category) { q += ' AND category = ?'; params.push(category); }
  if (wallet) { q += ' AND wallet = ?'; params.push(wallet); }
  if (from) { q += ' AND date >= ?'; params.push(from + 'T00:00:00.000Z'); }
  if (to) { q += ' AND date <= ?'; params.push(to + 'T23:59:59.999Z'); }
  if (search) { q += ' AND memo LIKE ?'; params.push(`%${search}%`); }
  q += ' ORDER BY date DESC, id DESC';
  return db.prepare(q).all(...params);
}
```

---

#### 3. Unauthenticated API Endpoints & CORS Wildcard Exposure
* **File path**: [server.js](file:///e:/expense_tracker/server.js#L18-L96)
* **Function/Class**: Express Middleware & Route Handlers
* **Problem**: `app.use(cors())` enables unrestricted cross-origin requests (`*`), and all endpoints (`GET`, `POST`, `DELETE`) are accessible without authentication tokens, API keys, or rate limits.
* **Why it matters**: Any malicious website visited by the user can read, insert fake transactions, or delete all financial records via simple client-side `fetch()` requests to `http://localhost:3000`.
* **Recommended fix**: Add authentication middleware (e.g. Session cookies or API key header) and restrict CORS origins to configured domains.
* **Improved code example**:
```javascript
// middleware/auth.js
function requireAuth(req, res, next) {
  const apiKey = req.headers['x-api-key'];
  if (!apiKey || apiKey !== process.env.API_SECRET_KEY) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }
  next();
}
module.exports = requireAuth;
```

---

### 🟠 HIGH SEVERITY

#### 4. Unpaginated Database Queries & Memory Bloat
* **File path**: [db.js](file:///e:/expense_tracker/db.js#L97-L108) & [index.html](file:///e:/expense_tracker/index.html#L310-L319)
* **Function/Class**: `getAll()` and `loadData()`
* **Problem**: `db.getAll()` performs `SELECT * FROM transactions` with no pagination (`LIMIT` / `OFFSET`). `loadData()` in `index.html` loads all records into client JS array `allData`.
* **Why it matters**: As transactions grow (e.g. 50,000+ entries), server memory consumption spikes, JSON payloads swell to megabytes, and the browser DOM freezes while parsing and sorting arrays in memory.
* **Recommended fix**: Implement backend SQL pagination with `limit` and `offset` parameters and pass pagination metadata to the client.
* **Improved code example**:
```javascript
// db.js
function getPaginated({ limit = 50, offset = 0, ...filters } = {}) {
  let countSql = 'SELECT COUNT(*) as total FROM transactions WHERE 1=1';
  let dataSql = 'SELECT * FROM transactions WHERE 1=1';
  // Add filter clauses...
  dataSql += ' ORDER BY date DESC LIMIT ? OFFSET ?';
  const rows = db.prepare(dataSql).all(...params, limit, offset);
  const { total } = db.prepare(countSql).get(...params);
  return { rows, total, limit, offset };
}
```

---

#### 5. Synchronous Blocking Database I/O on Event Loop
* **File path**: [db.js](file:///e:/expense_tracker/db.js#L6-L13)
* **Function/Class**: `node:sqlite` `DatabaseSync` instantiation
* **Problem**: Synchronous SQLite operations (`db.prepare().all()`, `stmt.run()`) block Node.js's single-threaded event loop during execution.
* **Why it matters**: Heavy queries or concurrent writes block all incoming HTTP requests, SSE events, and Discord WebSocket heartbeats, leading to latency spikes and connection drops.
* **Recommended fix**: Migrate to asynchronous SQLite drivers (e.g., `better-sqlite3` async worker wrappers or standard `sqlite3` / `knex` with asynchronous promises).

---

#### 6. Naive & Fragile Free-Text Parsing Logic
* **File path**: [parser.js](file:///e:/expense_tracker/parser.js#L68-L145)
* **Function/Class**: `extractAmount()`, `detectCategory()`, `parse()`
* **Problem**: 
  1. `extractAmount` regex matches the first numeric pattern found. `"paid 200 for 2 books"` parses `200` as amount, but `"bought 2 books for 200 rs"` parses `2` as amount.
  2. Category keyword matching uses `Array.prototype.some(w => t.includes(w))`. A string containing `"bill"` inside `"billion"` or `"auto"` inside `"automatic"` incorrectly triggers categories.
* **Why it matters**: Financial transactions will be miscategorized or recorded with incorrect dollar/rupee amounts.
* **Recommended fix**: Use word-boundary regular expressions (`\bword\b`) and structured token parsing for amount extraction.
* **Improved code example**:
```javascript
// parser.js - Improved regex parsing
function extractAmount(text) {
  // Look for currency prefix/suffix explicitly tied to numbers
  const match = text.match(/(?:(?:rs\.?|₹|inr)\s*(-?\d+(?:\.\d{1,2})?))|(-?\d+(?:\.\d{1,2})?\s*(?:rs\.?|₹|inr)?)/i);
  if (!match) return null;
  const numStr = match[1] || match[2];
  return parseFloat(numStr.replace(/,/g, ''));
}
```

---

### 🟡 MEDIUM SEVERITY

#### 7. Hardcoded Categories Across Multiple Files
* **File path**: `db.js`, `parser.js`, `server.js`, `bot-discord.js`, `index.html`
* **Function/Class**: Global constants (`EXPENSE_CATS`, `INCOME_CATS`)
* **Problem**: Categories are duplicated as hardcoded array strings across 5 independent files.
* **Why it matters**: Adding or renaming a category requires manual editing of 5 files, inviting inconsistencies and runtime UI bugs.
* **Recommended fix**: Centralize category definitions in a shared configuration file or dynamic database table.

---

#### 8. CSV Import Un-throttled Sequential HTTP Requests
* **File path**: [index.html](file:///e:/expense_tracker/index.html#L549-L570)
* **Function/Class**: `importCSV(file)`
* **Problem**: Client-side CSV import loops through lines and fires individual `POST /api/transactions` HTTP fetch calls sequentially without batching.
* **Why it matters**: Importing a 1,000-row CSV initiates 1,000 round-trip HTTP requests, overwhelming the server and database.
* **Recommended fix**: Create a batch import API endpoint (`POST /api/transactions/batch`) that accepts an array of rows and inserts them within a single SQLite transaction (`BEGIN` ... `COMMIT`).

---

#### 9. SSE Connection Memory Leak on Disconnect
* **File path**: [server.js](file:///e:/expense_tracker/server.js#L23-L49)
* **Function/Class**: `/api/events` handler & `broadcast()`
* **Problem**: If an SSE client connection drops without triggering the `close` event listener cleanly, dead response objects remain in the `clients` `Set`.
* **Why it matters**: Memory leaks slowly increase memory usage over time.
* **Recommended fix**: Check write return status and remove failed client sockets immediately during broadcast.

---

#### 10. Lack of Input Validation & Schema Enforcement
* **File path**: [server.js](file:///e:/expense_tracker/server.js#L61-L78)
* **Function/Class**: `POST /api/transactions`
* **Problem**: Request body properties (`date`, `amount`, `category`, `wallet`, `memo`) are checked with primitive `if` checks without type checking, length constraints, or sanitization.
* **Why it matters**: Malformed JSON input (e.g. `amount: "invalid"`, `memo: 100000-char string`) can crash the application or pollute the database with bad data.
* **Recommended fix**: Use schema validation library like `zod` or `joi`.

---

### 🔵 LOW SEVERITY & TECHNICAL DEBT

#### 11. Naive Custom CSV Parser
* **File path**: [db.js](file:///e:/expense_tracker/db.js#L81-L92)
* **Function/Class**: `splitCSV(line)`
* **Problem**: Custom CSV parser fails on complex CSV lines containing escaped quote characters (`""`) or newlines inside memos.
* **Why it matters**: CSV imports with quotes or commas will import corrupted strings.
* **Recommended fix**: Use standard `csv-parse` library.

#### 12. Monolithic Single-File Web Dashboard
* **File path**: [index.html](file:///e:/expense_tracker/index.html#L1-L606)
* **Problem**: `index.html` (606 lines) contains HTML structure, CSS rules (160 lines), SVG/Canvas charting, filter algorithms, table sorting, modal steps, and SSE client logic in one single file.
* **Why it matters**: Poor separation of concerns makes maintainability and frontend testing difficult.
* **Recommended fix**: Break down into modular JS files (`app.js`, `chart.js`, `api.js`, `styles.css`).

#### 13. Typo in HTML Category Color Map
* **File path**: [index.html](file:///e:/expense_tracker/index.html#L294)
* **Problem**: `const CAT_COLORS={Intership:'#8b5cf6',Internship:'#8b5cf6',...}` contains a typo fallback key `Intership`.

#### 14. Missing Global Error Handler in Express
* **File path**: [server.js](file:///e:/expense_tracker/server.js#L52-L96)
* **Problem**: Error messages (`e.message`) are returned raw to clients in 500 status responses without log masking or standardized error formatting.

#### 15. Zero Unit or Integration Tests
* **File path**: Workspace root
* **Problem**: No `test` framework (Jest, Mocha, Vitest) or test scripts exist in `package.json`.

---

## Architectural Analysis & Quality Scores

| Dimension | Score (0–10) | Rating | Summary |
| :--- | :---: | :---: | :--- |
| **Architecture** | `4.5 / 10` | ⚠️ Weak | Duplicate bot implementation; lack of service layer separation; unpaginated APIs. |
| **Code Quality** | `5.5 / 10` | ⚠️ Fair | Clean syntax and modern native SQLite usage, but heavy code duplication and fragile regex parsing. |
| **Security** | `3.0 / 10` | 🔴 Poor | Wildcard CORS; unauthenticated API endpoints; raw internal error exposure. |
| **Performance** | `5.0 / 10` | ⚠️ Fair | Synchronous blocking DB queries; unpaginated full table scans; un-throttled batching. |
| **Maintainability**| `4.0 / 10` | ⚠️ Weak | Hardcoded categories across 5 files; monolithic frontend HTML file; zero automated tests. |
| **OVERALL SCORE** | **4.4 / 10** | **Requires Refactoring** | Functional MVP for local use, but needs structural refactoring before production deployment. |

---

## Top 50 Prioritized Improvements

Below is the prioritized roadmap for transforming Hermes into a robust, secure, and production-ready application:

### Priority 1–10: Architecture & Critical Fixes
1. **Remove Duplicate Bot Implementation**: Delete inline bot code from `server.js` and run `bot-discord.js` as an independent worker process or single imported module.
2. **Fix SQL Date Storage**: Convert all transaction date timestamps to standard ISO-8601 format (`YYYY-MM-DDTHH:mm:ssZ`) in SQLite.
3. **Implement API Authentication**: Add API token header validation (`x-api-key`) for all modification endpoints (`POST`, `DELETE`).
4. **Implement Backend SQL Pagination**: Add `LIMIT` and `OFFSET` parameters to `db.getAll()` and REST routes.
5. **Fix Discord Bot Missing Route Endpoint**: Implement `/api/events-internal` in `server.js` or replace HTTP notification with shared EventEmitter.
6. **Centralize Category Definitions**: Move `EXPENSE_CATS` and `INCOME_CATS` into a shared `config/categories.js` file.
7. **Restrict CORS Security**: Replace `cors('*')` with specific allowed origin configurations.
8. **Batch CSV Import Endpoint**: Implement `POST /api/transactions/batch` with SQLite transaction wraparound (`BEGIN` / `COMMIT`).
9. **Refactor Regex Amount Parser**: Upgrade `extractAmount()` in `parser.js` to prevent matching quantity counts as amounts.
10. **Add Server-Side Request Validation**: Use `zod` schema to validate incoming `POST /api/transactions` body payloads.

### Priority 11–20: Code Quality & Reliability
11. **Migrate to Modular Folder Structure**: Organize files into `src/routes/`, `src/services/`, `src/db/`, `src/utils/`, and `public/`.
12. **Asynchronous SQLite / Thread Pool**: Transition synchronous DB queries to async wrappers or non-blocking connections.
13. **Fix Typo in `CAT_COLORS`**: Remove `Intership` typo from `index.html`.
14. **Add Structured Logger**: Replace raw `console.log` statements with a structured logging library (e.g. `pino` or `winston`).
15. **Standardize API Error Response**: Create an Express centralized error handling middleware.
16. **SSE Connection Leak Protection**: Enhance socket error detection in `broadcast()` to purge dead SSE client connections.
17. **Refactor `index.html` Frontend**: Extract inline CSS into `public/css/styles.css` and JS into `public/js/app.js`.
18. **Add Foreign Key & Table Constraints**: Add `CHECK(type IN ('Expense','Income'))` and index constraints to SQLite schema.
19. **Unit Testing Setup**: Install `vitest` or `jest` and add unit test suite for `parser.js` rules.
20. **Add Environment Variable Validation**: Validate `.env` variables (`DISCORD_TOKEN`, `PORT`) on application startup.

### Priority 21–30: Performance & Database Tuning
21. **SQLite WAL Mode**: Enable Write-Ahead Logging (`PRAGMA journal_mode = WAL;`) for better concurrent read/write throughput.
22. **Add Composite Database Indexes**: Add compound index `CREATE INDEX idx_date_type ON transactions(date, type);`.
23. **Replace Custom CSV Parser**: Swap `splitCSV()` in `db.js` with standard `csv-parse` module.
24. **Debounce Canvas Trend Redraw**: Debounce window resize event listener for canvas rendering in `index.html`.
25. **Client-Side Virtualized Table**: Implement DOM virtualization for table rendering when viewing large data subsets.
26. **Cache Summary Aggregations**: Cache `getSummary()` results or compute incrementally via database triggers.
27. **Graceful Shutdown Handlers**: Catch `SIGINT` / `SIGTERM` in `server.js` and close SQLite database cleanly.
28. **Sanitize Text Inputs**: Escape user memo input strings to prevent HTML script injection in UI table rendering.
29. **Add Health & Readiness Checks**: Expand `/api/health` to verify database connectivity.
30. **Discord Slash Command Options**: Add optional slash command parameters directly in `/log` (amount, category, memo) to bypass 4-step modal flow when desired.

### Priority 31–40: Developer Experience & Maintainability
31. **Add ESLint & Prettier**: Configure linting rules for standard JS formatting and code quality checks.
32. **Add TypeScript / JSDoc Type Annotations**: Annotate functions in `db.js` and `parser.js` with JSDoc types.
33. **Add Git Hooks (husky)**: Setup pre-commit hooks to run linting and tests before commits.
34. **Create Dockerfile & Docker Compose**: Package application into a lightweight container.
35. **Update README.md Documentation**: Document complete API endpoint schemas and Discord bot setup steps.
36. **Remove Unused CSV File from Root**: Move sample `CSV_2026_07_26_11_54_20.csv` to `data/` or `seeds/` directory.
37. **Add Integration Tests for API**: Write tests using `supertest` for Express REST routes.
38. **Implement Database Migration System**: Add migration scripts (e.g. `knex` or custom version table) for future schema updates.
39. **Add Rate Limiting Middleware**: Protect API routes from brute-force spam using `express-rate-limit`.
40. **Refactor Discord Flow State Management**: Replace in-memory `Map` with TTL cache to prevent memory buildup from abandoned interactive modal steps.

### Priority 41–50: Advanced Features & Refinement
41. **Multi-Currency Support & Exchange Rates**: Support converting non-INR transactions using real-time rates.
42. **Recurring Expenses Tracker**: Add automated logging for monthly subscriptions and rent.
43. **Budget Goal Notifications**: Alert user on Discord when spending in a category exceeds threshold.
44. **Dark / Light Theme Toggle**: Add theme switcher in Web Dashboard.
45. **CSV / JSON Backup Export Schedule**: Automated database backup triggers.
46. **Search Auto-Complete in UI**: Provide auto-suggestions for memo searches based on past entries.
47. **PWA Support**: Add web manifest and service worker for offline web app access.
48. **Audit Trail Logging**: Track whether transaction was logged via Discord, Web UI, or CSV Import.
49. **Discord Embed Visual Charts**: Generate canvas spending chart images and attach to Discord `/summary` replies.
50. **CI/CD Pipeline Setup**: Add GitHub Actions workflow for automated testing and linting on pull requests.

---

## Recommended Next Steps

1. **Review Report**: Review the findings and prioritized improvements above.
2. **Execute Initial Refactoring**: Address Critical items #1 (deduplicate bot code), #2 (fix date string formatting), and #3 (secure API endpoints).
