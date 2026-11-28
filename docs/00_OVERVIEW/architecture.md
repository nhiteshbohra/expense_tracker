# System Architecture Specification

## 1. Overview
RupeeTrack is a local-first, cross-platform desktop (Tauri v2) and mobile (Capacitor Android) application backed by a modular Node.js / Express REST API and an embedded SQLite (`node:sqlite`) database. It supports real-time synchronization across PC and mobile devices over LAN/USB using Server-Sent Events (SSE).

---

## 2. Directory Structure

```text
expense-tracker/
├── server.js                  # HTTP server bootstrap, graceful shutdown, LAN IP display
├── package.json               # Dependencies and scripts (start, dev, test, test:all)
├── expenses.db                # SQLite database (WAL mode)
├── doc/                       # Project documentation
│   ├── architecture.md
│   ├── database.md
│   ├── api.md
│   ├── user-guide.md
│   └── apk-reverse-engineering.md
├── src/
│   ├── app.js                 # Express app factory (createApp), middleware, static serving
│   ├── config/
│   │   ├── constants.js       # Default wallets, categories, templates, goals, budgets
│   │   └── database.js        # SQLite connection, schema DDL, automatic migrations
│   ├── utils/
│   │   ├── dateUtils.js       # ISO-8601 & DD/MM/YYYY parsing, month bounds, safe intervals
│   │   └── errors.js          # AppError, asyncHandler, centralized errorHandler
│   ├── models/                # Data access layer (parameterized SQLite queries)
│   │   ├── budgetModel.js
│   │   ├── categoryModel.js
│   │   ├── debtModel.js
│   │   ├── goalModel.js
│   │   ├── recurringModel.js
│   │   ├── templateModel.js
│   │   ├── transactionModel.js
│   │   └── walletModel.js
│   ├── services/              # Business logic, validation, and aggregation
│   │   ├── analyticsService.js
│   │   ├── budgetService.js
│   │   ├── csvService.js
│   │   ├── debtService.js
│   │   ├── goalService.js
│   │   ├── recurringService.js
│   │   ├── seedService.js
│   │   ├── sseService.js
│   │   ├── templateService.js
│   │   ├── transactionService.js
│   │   └── walletService.js
│   ├── controllers/           # HTTP request/response handling & SSE broadcasting
│   │   ├── analyticsController.js
│   │   ├── budgetController.js
│   │   ├── categoryController.js
│   │   ├── csvController.js
│   │   ├── debtController.js
│   │   ├── eventController.js
│   │   ├── goalController.js
│   │   ├── recurringController.js
│   │   ├── templateController.js
│   │   ├── transactionController.js
│   │   └── walletController.js
│   └── routes/                # Express routers mounted under /api
│       ├── index.js
│       ├── analytics.js
│       ├── budgets.js
│       ├── categories.js
│       ├── csv.js
│       ├── debts.js
│       ├── goals.js
│       ├── recurring.js
│       ├── templates.js
│       ├── transactions.js
│       └── wallets.js
├── public/                    # Static frontend assets (bundled into Tauri desktop & Android APK)
│   ├── index.html
│   └── assets/
│       ├── css/styles.css
│       └── js/
│           ├── api.js         # Fetch client for /api/*
│           ├── app.js         # Bootstrap, view switching, SSE listener, renderers
│           ├── calculator.js  # Safe recursive-descent arithmetic evaluator & keypad
│           ├── charts.js      # Chart.js category doughnut & monthly cashflow bar chart
│           ├── modals.js      # Non-blocking modal workflows
│           └── state.js       # Client state store, XSS escaping, INR/date formatters
└── tests/
    ├── unit/                  # Unit & controller integration tests (node --test)
    └── e2e/                   # 4-tier end-to-end verification suite
```

---

## 3. Request & Data Flow

```mermaid
flowchart LR
    UI["Desktop / Mobile UI (public/assets/js/*)"] -->|HTTP JSON / CSV| Routes["src/routes/*"]
    Routes --> Controllers["src/controllers/*"]
    Controllers --> Services["src/services/*"]
    Services --> Models["src/models/*"]
    Models --> DB[("SQLite (expenses.db)")]
    Controllers -->|Mutations| SSE["src/services/sseService.js"]
    SSE -->|"event: update"| UI
```

1. **Routes** map HTTP endpoints under `/api` to controller handlers.
2. **Controllers** validate route parameters (e.g. positive integer IDs), invoke services, trigger `sseService.broadcast(...)` on mutations, and return JSON/CSV responses.
3. **Services** enforce domain rules (e.g. preventing self-transfers, clamping debt repayments/goal progress, validating budget categories, RFC-4180 CSV parsing).
4. **Models** execute parameterized SQLite queries via `node:sqlite`.
5. **SSE (`sseService.js`)** pushes `event: update` frames to all connected browsers (PC and phone) whenever any state changes.
