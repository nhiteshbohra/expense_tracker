# Project Brief: RupeeTrack

## 1. Executive Summary
- **Project Name:** RupeeTrack (`rupeetrack`)
- **Status:** Active
- **Created Date:** 2026-11-28
- **Primary Objective:** A zero-cost, offline-first personal finance & expense tracker with bidirectional LAN/QR multi-device sync across native Desktop (Windows/Linux Tauri app) and Mobile (Android APK).

## 2. Problem Statement
Users need a fast, privacy-preserving expense tracker inspired by Money Manager that works 100% offline without paid cloud subscriptions, supports seamless Money Manager CSV import/export (with deduplication), and synchronizes transactions, wallets, budgets, goals, debts, recurring items, and tags across laptop and phone over local Wi-Fi.

## 3. Target Audience & Personas
- **Primary Persona:** Individual users tracking daily personal finances across desktop and Android devices without cloud lock-in.
- **Key Use Cases:**
  1. Quick expense, income, and wallet-to-wallet transfer logging (including offline Android APK mode).
  2. Multi-device LAN synchronization via QR pairing, conflict resolution, and encrypted AES-256-GCM backups.
  3. Monthly category budgeting, savings goals, debt/IOU tracking, recurring transactions, and RFC-4180 CSV import/export.

## 4. Core Scope (MoSCoW)
- **Must Have:**
  - Transaction CRUD, Transfers, Wallets, Categories, Tags, and Monthly Budgets.
  - Offline-first Android APK (`localStorage` fallback) and Express + SQLite backend.
  - Zero-cost LAN discovery/QR pairing, bidirectional delta sync, conflict resolution, and AES-256-GCM backups.
  - Idempotent Money Manager CSV import/export.
- **Should Have:**
  - Recurring transactions, savings goals, debts/IOUs, quick templates, keyboard shortcuts, and insight summaries.
- **Could Have:**
  - Scheduled automatic local encrypted backups with retention pruning.
- **Won't Have (Explicit Out-of-Scope):**
  - Paid cloud hosting, Cloudflare Workers/R2/D1 integrations, or third-party SaaS auth/telemetry.

## 5. Technology Stack Summary
- **Frontend / Client:** Vanilla HTML5/CSS3/ES Modules UI packaged inside Tauri v2 (Desktop) and Capacitor 8 (`@capacitor/android`) for Android APK (`RupeeTrack.apk`), with `localStore.js` offline store.
- **Backend / API:** Node.js, Express 4 (`src/app.js`, `server.js`), Server-Sent Events (SSE), UDP LAN discovery.
- **Database / Storage:** SQLite (`node:sqlite` with WAL mode) on server; `localStorage` in standalone APK mode.
- **Infrastructure / Cloud:** None (100% local/LAN, zero cloud dependencies).
