---
name: create-rule
description: >-
  Create persistent AI guidance for a project. Use when you want to add coding
  standards, record conventions, scope instructions to one folder, or create
  and update AGENTS.md files.
---
# Creating Project Rules

Rules are durable instructions the agent reads at the start of every session.
This application loads `AGENTS.md` files (it also accepts `CLAUDE.md`), so a
rule is a section in the right `AGENTS.md`, not a separate rule format.

## Gather Requirements

Before writing a rule, determine:

1. **Purpose**: What should this rule enforce or teach?
2. **Scope**: Should it apply to the whole project, or only one folder?
3. **Concrete examples**: Which real patterns should it point at?

### Inferring from Context

If you have previous conversation context, infer rules from what was discussed.
You can add several focused sections when the conversation covers distinct
topics. Do not ask redundant questions when the context already answers them.

### Required Question

If the user has not specified scope, ask:

- "Should this apply to the whole project, or only to one folder?"

Use the AskQuestion tool when available; otherwise ask conversationally.

---

## Where Rules Live

| Scope | Path | Applies to |
|-------|------|------------|
| Personal (this app) | `$DSH_HOME/AGENTS.md` | Every session on this machine |
| Personal (shared) | `~/.agents/AGENTS.md` | Every session, shared agents root |
| Project root | `<repo>/AGENTS.md` | The whole repository |
| Folder | `<repo>/src/api/AGENTS.md` | That folder and its subfolders |

A nested file applies to its own directory tree and takes precedence over a
broader file when both are loaded. Prefer a root rule for project-wide
standards and a nested rule only when a folder genuinely differs.

## Rule Format

Rules are plain Markdown — no frontmatter, no `.mdc`, no glob syntax. Scoping
comes from the file's location.

````markdown
## TypeScript standards

- Prefer `unknown` over `any` at module boundaries.
- Handle every rejected promise; never leave a floating `await`.
- Export types from the module that owns the value.

```ts
// Good
export function parse(input: unknown): Config { ... }
```
````

Use `##` sections so several rules can share one file without becoming one
blob. Keep the file under roughly 500 lines; move long reference material into
`docs/` and link it from the rule.

## Configurations

### Whole project

Put the section in the repository root `AGENTS.md`. Use this for build and test
commands, language conventions, and review expectations.

### One folder

Create `AGENTS.md` inside that folder. Use this for a package that differs from
the rest of the repo, such as a React app beside a Node service.

### Personal preference

Put the section in `$DSH_HOME/AGENTS.md`. Use this for habits that should follow
you across repositories, not for facts about one codebase.

---

## Best Practices

### Keep Rules Concise

- **Under 50 lines per topic**: split unrelated topics into separate sections.
- **One concern per section**: a rule should be easy to find and update.
- **Actionable**: write instructions the agent can follow, not background essays.
- **Concrete examples**: show the preferred shape next to the rejected one.
- **No time-sensitive wording**: describe the current convention, not a migration
  window.

### Avoid Duplication

If the repository already documents a convention, link to it instead of copying
it. Duplicated rules drift and the agent then follows two versions.

### Precedence

More specific files win. Do not repeat a root rule inside a nested file just to
restate it; state only the difference.

---

## Example

````markdown
## API handlers

- Validate the request body before touching the database.
- Return the shared error envelope from `src/api/errors.ts`.
- Keep handlers thin: business logic belongs in `src/services/`.

```ts
// Bad: validation inside the handler after the query
const row = await db.get(id)
if (!row) return new Response('missing', { status: 404 })

// Good: validate, then delegate
const input = schema.parse(body)
const result = await service.get(input)
```
````

---

## Checklist

- [ ] Rule lives in the narrowest `AGENTS.md` that covers its scope
- [ ] Content is plain Markdown with no frontmatter or `.mdc` syntax
- [ ] Section has one concern and concrete examples
- [ ] Nested rules state only the difference from broader ones
- [ ] No duplicated or time-sensitive guidance
- [ ] File stays concise; long material is linked, not inlined
