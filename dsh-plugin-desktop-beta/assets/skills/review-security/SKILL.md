---
name: review-security
description: Review a change for security vulnerabilities, then report findings by severity.
disable-model-invocation: true
---
# Security Review

Use this skill when the user asks for `/review-security` or a security review of a
change. Delegate to one review subagent when delegation is available; otherwise
review the change yourself with the same steps.

## 1. Choose the diff

Default to **branch changes** against the merge base with the repository's base
branch:

```bash
git merge-base HEAD origin/HEAD   # or main/master when origin/HEAD is unset
git diff <merge-base>
git status --short
```

Use **uncommitted changes** (`git diff HEAD`) when the user asks only for the
working tree. When the user names a PR or branch, check that branch out first; if
the checkout would overwrite local files, ask before stashing.

## 2. Delegate

Launch exactly one security-review subagent with the session's delegation tool
(`subagent` by default). Do not compute the diff yourself; the child runs git in
the same workspace.

```text
Perform a security review of this repository's changes. Work read-only: do not
edit files, do not commit, do not exploit anything beyond reading code.

Repository: <absolute repository path>
Diff: branch changes against <base branch>
Custom instructions: <only when the user gave specific security criteria>

Check for:
- injection: SQL, shell, template, log, and prompt injection
- missing authorization or authentication checks, and privilege escalation
- unsafe deserialization, path traversal, and arbitrary file read/write
- SSRF, unsafe URL fetching, and unvalidated redirects
- secrets, credentials, or tokens committed or logged
- weak crypto, predictable randomness, and missing TLS verification
- unsafe handling of untrusted input across trust boundaries
- dependency or configuration changes that widen exposure

Report one row per finding as: Severity (critical/high/medium/low) | Location
(file:line) | Finding. Include the attack path in one sentence. Sort by severity,
highest first. Say "no findings" when the diff is clean. If the diff is empty,
say so and stop.
```

## 3. Wait for the result

The delegation call returns immediately with `started subagent <name>`. The
runtime delivers the final answer as a completion notice on a later turn. End the
turn once the delegation is started; do not sleep or poll. If a `wait_agent` tool
exists, you may use it instead of ending the turn.

If the child fails before reporting, retry once with the same prompt. If it fails
again, stop and give the user the short error.

## 4. Summarize

- Empty diff: one sentence saying there is nothing to review.
- No issues: `Security review found no issues.`
- Issues: a compact Markdown table with exactly these columns — Severity,
  Location, Finding — with `file:line` in the Location column and rows sorted by
  severity.

Do not fix findings, commit, or rerun the review unless the user asks for that
next step.

## Fallback without subagents

When no delegation tool is available, perform the same checks yourself over the
chosen diff and produce the same table. State that the review ran in this session
instead of a subagent.
