# Reverse-Engineering Findings (`Money Manager.apk`)

## 1. Target Package Metadata
- **APK File**: `Money Manager.apk`
- **Package Name**: `com.ktwapps.walletmanager`
- **Architecture**: Native Android (Kotlin/Java, Room SQLite persistence, 8 DEX files, ViewBinding/Compose UI).

---

## 2. Extracted Room Database Schema
Inspection of `classes*.dex` (`com.ktwapps.walletmanager.Database.AppDatabaseObject`) revealed 16 domain tables:
- `account`: `id`, `type`, `name`, `currency`, `ordering`, `currency_symbol`, `balance`
- `wallet`: `id`, `name`, `color`, `amount`, `initial_amount`, `active`, `account_id`, `ordering`, `exclude`, `currency`, `icon`, `type`, `due_date`, `statement_date`, `credit_limit`, `hidden`
- `category`: `id`, `name`, `color`, `type`, `active`, `ordering`, `icon`, `account_id`, `default_category`
- `subcategory`: `id`, `category_id`, `name`, `ordering` *(omitted in our simplified rebuild per user choice)*
- `trans`: `id`, `note`, `memo`, `type`, `amount`, `date_time`, `account_id`, `fee_id`, `category_id`, `subcategory_id`, `wallet_id`, `transfer_wallet_id`, `trans_amount`, `debt_id`, `debt_trans_id`
- `media`: `id`, `path`, `trans_id` *(omitted per user choice)*
- `budget` & `budgetCategory`: `id`, `name`, `amount`, `spent`, `status`, `period`, `color`, `repeat`, `account_id`, `category_id`, `start_date`, `end_date`
- `recurring`: `id`, `note`, `memo`, `type`, `recurring_type`, `repeat_type`, `repeat_date`, `increment`, `amount`, `date_time`, `until_time`, `last_update_time`, `account_id`, `category_id`, `wallet_id`, `subcategory_id`, `transfer_wallet_id`, `trans_amount`, `is_future`
- `debt`, `debtTrans`, `debtMedia`: Lending/borrowing tracker with partial repayments and due dates
- `goal` & `goalTrans`: Savings targets with saved progress and target dates
- `template`: Quick 1-tap transaction presets
- `currency`: Multi-currency conversion rates *(omitted per user choice; standardized on INR)*

---

## 3. CSV Export Format Compatibility
Exports from `com.ktwapps.walletmanager` (`ExportActivity`) use RFC-4180 CSV with 7 quoted columns:
```csv
"Date","Type","Category","Amount","Currency","Memo","Wallet"
"16/11/2026, 04:59","Expense","Personal","-670.00","INR","movie","Cash"
```
- Dates use `DD/MM/YYYY, HH:mm`.
- Expense amounts are formatted with a leading `-` on export.
- Our `csvService.js` preserves full round-trip compatibility with this format while storing normalized ISO-8601 dates and positive magnitudes internally.
