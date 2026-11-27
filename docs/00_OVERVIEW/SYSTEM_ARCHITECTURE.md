# System Architecture: expense-tracker

## 1. High-Level Architecture Overview
Provide a concise narrative of how the major components interact.

## 2. C4 Context Diagram
```mermaid
graph TD
    User["User / Client"] -->|HTTPS| WebApp["expense-tracker Application"]
    WebApp -->|Queries| DB[("Primary Database")]
    WebApp -->|API Calls| ExtService["External Services / APIs"]
```

## 3. Container & Component Decomposition
| Component | Technology | Responsibility | Dependencies |
| :--- | :--- | :--- | :--- |
| API Service | e.g. Node/Python/Go | Core business logic, auth, routes | Database, Cache |
| Web UI | e.g. React/Next.js/HTML | User interface and client state | API Service |
| Database | PostgreSQL/SQLite/MySQL | Persistent data storage | Storage volume |

## 4. Data Flow & Communication Protocols
- Client <-> Server: REST / JSON / WebSocket over TLS
- Background Tasks: Worker queue / Cron triggers
- Caching: In-memory / Redis

## 5. Security & Isolation Boundaries
- Authentication: JWT / Session tokens
- Secrets Management: Environment variables (.env)
- Network Isolation: Private VPC / Local loopback
