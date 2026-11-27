# Testing Strategy & Guide

## 1. Test Architecture
- **Unit Tests:** Fast, isolated tests mocking external boundaries.
- **Integration Tests:** Database and API route integration tests.
- **End-to-End (E2E):** Critical user workflows.

## 2. Running Tests
```bash
# Run all tests
npm test # or pytest

# Run with test coverage
npm test -- --coverage # or pytest --cov
```

## 3. Target Coverage
- Minimum target code coverage: **80%** on core business logic.
