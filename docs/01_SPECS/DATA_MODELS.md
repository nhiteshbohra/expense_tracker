# Data Models & Schema Ledger

## 1. Entity-Relationship Overview
```mermaid
erDiagram
    WALLETS ||--o{ TRANSACTIONS : holds
    CATEGORIES ||--o{ TRANSACTIONS : classifies
    TRANSACTIONS ||--o{ TRANSACTION_TAGS : tagged_with
    TAGS ||--o{ TRANSACTION_TAGS : labels
    WALLETS ||--o{ RECURRING : funds
    DEVICES ||--o{ SYNC_SESSIONS : logs
    WALLETS {
        integer id PK
        text name UK
        real initial_balance
        real credit_limit
        integer billing_day
        integer due_day
        integer archived
    }
    TRANSACTIONS {
        integer id PK
        text uuid UK
        text date
        text type
        text category
        real amount
        integer amount_paise
        text wallet FK
        text transfer_wallet
        text memo
        text notes
        real fee
    }
    RECURRING {
        integer id PK
        text name
        text type
        text category
        real amount
        text wallet FK
        text frequency
        text next_run_date
        integer active
        integer auto_post
    }
    DEBTS {
        integer id PK
        text person
        text type
        real amount
        real paid_amount
        text status
        text due_date
    }
    TAGS {
        integer id PK
        text name UK
        text color
    }
    TRANSACTION_TAGS {
        integer transaction_id FK
        integer tag_id FK
    }
    DEVICES {
        text device_id PK
        text device_name
        text platform
        text status
    }
    SYNC_SESSIONS {
        text session_id PK
        text peer_device_id FK
        integer pulled_count
        integer pushed_count
        text status
    }
```

## 2. Key v1.1.0 Column Additions
- `wallets.credit_limit` (`REAL NOT NULL DEFAULT 0.0`) — Optional credit card limit for utilization tracking.
- `wallets.billing_day` (`INTEGER DEFAULT NULL`) — Optional statement generation day (1–31).
- `wallets.due_day` (`INTEGER DEFAULT NULL`) — Optional credit card payment due day (1–31).
- `recurring.auto_post` (`INTEGER NOT NULL DEFAULT 0`) — When `1`, automatically logs due transactions on startup and hourly without manual confirmation.
- `user_settings.key = 'auto_backup_dir'` — Optional local folder path for automatic encrypted `.mmbak` snapshots (Syncthing / Drive / Dropbox ready).

## 3. Migration Ledger
| Migration ID | Description | Applied Date | Reversible |
| :--- | :--- | :--- | :--- |
| `0001_init` | Initial base schema creation (`transactions`, `wallets`, `categories`, `budgets`, `recurring`, `debts`, `goals`, `templates`, sync & backup tables) | 2026-11-28 | Yes |
| `0002_apk_parity_extensions` | Added `transactions.notes`, `transactions.fee`, `transactions.receipt_image`, and `wallets.archived` | 2026-11-28 | Yes |
| `0003_v110_automation_and_credit_cards` | Added `recurring.auto_post`, `wallets.credit_limit`, `wallets.billing_day`, and `wallets.due_day` via `addColumnIfMissing` | 2026-11-28 | Yes |
| `0004_v120_yearly_books_and_archives` | Added `yearly_archives` and `archived_transactions` tables for annual rollover, opening/closing balance snapshots, and archived year inspection/restoration | 2026-11-29 | Yes |
