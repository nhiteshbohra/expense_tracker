# Data Models & Schema Ledger

## 1. Entity-Relationship Overview
```mermaid
erDiagram
    USER ||--o{ POST : creates
    USER {
        uuid id PK
        string email UK
        string name
        timestamp created_at
    }
    POST {
        uuid id PK
        uuid user_id FK
        string title
        text content
        timestamp created_at
    }
```

## 2. Table Specifications

### Table: `users`
| Column | Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `id` | UUID / String | PRIMARY KEY | Unique user identifier |
| `email` | String | NOT NULL, UNIQUE | User primary email |
| `created_at` | Timestamp | NOT NULL, DEFAULT NOW | Account creation time |

## 3. Migration Ledger
| Migration ID | Description | Applied Date | Reversible |
| :--- | :--- | :--- | :--- |
| `0001_init` | Initial base schema creation | 2026-11-28 | Yes |
| `0002_apk_parity_extensions` | Added `transactions.notes`, `transactions.fee`, `transactions.receipt_image`, and `wallets.archived` | 2026-11-28 | Yes |
