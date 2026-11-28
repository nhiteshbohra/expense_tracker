# Git Hygiene, Attribution & Pre-Push Safety — hermes-expense-tracker

## 1. Commit & Attribution Rules
- **Zero AI Co-Author Trailers**: Never add `Co-Authored-By: Claude ...`, `Co-Authored-By: Anthropic ...`, or AI email trailers to commit messages.
- **Preserve Code & History**: Never delete legitimate source code, comments, or commit messages when cleaning Git metadata.
- **No Destructive Commands**: Never run `git reset --hard` or `git clean -fd` without explicit user confirmation; create backup branch refs before any history rewrite.

## 2. Pre-Push Hard-Coded Value Check (Mandatory Before `git push`)
Before pushing any branch, scan pending diffs for:
- API keys, tokens, passwords, or private credentials
- Personal emails, usernames, or absolute local machine paths
- Internal-only URLs, hardcoded IPs/ports, or debug flags left enabled

Report any findings (file, line, branch) and ask for confirmation before pushing.
