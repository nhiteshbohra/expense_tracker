# Operational Runbooks & Incident Response

## 1. System Health Verification
- Check health endpoint: `curl -i http://localhost:PORT/health`
- Check log output: `tail -f logs/app.log` or `docker logs -f <container>`

## 2. Common Alert Triage & Remediation
### Issue: Database Connection Failure
- **Symptoms:** 500 errors on API routes, logs show connection timeout.
- **Triage Steps:**
  1. Verify database service is running: `systemctl status postgresql` or `docker ps`.
  2. Verify network reachability and credentials in `DATABASE_URL`.
  3. Check connection pool exhaustion in database stats.

## 3. Backup & Recovery
- Backup schedule: Daily automated snapshots.
- Restore test procedure: Monthly dry-run restoration into staging.
