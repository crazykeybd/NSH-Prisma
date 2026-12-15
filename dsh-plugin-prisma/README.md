# dsh-plugin-prisma

Prisma test-bench integration for DSH Desktop Next.

## What it provides

- A managed local Prisma server per Agent workspace, bound to an OS-assigned
  loopback port. A healthy embedded instance published in `log/dsh-port.json`
  is reused; `PRISMA_URL` can attach to an existing instance. Stopping detaches
  instead of terminating an attached process.
- An optional remote mode for a centralized Prisma server, with an optional
  Host-owned SSH tunnel (password or key login, pinned host keys, reconnects):
  the plugin logs in, activates the project mapped to each workspace, keeps the
  session cookie and re-authenticates once after a `401`. The local workspace is
  not written to in this mode.
- A `Prisma 测试` Agent preset whose tools read projects, input cards, scripts,
  runs, results and logs through Prisma's REST API.
- A built-in `prisma-remote-workflow` skill registered with the Prisma preset:
  it drives the full status, project, file, input-card, script, run and result
  workflow, with write-impact and conflict-handling rules.
- A first-class sidebar entry that opens the DSH Session and places the Prisma
  UI in the official right-sidebar Browser tab.
- Embedded mode for Prisma: its own AI controls are hidden and every
  `/api/ai/*` route returns `403 ai_disabled`.

## Workspace layout

The Agent workspace is the Prisma project boundary. The first time Prisma opens
for a workspace, NSH creates:

```text
<workspace>/.prisma/
  project.json
  config.yaml
  inputs/
  data/
  test_cases/
  log/
  exports/
```

- Every workspace gets its own Prisma process and port, so input cards, results
  and run logs never mix across workspaces.
- Prisma's "project" is fixed to the current Agent workspace; selection, create,
  open and delete controls are hidden.
- Agent tools resolve the workspace from the current Session's working
  directory, so the conversation and the Prisma surface always operate on the
  same `.prisma` data.
- The software library is shared by every workspace and defaults to
  `<NSH data directory>/prisma/software-library`, for example
  `C:\Users\<user>\.nsh\prisma\software-library`. On first launch, bundled
  entries are copied from the Prisma checkout.

## Configuration

The runtime resolves in this order:

1. plugin config (`home`, `python`, `sharedRoot`, `url`, `remote`, `username`,
   `password`, `projectId`, `projectName`, `projects`)
2. `PRISMA_HOME`, `PRISMA_PYTHON`, `PRISMA_SHARED_ROOT`, `PRISMA_URL`
   and, in remote mode, `PRISMA_REMOTE_URL`, `PRISMA_REMOTE_USERNAME`,
   `PRISMA_REMOTE_PASSWORD`, `PRISMA_REMOTE_PROJECT_ID`,
   `PRISMA_REMOTE_PROJECT_NAME`
3. `Prisma/prisma` under each ancestor of the Host working directory, then
   `D:\codex\Prisma\prisma`

The repository's one-click launcher discovers `..\Prisma\prisma` or a nested
`Prisma\prisma` checkout when `PRISMA_HOME` is unset. For any other layout,
point `PRISMA_HOME` at the checkout containing `api/server.py`.

The shared software-library root defaults to `<DSH_HOME>/prisma` (`~/.nsh/prisma`
inside NSH). To place it on another drive, uncomment the `PRISMA_SHARED_ROOT`
line in `run-nsh.cmd` and set the desired path, or export the variable before
launching:

```bat
set "PRISMA_SHARED_ROOT=D:\NSHPrismaShared"
```

`PRISMA_DATA_ROOT` only applies to the legacy mode without an Agent workspace
(for example a directly launched Host or plugin tests). Workspace mode always
ignores it and writes to `<workspace>\.prisma`.

If a workspace really should keep its software library inside its own
`.prisma`, point `PRISMA_SHARED_ROOT` at `<workspace>\.prisma`; the library then
stops being shared with other workspaces.

`PRISMA_HOME` selects the Prisma checkout (auto-detected at
`D:\codex\Prisma\prisma` by default). `PRISMA_SHARED_ROOT` selects the software
library; input cards, scripts and results are relative to the current
workspace's `.prisma` directory.

In embedded mode, Prisma's "Open path" action uses an NSH local bridge to open
Windows Explorer instead of showing the server-path dialog. The bridge only
accepts loopback, embedded, same-origin requests carrying its per-process token.

## Remote multiuser Prisma

Keep DSH Desktop on the workstation and run Prisma centrally on the server. Open
an SSH tunnel so the server's Prisma listens on a local loopback address:

```powershell
ssh -N -L 18080:127.0.0.1:18080 user@server
```

Enable remote mode in the Prisma plugin row. Keep the password in the
environment rather than in `cordis.patch.yml`:

```yaml
- id: prisma
  name: dsh-plugin-prisma
  config:
    remote: true
    url: http://127.0.0.1:18080
    username: dsh-agent
    projects:
      "C:\\work\\cases-a":
        name: Project A
```

```powershell
$env:PRISMA_REMOTE_PASSWORD = '...'
```

The Host can also own the SSH login instead of an external `ssh -L`. The `ssh`
block is the server's system account; the outer `username` / `password` remain
the Prisma application account:

To avoid editing YAML, click the SSH connection row with the key icon just
below the Prisma row in the sidebar. The dialog accepts the server address, SSH account and
password or private key, plus the Prisma account. **Connect and open** creates
the tunnel, signs in to Prisma and opens the right-hand surface. **Remember
these settings** is on by default: after a successful connection the address,
account, password or private key and Prisma account are stored per workspace in
the local NSH credential store (`prisma/ssh-profiles` in
the NSH data directory's `.credentials.yaml`, default `~/.nsh/.credentials.yaml`,
readable by the current OS user only). The dialog
then fills them in next time, and clicking the Prisma row after an NSH restart
reconnects with the saved server. Clear the checkbox to connect without saving;
after disconnecting, **Clear saved settings** removes that workspace's profile.
Passwords and private keys are never written to logs.

```yaml
- id: prisma
  name: dsh-plugin-prisma
  config:
    remote: true
    ssh:
      host: 192.168.10.20
      port: 22
      username: prisma
      remotePort: 18080
      # localPort: 18080
      # hostKeyFingerprint: SHA256:...
      # privateKeyPath: C:\Users\me\.ssh\id_ed25519
    username: dsh-agent
    projects:
      "C:\\work\\cases-a":
        name: Project A
```

```powershell
$env:PRISMA_SSH_PASSWORD = '...'
```

The first connection records the server host key in
`<sharedRoot>/ssh-known-hosts.json` (default `~/.nsh/prisma/`) and later mismatches
are rejected. Dropped SSH connections reconnect automatically. When `ssh` is
set, `url` is ignored and the sidebar uses the same local forwarded port.

Use `privateKeyPath` (or `PRISMA_SSH_PRIVATE_KEY_PATH`) for key login and
`PRISMA_SSH_PASSPHRASE` for an encrypted key; a fingerprint pinned by the
standalone connector can be copied into `hostKeyFingerprint`. Leave `localPort`
empty to let the OS choose a free port per workspace.

Setting `PRISMA_REMOTE_URL` is enough to enable remote mode when the plugin row
does not set `remote`; set `remote: false` to force embedded mode.

`projectId` is preferable when the id is known; `projectName` resolves the id
from `/api/projects`. A workspace can also carry a non-secret
`<workspace>/.prisma/remote.json`:

```json
{ "projectId": "project-a" }
```

Remote mode never creates `<workspace>/.prisma/`, never starts Python and never
terminates the server on stop. Prisma stores the active project per user, so a
workspace re-activates its project before every tool call, and calls that share
one account are serialized inside the Host. Use one Prisma account per
concurrently active workspace when strict isolation is required; an external
browser that switches the same account's project can still interfere. The Prisma
UI in the sidebar still needs the same tunnel (or a same-origin reverse proxy);
remote mode intentionally disables the local "Open path" bridge. Do not expose
either port directly to the public network. The centralized Prisma page keeps
its normal login and project selector; the Agent still uses the project mapped
to the workspace, not whichever project the page last selected.

### Multiple remote projects in one Session

A remote centralized Prisma server also lets one Agent Session choose and create
projects explicitly:

- `prisma_project_switch` selects a project by id or exact name. Every later
  Prisma tool call in that Session activates and uses it. `clear: true` returns
  to the workspace-bound default.
- `prisma_project_create` calls the server's `/api/projects/create`, then selects
  the new project for the Session. `software_key` must name a registered server
  adapter, such as `relap5`, `nusolsyslmr` or `locust`.
- `prisma_software` lists the server's registered adapters so the Agent can
  discover the correct `software_key` before creating a project.
- `prisma_files` lists one directory inside the active project (the root by
  default), so the Agent can find `inputs/`, the `data/*.xlsx` script, check
  files and results instead of guessing paths.
- `prisma_project_activate` is the id-only alias of `prisma_project_switch` in
  remote mode; in embedded/workspace mode it still returns the workspace project.

The selection belongs to the Agent Session and does not rewrite the workspace
configuration or `cordis.patch.yml`. Prisma still stores the active project per
user, so concurrent Sessions that share one Prisma account interleave their
activations; use a separate Prisma account per Session when strict isolation is
required. Embedded/workspace mode does not support creating or switching
projects, which stay bound to the Agent workspace. A newly created project is
scaffolded by the server with `config.yaml`, template decks under `inputs/`, a
starter `data/test_data.xlsx` script, and result/report directories, so
`prisma_files` is enough to discover runnable paths.
projects.

## Build

```powershell
npx -y @yarnpkg/cli-dist@4.18.0 workspace dsh-plugin-prisma build
npx -y @yarnpkg/cli-dist@4.18.0 workspace dsh-plugin-prisma typecheck
```

The package is normally loaded by `dsh-desktop-next`; `cordis.patch.yml` is the
bundle composition used by the Next Profile.
