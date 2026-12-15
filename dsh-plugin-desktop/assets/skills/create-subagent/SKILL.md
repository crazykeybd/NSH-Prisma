---
name: create-subagent
description: Create a DSH agent preset and make it delegable as a subagent; use when adding a specialized reviewer, researcher, or domain agent.
disable-model-invocation: true
---
# Creating a Subagent

In this application a subagent is an **agent preset**: a declarative composition of
persona, tools and prompt sections. There is no `~/.cursor/agents/` or
`~/.codex/agents/` directory, no markdown agent file, and no `subagent_type`
string. Do not create those.

Two declarations make a preset usable as a subagent:

1. a preset row (`@deepseek-ai/dsh-agent-preset`) that composes the child;
2. a delegation row (`@deepseek-ai/dsh-tool-subagent`) that allows that preset id.

## 1. Gather Requirements

Ask for, or infer from context:

- **Purpose**: what the child does that the parent should not do inline?
- **Tools**: the minimum set it needs. A reviewer usually reads files and runs
  read-only git; it rarely needs write or edit.
- **History**: a fresh child (spawn) or one seeded with the parent's history
  (fork)?
- **Reach**: may the parent pick it per call (`agent_preset`), or should it be
  the default child preset?
- **Continuation**: must the parent message it again later, or is one result
  enough?

Presets work only with the in-process `spawn` provider. Fork and external
backends (Codex, Claude Code, ACP, SDK) reject `agent_preset`.

## 2. Write the Bundle

Create a directory in the workspace with exactly two files. Pick an id of
lowercase letters, digits and hyphens.

`dsh-review-preset/package.json`:

```json
{
  "name": "@local/dsh-review-preset",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" } }
}
```

`dsh-review-preset/cordis.patch.yml`:

```yaml
- insert:
    - id: preset-review
      name: '@deepseek-ai/dsh-agent-preset'
      config:
        id: review
        name: Review
        description: Reviews a change and reports findings by severity.
        order: 10
        plugins:
          - id: persona
            name: '@deepseek-ai/dsh-persona'
            config:
              prefix: |-
                You review code changes. Read only; never edit, commit, or push.
                Report findings as severity | file:line | finding.
          - id: tool-fs
            name: '@deepseek-ai/dsh-tool-fs'
            config:
              read: true
              readImage: false
              write: false
              edit: false
          - id: tool-bash
            name: '@deepseek-ai/dsh-tool-bash'
```

Rules for the declaration:

- The Loader row id is `preset-<id>` by convention; `config.id` is the identity
  sessions and delegation calls save.
- `plugins` is required. Omit a child id and the Loader assigns one.
- `name`, `description`, `order` are roster presentation; `description` is what
  the user sees when picking an agent.
- Compose only packages the installation already provides. `@deepseek-ai/dsh-persona`,
  `@deepseek-ai/dsh-tool-fs`, `@deepseek-ai/dsh-tool-bash` and
  `@deepseek-ai/dsh-tool-fs-search` are the usual base. When unsure whether a
  package exists, run `plugin_manager action: list_plugins` and read the rows the
  installation already mounts.
- Do not add `persona` or `toolFilter` to a tool's config; both were removed.

## 3. Make It Delegable

If the session's `subagent` tool already exposes `agent_preset` with your id in its
enum, skip this step. Otherwise add an override row to the **same** patch:

```yaml
- id: tool-subagent
  name: '@deepseek-ai/dsh-tool-subagent'
  config:
    provider: spawn
    toolName: subagent
    allowedAgentPresets:
      - standard
      - review
```

- An override replaces the complete config. Restate `provider` and `toolName`,
  and keep every preset id the user already relies on.
- `allowedAgentPresets` becomes the model's optional `agent_preset` enum.
- Set `agentPreset: review` only when every delegated task should use this child
  by default; otherwise leave it out and let the caller choose.
- Do not add `allowedAgentPresets` to `subagent_fork`; fork rejects presets.

## 4. Install

Install the directory with the management tool:

```text
plugin_manager  action: install_bundle  target: <absolute bundle directory>
```

It runs package installation and bundle selection itself. Do not reproduce those
steps with `pnpm add` or shell commands.

Every `plugin_manager` action needs full access or approval, and installing a
bundle executes Host code. Show the user the two files and get explicit
confirmation before installing. Never install a bundle the user has not reviewed.

## 5. Verify

```text
plugin_manager  action: list_bundles     # bundle present, rows listed
plugin_manager  action: list_plugins     # preset-review activated
```

A declaration that fails activation stays on the roster with its diagnostic and
cannot compose a session until you fix the patch and reinstall.

Then verify in a **new** session — existing sessions and children keep the
composition they started with:

```text
subagent  description: "Review current changes"
          name: "reviewer"
          prompt: "<self-contained review task>"
          agent_preset: "review"
```

The call returns `started subagent <name>` immediately; the result arrives as a
completion notice. Use `wait_agent` when you need to block, otherwise end the turn.

## 6. Change or Remove It

- To change a shipped preset, override its Loader row id and restate the complete
  config; never edit the bundle inside the installation.
- To change your own preset, edit the bundle files, reinstall the same bundle,
  and start a new session.
- To remove it, `plugin_manager  action: remove_bundle  target: <package name>`.

## Avoid

- `$DSH_HOME/.agent-presets/<id>/` — legacy, no longer read; do not recreate it.
- Writing agent markdown files, `.mdc` rules, or `hooks.json`.
- Giving a read-only child write or edit tools "just in case".
- Raising delegation depth beyond the default `1` unless the user asks; a child at
  the cap cannot delegate further.
