# API Specification & Contracts

## 1. General Standards
- **Base URL:** `http://localhost:PORT/api/v1`
- **Content-Type:** `application/json`
- **Authentication:** Bearer Token via `Authorization: Bearer <token>`
- **Standard Error Response:**
```json
{
  "error": {
    "code": "BAD_REQUEST",
    "message": "Human readable explanation",
    "details": []
  }
}
```

## 2. Endpoints Inventory

### Health Check
- **Endpoint:** `GET /health`
- **Auth Required:** No
- **Response (200 OK):**
```json
{
  "status": "healthy",
  "timestamp": "2026-11-28"
}
```

### [Add Resource Name Here]
- **Endpoint:** `GET /api/v1/resources`
- **Description:** Retrieve paginated list of resources.
- **Query Parameters:**
  - `page` (optional, default: 1)
  - `limit` (optional, default: 20)
- **Response (200 OK):**
```json
{
  "items": [],
  "total": 0,
  "page": 1
}
```

### Quick Log Presets (`/api/templates`)
- `GET /api/templates` — List all quick log presets ordered by `id ASC`.
- `POST /api/templates` — Create a new quick log preset (`name`, `type`, `category`, `amount`, `wallet`, `memo`).
- `PUT /api/templates/:id` — Update an existing quick log preset's `name`, `type`, `category`, `amount`, `wallet`, and `memo`.
- `DELETE /api/templates/:id` — Delete a quick log preset by ID.

### Wallets & Transactions Extensions
- `POST /api/wallets/:id/adjust` — Adjust wallet current balance to `target_balance` by logging an automatic balance adjustment transaction.
- `PUT /api/wallets/:id` — Supports `name`, `color`, `icon`, `initial_balance`, `exclude_from_total`, and `archived`.
- `POST/PUT /api/transactions` — Supports `notes`, `fee` (Transfer fee), and `receipt_image` (optional image data URL).
- `POST /api/sync/client-ack` — Records client-initiated mobile sync completion (`device_id`, `pulled`, `pushed`) in `devices.last_sync_at` and `sync_sessions`.
