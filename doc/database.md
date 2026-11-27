# Database Design

## 1. Engine & Configuration
- **Engine**: Built-in Node.js SQLite (`node:sqlite` `DatabaseSync`), initialized in `src/config/database.js`.
- **Journal Mode**: `WAL` (Write-Ahead Logging) with `foreign_keys = ON` and `busy_timeout = 5000`.
- **Default File**: `expenses.db` in the project root (configurable via `DB_PATH` or `createApp({ dbPath })`).

---

## 2. Schema & Entities

### `transactions`
Stores Expense, Income, and Wallet-to-Wallet Transfer records.
| Column | Type | Constraints / Default | Description |
|--------|------|-----------------------|-------------|
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | Unique ID |
| `date` | `TEXT` | `NOT NULL` | ISO-8601 UTC timestamp |
| `type` | `TEXT` | `CHECK(type IN ('Expense','Income','Transfer'))` | Transaction type |
| `category` | `TEXT` | `NOT NULL` | Category name (`Transfer` for transfers) |
| `amount` | `REAL` | `NOT NULL` | Positive magnitude in currency |
| `currency` | `TEXT` | `DEFAULT 'INR'` | Currency code |
| `memo` | `TEXT` | `DEFAULT ''` | User note/description |
| `wallet` | `TEXT` | `DEFAULT 'UPI'` | Source wallet |
| `transfer_wallet` | `TEXT` | `DEFAULT NULL` | Destination wallet for transfers |
| `created_at` | `INTEGER` | `DEFAULT (strftime('%s','now'))` | Creation epoch seconds |

Indexes: `idx_txn_date`, `idx_txn_type`, `idx_txn_cat`, `idx_txn_wal`, `idx_txn_xwal`.

### `wallets`
| Column | Type | Constraints / Default | Description |
|--------|------|-----------------------|-------------|
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | Unique ID |
| `name` | `TEXT` | `UNIQUE NOT NULL` | Wallet name (`UPI`, `Cash`, etc.) |
| `color` | `TEXT` | `DEFAULT '#8b5cf6'` | Hex color |
| `icon` | `TEXT` | `DEFAULT 'wallet'` | Icon identifier |
| `initial_balance` | `REAL` | `DEFAULT 0.0` | Opening balance |
| `exclude_from_total` | `INTEGER` | `DEFAULT 0` | `1` to exclude from net totals |
| `created_at` | `INTEGER` | `DEFAULT (strftime('%s','now'))` | Creation epoch |

**Live Wallet Balance Formula** (computed in `src/models/walletModel.js`):
$$\text{current\_balance} = \text{initial\_balance} + \sum\text{Income} - \sum\text{Expense} - \sum\text{Transfer Out} + \sum\text{Transfer In}$$

### `categories`
`id`, `name` (`UNIQUE NOT NULL`), `type` (`'Expense' | 'Income'`), `color`, `icon`, `created_at`.

### `budgets`
`id`, `category` (`UNIQUE NOT NULL`), `monthly_limit` (`REAL NOT NULL`), `created_at`.
Spent amount is aggregated over `[monthStart, nextMonthStart)` in UTC for `type = 'Expense'`.

### `recurring`
`id`, `name`, `type` (`'Expense' | 'Income'`), `category`, `amount`, `wallet`, `memo`, `frequency` (`'daily' | 'weekly' | 'monthly' | 'yearly'`), `next_run_date` (`YYYY-MM-DD`), `active` (`1 | 0`), `last_run_date`, `created_at`.

### `debts`
`id`, `person`, `type` (`'Lent' | 'Borrowed'`), `amount`, `paid_amount` (`DEFAULT 0.0`), `due_date`, `note`, `status` (`'Pending' | 'Partially Paid' | 'Settled'`), `created_at`.

### `goals`
`id`, `name`, `target_amount`, `saved_amount` (`DEFAULT 0.0`), `target_date`, `image_url`, `created_at`.

### `templates`
`id`, `name`, `type` (`'Expense' | 'Income'`), `category`, `amount`, `wallet`, `memo`, `created_at`.

---

## 3. Seeding & Migrations
- **Idempotent Seeding (`src/services/seedService.js`)**: Seeds default wallets (`UPI`, `Cash`, `Bank Account`, `Card`), categories (including `Intership` for CSV compatibility), quick templates, sample goals, and budgets when their respective tables are empty. Imports the CSV dataset only when `transactions` is empty.
- **Schema Migration (`src/config/database.js`)**: Automatically upgrades legacy `transactions` tables (which lacked `'Transfer'` in the `CHECK` constraint or `transfer_wallet`) inside an atomic transaction without data loss.
