# Engineering Conventions & Guidelines

## 1. Code Style & Tooling
- Linter: ESLint / Ruff / Flake8
- Formatter: Prettier / Black
- Run checks command: `npm run lint` or `ruff check .`

## 2. Git Commit Conventions
Follow [Conventional Commits](https://www.conventionalcommits.org/):
- `feat:` A new user-facing feature
- `fix:` A bug fix
- `docs:` Documentation only changes
- `refactor:` Code change that neither fixes a bug nor adds a feature
- `test:` Adding missing tests or correcting existing tests
- `chore:` Tooling, dependency updates, build configurations

## 3. Branching & PR Strategy
- Main Branch: `main` (always deployable)
- Feature Branches: `feat/feature-name` or `fix/bug-description`
