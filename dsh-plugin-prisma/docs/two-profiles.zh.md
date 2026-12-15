# 本地 + 远程：两套 Profile

同一个 DSH Desktop 安装里建两个 Profile，启动哪个就决定 Prisma 连本地还是连服务器。
插件本身按 Profile 读取配置，所以两套模式互不影响，也不需要在界面里手动切换。

## 0. 服务器端准备

服务器上要运行 Prisma 本体（Python 后端），不需要另装“服务器版”。DSH 插件只是调用它的 REST API。

1. 把 Prisma 目录（包含 `api/`、`run_prisma`、`data/`）复制到服务器。
2. 准备 Python 3.12，执行 `pip install -r requirements.txt`（只有 `openpyxl`、`PyYAML` 两个依赖）。
3. 启动多用户服务：

   ```powershell
   python -m api.server --host 127.0.0.1 --port 18080 --multiuser
   ```

   或直接运行 `启动Prisma多用户服务.bat`（默认监听 `0.0.0.0:18080`，需要放通防火墙）。
   走 SSH 隧道时绑定 `127.0.0.1` 即可，不必对公网暴露。
4. 首次启动会在日志里打印一次管理员初始密码，账号库路径也会一并打印。
5. 测试用例、项目目录和求解器同样要放在服务器上；Prisma 自身只装了两个 Python 包，求解器依赖需要单独安装。

## 1. 准备隧道（只给远程 Profile 用）

```powershell
ssh -N -L 18080:127.0.0.1:18080 user@server
```

隧道保持运行，再启动 DSH Desktop。远程 Prisma 服务应监听服务器回环地址的 `18080`。

## 2. 建两个 Profile

打开 `设置 → Desktop settings → Profiles & data`，新建两个 Profile，例如 `local` 和 `remote`。
每个 Profile 对应目录 `~/.nsh/profiles/<名称>/`，其中 `cordis.patch.yml` 是该 Profile 的配置层。

## 3. 本地 Profile 的 `cordis.patch.yml`

```yaml
- id: prisma
  name: dsh-plugin-prisma
  config:
    remote: false
```

显式写 `remote: false`，即使系统环境里存在 `PRISMA_REMOTE_URL`，这个 Profile 也只会启动托管的本机 Prisma，
数据写入各工作区的 `.prisma` 目录。

## 4. 远程 Profile 的 `cordis.patch.yml`

```yaml
- id: prisma
  name: dsh-plugin-prisma
  config:
    remote: true
    url: http://127.0.0.1:18080
    username: dsh-agent
    projects:
      'D:\work\cases-a':
        name: 项目A
      'D:\work\cases-b':
        id: project-b
```

工作区到服务器项目的解析顺序：

1. `projects` 里的绝对路径或工作区目录名
2. `<workspace>/.prisma/remote.json` 中的 `projectId` / `projectName`
3. 配置里的 `projectId` / `projectName`
4. 环境变量 `PRISMA_REMOTE_PROJECT_ID` / `PRISMA_REMOTE_PROJECT_NAME`

都没有命中时保持服务器上当前的活动项目。远程模式不会创建 `<workspace>/.prisma` 数据，也不需要本机 Prisma 程序。

## 5. 密码放环境变量

不要把密码写进 `cordis.patch.yml`。启动 DSH Desktop 前设置：

```powershell
$env:PRISMA_REMOTE_PASSWORD = '你的密码'
```

也可用 `PRISMA_REMOTE_URL`、`PRISMA_REMOTE_USERNAME` 提供连接信息；Profile 里的显式配置优先。

## 6. 注意事项

- 集中式 Prisma 的“活动项目”按用户记录，不是按会话。多个远程工作区同时使用时，请给每个工作区分配独立账号，
  否则右侧 Prisma 页面会跟着最后一次切换走。
- 右侧栏的 Prisma 页面是直接打开远程地址的浏览器会话，第一次需要在该页面里登录一次；它与 Agent 工具使用的
  会话令牌相互独立。
- 切换 Profile 会重启 Host，两个 Profile 不要同时指向同一个本地数据根。

## 7. CentOS 7.9 后端离线包

仓库外已生成后端离线包 `D:\codex\Prisma\dist\Prisma-Backend-Linux-x64-0.1.1-offline.tar.gz`，
自带 Python 3.8.18、`openpyxl` 和 `PyYAML`，服务器不需要联网安装依赖。

```bash
sudo tar -xzf Prisma-Backend-Linux-x64-0.1.1-offline.tar.gz -C /opt
cd /opt/Prisma-Backend-Linux-x64-0.1.1-offline
sudo ./install-backend-loopback.sh --port 18080
```

没有 root / sudo 权限时改用普通用户安装器，全部文件落在 `$HOME/prisma-backend`：

```bash
tar -xzf Prisma-Backend-Linux-x64-0.1.1-offline.tar.gz -C "$HOME"
cd "$HOME/Prisma-Backend-Linux-x64-0.1.1-offline"
./install-backend-user.sh --port 18080
```

管理命令是 `~/prisma-backend/bin/prisma-start|stop|status|restart|logs`。退出登录后若进程被回收，
加 `--crontab` 重装，或请管理员执行 `loginctl enable-linger <用户名>`。

安装后服务只监听 `127.0.0.1:18080`，用 SSH 隧道访问：

```powershell
ssh -N -L 18080:127.0.0.1:18080 root@server
```

也可以把隧道交给 DSH：远程 Profile 不写 `url`，改为 `ssh` 段，Host 会自己登录并转发，
断开后自动重连：

```yaml
- id: prisma
  name: dsh-plugin-prisma
  config:
    remote: true
    ssh:
      host: 192.168.10.20
      port: 22
      username: root
      remotePort: 18080
    username: dsh-agent
```

SSH 密码放在 `$env:PRISMA_SSH_PASSWORD`，默认端口由系统分配；首次连接的主机指纹
记录在 `~/.nsh/prisma/ssh-known-hosts.json`。

也可以不写这段 YAML：点左侧 `Prisma 测试` 行下方带钥匙图标的 `SSH 连接` 行打开窗口，
填写服务器地址、SSH 账号、SSH 密码或私钥，以及 Prisma 账号和项目后点
“连接并打开”。该方式与上面的 `ssh` 配置效果相同，但密码/私钥只保留在当前
Host 进程内，重启 NSH 后需要重新输入。

初始管理员密码在 `/etc/prisma/prisma.env`；项目、求解器结果和账号库都在 `/var/lib/prisma`。
包内同时提供官方 `install-multiuser-centos7.sh`（内置 HTTPS，默认 18443），
但自签名证书会被 Node 拒绝，DSH 远程 Profile 应使用上面的回环 HTTP 方式。
