# REST API Documentation

All endpoints are mounted under `/api`. Responses use JSON (`application/json`) except CSV export (`text/csv`) and SSE (`text/event-stream`).

## Error Contract
Errors return HTTP `4xx`/`5xx` with:
```json
{
  "ok": false,
  "error": "Human-readable error message",
  "code": "MACHINE_READABLE_CODE"
}
```
Common codes: `INVALID_ID` (400), `INVALID_JSON` (400), `VALIDATION_ERROR` (400), `INVALID_TRANSFER` (400), `NOT_FOUND` (404), `CONFLICT` (409).

---

## System & Live Sync
- **`GET /api/health`**
  - Returns `{ "ok": true, "uptime": <number>, "transactions": <number> }`.
- **`GET /api/events`**
  - Server-Sent Events stream (`text/event-stream`).
  - Emits `event: update` with JSON payload `{ "type": "<event_name>", "payload": {...}, "timestamp": "..." }` on every data mutation.

---

## Transactions
- **`GET /api/transactions`**
  - Query params: `type`, `category`, `wallet`, `from`, `to`, `search`, `limit`, `page`, `offset`.
  - Returns `{ "transactions": [...], "total": <number>, "limit": <number|null>, "offset": <number> }`.
- **`POST /api/transactions`**
  - Body: `{ "type": "Expense"|"Income"|"Transfer", "amount": number, "wallet": string, "transfer_wallet"?: string, "category"?: string, "date"?: string, "memo"?: string, "currency"?: "INR" }`.
  - Returns `201` with created transaction object.
- **`PUT /api/transactions/:id`**
  - Updates fields of an existing transaction. Returns `200` with updated object.
- **`DELETE /api/transactions/:id`**
  - Deletes transaction. Returns `200` `{ "ok": true, "deleted": true, "id": <number> }`.

---

## Wallets & Categories
- **`GET /api/wallets`** — Returns array of wallets with computed `current_balance`, `total_income`, `total_expense`, `transfer_in`, `transfer_out`.
- **`POST /api/wallets`** — Body: `{ "name": string, "initial_balance"?: number, "color"?: string, "icon"?: string, "exclude_from_total"?: boolean }`.
- **`PUT /api/wallets/:id`** — Updates wallet metadata/initial balance (cascades wallet rename across transactions).
- **`DELETE /api/wallets/:id`** — Deletes wallet if unused (`409` if referenced by transactions/recurring/templates).
- **`GET /api/categories`** — Optional `?type=Expense|Income`.
- **`POST /api/categories`** — Body: `{ "name": string, "type": "Expense"|"Income", "color"?: string, "icon"?: string }`.

---

## Analytics & Summary
- **`GET /api/summary`**
  - Optional query params: `from`, `to` (ISO or `DD/MM/YYYY` dates).
  - Returns:
    ```json
    {
      "totalIncome": 12670,
      "totalExpense": 361232,
      "netBalance": -348562,
      "byCategory": [{ "category": "Intership", "total": 154760, "count": 260 }],
      "wallets": [...],
      "monthlyTrend": [{ "month": "2026-11", "income": 0, "expense": 64756 }],
      "budgets": [...],
      "debts": { "lentPending": 0, "borrowedPending": 0 },
      "goals": [...]
    }
    ```

---

## Budgets, Recurring, Debts, Goals & Templates
- **Budgets**: `GET /api/budgets`, `POST /api/budgets` (`{ category, monthly_limit }`), `DELETE /api/budgets/:id`.
- **Recurring**: `GET /api/recurring`, `POST /api/recurring`, `POST /api/recurring/:id/execute` (logs transaction & advances `next_run_date`), `PUT /api/recurring/:id/toggle`, `DELETE /api/recurring/:id`.
- **Debts**: `GET /api/debts`, `POST /api/debts` (`{ person, type: "Lent"|"Borrowed", amount, due_date?, note? }`), `POST /api/debts/:id/pay` (`{ amount }`), `DELETE /api/debts/:id`.
- **Goals**: `GET /api/goals`, `POST /api/goals` (`{ name, target_amount, saved_amount?, target_date?, image_url? }`), `POST /api/goals/:id/add-funds` (`{ amount }`), `DELETE /api/goals/:id`.
- **Templates**: `GET /api/templates`, `POST /api/templates`, `DELETE /api/templates/:id`.

---

## CSV Import & Export
- **`GET /api/export/csv`**
  - Supports `?type=`, `?category=`, `?wallet=`, `?from=`, `?to=`, `?search=`.
  - Returns RFC-4180 CSV (`"Date","Type","Category","Amount","Currency","Memo","Wallet"`) with `Content-Disposition: attachment`.
- **`POST /api/import/csv`**
  - Accepts either `Content-Type: text/csv` (raw CSV string) or `application/json` (`{ "csv": "..." }`).
  - Returns `{ "ok": true, "imported": <number>, "skipped": <number>, "errors": [...] }`.
