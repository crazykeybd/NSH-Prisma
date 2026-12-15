---
name: review
description: Run a code review or a security review over the current changes.
disable-model-invocation: true
---
# Review

Ask the user which review to run. Use the AskQuestion tool when it is available;
otherwise ask directly. Offer exactly one single-select question with two options:

- `code`: Code review (`/review-code`)
- `security`: Security review (`/review-security`)

After the user chooses, run the matching review once:

- Code review: follow the `/review-code` instructions.
- Security review: follow the `/review-security` instructions.

If this session has no delegation tool (subagents disabled or no backend mounted),
say so once and run the chosen review yourself, using the same scope, checks, and
report format as the skill you would have delegated to.
