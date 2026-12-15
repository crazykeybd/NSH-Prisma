---
name: review-code
description: Review a change for correctness, regressions, and maintainability, then report findings by severity.
disable-model-invocation: true
---
# Code Review

Use this skill when the user asks for `/review-code` or a general review of a
change. Delegate to one review subagent when delegation is available; otherwise
review the change yourself with the same steps.

## 1. Choose the diff

Default to **branch changes**: the commits, staged files, and unstaged files that
differ from the merge base with the repository's base branch.

```bash
git merge-base HEAD origin/HEAD   # or main/master when origin/HEAD is unset
git diff <merge-base>
git status --short
```

Use **uncommitted changes** instead when the user asks only for the working tree,
dirty files, or not-yet-committed work:

```bash
git diff HEAD
git status --short
```

When the user names a PR or branch, resolve it to that head branch and check it
out first. If the checkout would overwrite local files, explain the blocker and
ask before stashing; stash only after the user confirms.

## 2. Delegate

Launch exactly one review subagent with the session's delegation tool (`subagent`
by default; other instances may be named `codex`, `claude_code`, and so on). Do not
compute the diff yourself and paste it in — the child runs git in the same
workspace. Give it the absolute repository path anyway, so the review survives a
changed working directory.

Use this prompt shape:

```text
Review this repository's changes and report findings only. Work read-only: do
not edit files, do not commit, do not push.

Repository: <absolute repository path>
Diff: branch changes against <base branch>
Custom instructions: <only when the user gave specific review criteria>

Check for:
- correctness bugs, unhandled edge cases, and regressions
- broken error handling and silent failures
- race conditions, leaked resources, and unbounded work
- API or data-contract changes that break callers
- missing or misleading tests for the changed behavior
- unnecessary complexity and duplicated logic

Report one row per finding as: Severity (critical/high/medium/low) | Location
(file:line) | Finding. Sort by severity, highest first. Say "no findings" when the
diff is clean. If the diff is empty, say so and stop.
```

## 3. Wait for the result

The delegation call returns immediately with `started subagent <name>`. The
runtime delivers the child's final answer as a completion notice on a later turn.
End the turn once the delegation is started; do not sleep, poll, or re-send the
task. If a `wait_agent` tool exists, you may use it to wait for the next inbox
message instead of ending the turn.

If the child fails before reporting, retry once with the same prompt. If it fails
again, stop and give the user the short error. Do not keep retrying.

## 4. Summarize

- Empty diff: one sentence saying there is nothing to review.
- No issues: `Code review found no issues.`
- Issues: a compact Markdown table with exactly these columns — Severity,
  Location, Finding — with `file:line` in the Location column and rows sorted by
  severity.

Do not fix findings, commit, or rerun the review unless the user asks for that
next step.

## Fallback without subagents

When no delegation tool is available, perform the same checks yourself over the
chosen diff and produce the same table. State that the review ran in this session
instead of a subagent.
