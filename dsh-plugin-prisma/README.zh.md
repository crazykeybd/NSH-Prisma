# dsh-plugin-prisma

DSH Desktop Next 的 Prisma 测试工作台集成。

## 提供的能力

- 托管本机 Prisma 服务：每个 Agent 工作区使用独立的数据根、进程和端口，端口由系统分配并只监听回环地址。
- 启动时优先复用同一数据根下健康的嵌入式 Prisma（`log/dsh-port.json`），也可通过 `PRISMA_URL` 连接已运行实例；停止时只断开连接，不终止外部进程。
- 可选的远程模式：连接服务器上的 Prisma 集中式服务，可由 Host 内置 SSH 登录与端口转发（密码或私钥、主机指纹固定、断线重连），自动登录、切换到工作区对应的项目、保存会话 Cookie，并在一次 `401` 后重新登录。该模式不写本地工作区。
- `Prisma 测试` Agent 预设：通过 Prisma REST API 读取项目、输入卡、剧本、运行状态、结果和日志。
- 内置 `prisma-remote-workflow` Skill：随 Prisma 预设注册，覆盖后端确认、项目、文件、输入卡、剧本、运行和结果汇总全流程，并包含写前影响说明与并发冲突处理规则。
- 左侧栏一级入口：点击后打开 DSH 会话，并在官方右侧栏 Browser 标签中显示 Prisma。
- Prisma 内嵌模式：隐藏其自带 AI 入口，`/api/ai/*` 统一返回 `403 ai_disabled`。

## 工作区布局

Agent 工作区就是 Prisma 的项目边界。首次为某个工作区打开 Prisma 时，NSH 会在该工作区内创建：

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

- 每个工作区拥有独立的 Prisma 服务进程和端口；切换工作区不会混用输入卡、结果或运行日志。
- Prisma 页面中的“项目”固定为当前 Agent 工作区，项目选择、新建、打开和删除入口会隐藏。
- Agent 工具按当前会话的工作目录找到对应工作区，因此对话和 Prisma 页面始终操作同一份 `.prisma` 数据。
- 软件库跨工作区共用，默认位于 `<NSH 数据目录>/prisma/software-library`，例如
  `C:\Users\<用户名>\.nsh\prisma\software-library`。首次启动会从 Prisma 检出目录复制内置软件条目。

## 配置

运行时会依次解析：

1. 插件配置（`home`、`python`、`sharedRoot`、`url`、`remote`、`username`、`password`、`projectId`、`projectName`、`projects`）
2. `PRISMA_HOME`、`PRISMA_PYTHON`、`PRISMA_SHARED_ROOT`、`PRISMA_URL`；远程模式还读取 `PRISMA_REMOTE_URL`、`PRISMA_REMOTE_USERNAME`、`PRISMA_REMOTE_PASSWORD`、`PRISMA_REMOTE_PROJECT_ID`、`PRISMA_REMOTE_PROJECT_NAME`
3. 从 Host 工作目录逐级向上查找 `Prisma/prisma`，然后是 `D:\codex\Prisma\prisma`

仓库根目录的一键脚本会在未设置 `PRISMA_HOME` 时，自动探测
`..\Prisma\prisma` 或仓库内的 `Prisma\prisma`。其他目录布局请设置
`PRISMA_HOME` 指向包含 `api/server.py` 的 Prisma 检出目录。

共享软件库根默认位于 `<DSH_HOME>/prisma`（在 NSH 中即 `~/.nsh/prisma`）。如需放到其他磁盘，在
`run-nsh.cmd` 中取消下面这行的注释并改成实际路径，或启动前设置同名环境变量：

```bat
set "PRISMA_SHARED_ROOT=D:\NSHPrismaShared"
```

`PRISMA_DATA_ROOT` 仅在未提供 Agent 工作区的旧模式（例如直接启动 Host 或运行插件测试）下使用；
工作区模式始终忽略它，把数据写入 `<workspace>\.prisma`。

如果确实希望某个工作区的软件库也放进该工作区的 `.prisma`，可把 `PRISMA_SHARED_ROOT` 指向
`<workspace>\.prisma`；但这会让软件库不再跨工作区共用。

Prisma 程序目录由 `PRISMA_HOME` 指定（默认自动探测 `D:\codex\Prisma\prisma`）。
软件库路径由 `PRISMA_SHARED_ROOT` 决定；输入卡、剧本、结果等路径都相对于当前工作区的 `.prisma` 目录。

内嵌模式下，Prisma 页面里的“打开路径”会通过 NSH 的本地桥接直接调用资源管理器，
不再显示“服务器模式无法打开”的提示。该桥接只对回环地址、内嵌模式和带令牌的同源请求开放。

## 远程集中式 Prisma

DSH Desktop 留在本机，Prisma 集中式服务运行在服务器。先用 SSH 隧道把服务器的 Prisma 映射到本地回环端口：

```powershell
ssh -N -L 18080:127.0.0.1:18080 user@server
```

在 Prisma 插件行启用远程模式。密码放在环境变量里，不要写进 `cordis.patch.yml`：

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

也可以不开外部 `ssh -L`，由 Host 直接登录 SSH 并转发。`ssh` 段是服务器系统账号，
外层的 `username` / `password` 仍是 Prisma 应用账号，两者独立：

不想写 YAML 时，可以直接点左侧 `Prisma 测试` 行下方带钥匙图标的 `SSH 连接` 行打开窗口。
在窗口里填写服务器地址、SSH 账号和密码（或选择私钥），再填写 Prisma 账号；
“连接并打开”会建立隧道、登录 Prisma 并打开右侧界面。默认勾选“记住连接信息”，
连接成功后会按工作区把地址、账号、密码或私钥、Prisma 账号保存到 NSH 本机凭据库
（NSH 数据目录下 `.credentials.yaml` 的 `prisma/ssh-profiles` 记录，默认
`~/.nsh/.credentials.yaml`，仅当前系统用户可读）。
下次打开窗口会直接带出这些信息，留空密码即可沿用；重启 NSH 后点击 Prisma 行也会
用上次保存的服务器自动连接。取消勾选“记住连接信息”后连接则不再保存；断开后可在
窗口底部点“清除已保存”删除该工作区的记录。密码和私钥不会写入日志。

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

首次连接会把服务器主机指纹记录到 `<sharedRoot>/ssh-known-hosts.json`（默认
`~/.nsh/prisma/`）；之后指纹变化会拒绝连接。SSH 断线后会自动重连。设置 `ssh`
时 `url` 会被忽略，右侧栏使用同一个本地转发端口。

私钥登录可写 `privateKeyPath` 或设置 `PRISMA_SSH_PRIVATE_KEY_PATH`，口令用
`PRISMA_SSH_PASSPHRASE`；已有连接器里固定的指纹可以直接填到
`hostKeyFingerprint`。`localPort` 留空时由系统分配，多个工作区不会抢同一个端口。

插件行没有设置 `remote` 时，只要设置了 `PRISMA_REMOTE_URL` 就会启用远程模式；设置 `remote: false` 可强制回到嵌入式模式。

知道项目 ID 时优先用 `projectId`；只有名称时用 `projectName`，插件会从 `/api/projects` 解析。也可以在
`<workspace>/.prisma/remote.json` 里放非敏感映射：

```json
{ "projectId": "project-a" }
```

远程模式不会创建 `<workspace>/.prisma/`，不会启动 Python，停止时也不会终止服务器。Prisma 的“当前项目”是按用户保存的，因此每个工作区在每次工具调用前都会重新激活自己的项目，同一账号下的调用会在 Host 内串行化。需要严格隔离时，请给并发工作区使用不同的 Prisma 账号；外部浏览器用同一账号切换项目仍可能造成干扰。右侧栏的 Prisma UI 仍需要同一条 SSH 隧道（或同源反向代理）；远程模式下本地的“打开路径”桥接会禁用。不要把 DSH 或 Prisma 端口直接暴露到公网。

### 一个会话使用多个远程项目

远程集中式 Prisma 可以让同一个 Agent 会话显式选择和新建项目：

- `prisma_project_switch`：按项目 ID 或精确名称选择项目；从下一次 Prisma 工具调用起，该会话的所有读写、运行和结果查询都作用于该项目。`clear: true` 会恢复为工作区对应的默认项目。
- `prisma_project_create`：调用服务器的 `/api/projects/create` 新建项目，并立即把当前会话切换到新项目。`software_key` 必须是服务器已注册的软件，例如 `relap5`、`nusolsyslmr` 或 `locust`。
- `prisma_software`：列出服务器已注册的软件适配器，创建项目前用它确认 `software_key`。
- `prisma_files`：列出当前项目内的一个目录（默认项目根目录），用于切换或新建项目后发现 `inputs/`、`data/*.xlsx` 剧本、检查文件和结果文件的真实路径。
- `prisma_project_activate`：远程模式下等价于按 ID 调用 `prisma_project_switch`；内置/工作区模式仍只是返回当前工作区项目。

会话选择只影响发起的 Agent 调用，不改写工作区配置或 `cordis.patch.yml`，不同会话互不覆盖。服务器仍按 Prisma 账号保存“当前项目”，所以同一账号下并行会话会交替激活各自的项目；需要严格并行隔离时，给每个会话配置独立的 Prisma 账号。内置/工作区模式不支持单独创建或切换项目，项目仍由 Agent 工作区决定。

新建项目由服务器按 `software_key` 自动生成骨架：`config.yaml`、`inputs/` 下的模板输入卡、`data/test_data.xlsx` 起始剧本，以及结果、报告等目录。因此建项目后先 `prisma_files` 看根目录、再 `prisma_files` 看 `data`，就能拿到可用的剧本路径，不需要人工准备文件。

集中式 Prisma 页面仍保留自己的登录和项目选择器；Agent 使用的是工作区映射的项目，而不是页面最后一次选择的项目。

## 构建

```powershell
npx -y @yarnpkg/cli-dist@4.18.0 workspace dsh-plugin-prisma build
npx -y @yarnpkg/cli-dist@4.18.0 workspace dsh-plugin-prisma typecheck
```

该包由 `dsh-desktop-next` 加载；`cordis.patch.yml` 是 Next Profile 使用的 bundle 组合。
