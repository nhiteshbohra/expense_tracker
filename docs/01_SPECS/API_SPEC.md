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
