# Local Development Setup Guide

## 1. Prerequisites
Ensure the following tools and versions are installed on your machine:
- Runtime: Node.js / Python / Go (Specify version)
- Package Manager: npm / pnpm / poetry / pip
- Container Runtime (Optional): Docker & Docker Compose

## 2. Step-by-Step Quickstart
```bash
# 1. Clone repository
git clone <repo-url>
cd expense-tracker

# 2. Setup environment variables
cp .env.example .env

# 3. Install dependencies
# npm install / pip install -r requirements.txt

# 4. Run database migrations / seed
# npm run db:migrate / python manage.py migrate

# 5. Start local development server
# npm run dev / python main.py
```

## 3. Verification & First Boot Check
- Open your browser to the printed LAN network URL (`http://<LAN-IP>:18473` or applicable port).
- Verify response: Status 200 OK.
