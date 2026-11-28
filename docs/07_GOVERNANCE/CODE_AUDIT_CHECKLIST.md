# Universal Code Audit & Cleanup Checklist — hermes-expense-tracker

Follow this phased discipline whenever auditing or cleaning up the codebase:

## Global Audit Rules
1. **Baseline first**: Run tests, lint, type checks, and build before editing; if baseline fails, report it first.
2. **Prove, don't assume**: Every removal or bug report must cite exact file, line, and search/verification evidence.
3. **Smallest correct change**: Do not mix unrelated style refactors into bug-fix or cleanup commits.
4. **Never hide failures**: Never add silent `catch`/`pass` blocks, weaken assertions, or delete failing tests.
5. **No secrets in output**: Report secret locations without printing secret values.

## Audit Phases
- **Phase 0 — Discovery & Baseline**: Entry points, dependencies, dynamic usage patterns, static analysis, baseline test run.
- **Phase 1 — Unused Files**: Check static/dynamic imports, config/build/CI references, assets, and scripts before removing.
- **Phase 2 — Unused Functions**: Report zero-use functions with evidence before removing.
- **Phase 3 — Bugs, Security & Data-Loss Risks**: Check error handling, concurrency, input validation, and long-running job safety.
- **Phase 4 — Verification**: Re-run full tests, lint, and build after each logical group of changes.
