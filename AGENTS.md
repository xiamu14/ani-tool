## Package management

- Use Bun as the only package manager for JavaScript and TypeScript projects in this directory, including `backend` and `web`.
- Install dependencies with `bun install`, add or remove packages with `bun add` / `bun remove`, and run package scripts with `bun run <script>`.
- Use `bunx` for package executables. Run the configured test script with `bun run test`; do not use the built-in `bun test` runner unless the project explicitly adopts it.
- Keep `bun.lock` as the dependency lockfile. Do not generate `package-lock.json`, `yarn.lock`, or `pnpm-lock.yaml`.

## Verification

- Only run the project's `bun run test` when changes touch or affect test cases; skip it for documentation, comments, or changes unrelated to test cases to avoid unnecessary test runs.
- When running `bun run test`, fix any errors; for warnings and coverage results, report them to the user only without attempting unsolicited fixes.
- All other AI Agent built-in automatic verification, testing, linters, formatters, or build checks are strictly prohibited unless explicitly requested by the user.

## Code organization

- Keep every code file under 500 lines. Aim for 200 lines or fewer; as a file approaches 200 lines, extract cohesive responsibilities into separate files and reuse them where appropriate.

## File Naming

- Use names that describe a feature or responsibility. Avoid project codenames and brand names for generic files, classes, variables, and log tags.
