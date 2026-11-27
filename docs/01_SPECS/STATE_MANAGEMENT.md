# State Management & Lifecycle

## 1. Client-Side State
- **Global State:** (e.g., Zustand, Redux, React Context, Pinia)
- **Server Cache:** (e.g., TanStack Query, SWR, Apollo Client)
- **Persistence:** LocalStorage / IndexedDB conventions

## 2. Server-Side State & Caching
- **Session Store:** In-memory / Redis
- **Cache Strategy:** Cache-aside with TTL
- **Invalidation Events:** On entity mutation (create, update, delete)
