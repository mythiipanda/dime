# Frontend guidance

Read the root `AGENTS.md`; consult `DESIGN.md` and `/design-system` for the
surface being changed. Keep the live reference aligned when changing the shared
foundation.

- Extend `components/ds` and existing `components/ui` adapters, not local clones.
- Check the beui registry before hand-rolling behavior it already ships. Vendor
  beui components into `components/motion/` per the registry paths; motion comes
  from beui micro-interactions or emil-design-eng recipes, not bespoke keyframes.
- Unlayered legacy CSS can override layered rules: verify computed focus rings,
  not class names.
- Existing `dime.css` aliases support imported recipes. Dime's `accent` is blue;
  adapt recipes instead of changing the global role.
- Tables keep units, source, and missing values. Use `RecordsTable` for static
  evidence records, not editable grids or domain-specific tables.
- Clearly mark fixtures; component-reference interactions must not call live
  providers. Use replay fixtures for provider-free UI checks rather than burning
  model quota.
- Radix overlay DOM tests need the DOM installed before importing components;
  query portaled content through `document`, not only the React root.
- Intentionally changing a replay-covered surface requires regenerating its
  goldens in the same PR; see `e2e/README.md`.

## Design skills

Invoke craft skills at their gates, not retroactively:

- `plan-design-review` before opening a UI PR: information architecture,
  interaction states, user journey, AI-slop risk, design-system alignment,
  responsive/accessibility, and unresolved decisions. Unresolved findings block
  opening, not only merge; zero-finding passes are reported, never skipped.
- `impeccable` after build correctness is green: read its `SKILL.md` and the
  `polish`, `harden`, and `audit` references before the pass.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
