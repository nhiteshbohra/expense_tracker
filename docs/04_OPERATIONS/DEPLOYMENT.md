# Deployment & Release Engineering

## 1. Infrastructure Architecture
- **Target Platform:** Cloud / VPS / Serverless / Docker
- **Environments:** Development, Staging, Production

## 2. Production Build Sequence
```bash
# Build production bundle
npm run build # or docker build -t expense-tracker:latest .
```

## 3. CI/CD Pipeline
- Automated steps executed on every push to `main`:
  1. Linting & Type-check
  2. Test suite execution
  3. Container / Asset build
  4. Deployment to staging -> automated smoke test -> production

## 4. Rollback Procedure
If a critical defect is discovered in production:
1. Revert to previous image tag / git commit hash.
2. If database migration occurred, verify down-migration safety before rolling back code.
