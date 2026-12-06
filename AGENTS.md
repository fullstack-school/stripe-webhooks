# AGENTS.md

Instructions for coding agents working in this repo. It is the example code for the fullstack.school
article "Stripe webhook idempotency needs more than an event ID table" (https://fullstack.school/stripe-webhook-idempotency/).

- Node 24.7 or later runs the TypeScript in `src/` and `test/` directly: no build step. Imports use the
  `.ts` extension, and only type syntax Node can strip is allowed (`erasableSyntaxOnly`).
- `npm run check` runs the type check, Biome and the tests. Run it before you finish.
- The README is checked in CI against the fullstack.school README standard
  (https://github.com/fullstack-school/example-kit). Code blocks marked `<!-- include: file#region -->` are
  copied from the `#region` markers in the source: change the source, then run
  `npx --yes -p github:fullstack-school/example-kit check-readme --fix`.
- Runtime dependencies: `pg`, `stripe` (signing and verifying events, the API client) and `embedded-postgres` (a real
  Postgres for the tests, no Docker). Keep it to those.
