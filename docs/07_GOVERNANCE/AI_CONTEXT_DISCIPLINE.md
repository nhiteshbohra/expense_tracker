# AI Coding Context Discipline — hermes-expense-tracker

Keep sessions grounded in verified repository state instead of assumptions.

## 1. Core Context Map (Read Before Coding)
- `docs/00_OVERVIEW/PROJECT_BRIEF.md` & `docs/00_OVERVIEW/SYSTEM_ARCHITECTURE.md`
- `docs/02_DEVELOPMENT/CONVENTIONS.md` & `docs/02_DEVELOPMENT/TESTING_GUIDE.md`
- `docs/03_DECISIONS/README.md` (check rejected/accepted decisions before re-proposing)
- `docs/06_AUDIT_TRAIL/TASK_LOG.md` & `docs/06_AUDIT_TRAIL/KNOWN_ISSUES.md`

## 2. Mandatory Working Rules
1. **Read before editing**: Read the relevant `docs/` specs and target source files before changing code.
2. **Never guess**: If unsure whether a file, function, or behavior exists, inspect it directly; never state assumptions as fact.
3. **Respect intentional items**: Never silently "fix" items marked intentional in `KNOWN_ISSUES.md` without asking.
4. **Flag contradictions**: If code contradicts `docs/`, stop and report which is stale rather than guessing.
5. **Keep it lean**: Update `TASK_LOG.md`, `CHANGELOG.md`, and affected specs at the end of every session; prune stale entries.
