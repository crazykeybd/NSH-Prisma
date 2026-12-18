# Upstream sync c7eafb468c

检测时间 / Detected at: `2026-12-18T05:15:03.274Z`

## 检测到的更新 / Detected updates

| 上游 / Upstream | 通道 / Channel | 当前 / Current | 最新 / Latest | 对比 / Compare |
| --- | --- | --- | --- | --- |
| deepseek-harness | `next` | `dsh-v0.3.0-rc.2` (`3c8592f5417a`) | [`dsh-v0.3.0-rc.4`](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.4) (`22a53e17f6b4`) | [compare](https://github.com/deepseek-ai/deepseek-harness/compare/3c8592f5417a5cb74e52832ac656260f3a3b58ee...22a53e17f6b4c38096bfa655da76c46f2f9887b3) |
| dsh-desktop | `next` | `v2.0.28-next` (source `5089e9c5da0d`) | [`v2.0.29-next`](https://github.com/anywhere-labs/dsh-desktop/releases/tag/v2.0.29-next) (`919309613d36`, head `04190576b6c9`) | [compare](https://github.com/anywhere-labs/dsh-desktop/compare/5089e9c5da0d4a01834f79e603e37b5fd614d0f3...04190576b6c9d8a769088c170cbbfc201a400cba) |

- **DeepSeek Harness 0.3.0-rc.4**
  - `dsh-v0.3.0-rc.2` (`3c8592f5417a5cb74e52832ac656260f3a3b58ee`) → `dsh-v0.3.0-rc.4` (`22a53e17f6b4c38096bfa655da76c46f2f9887b3`)
  - [Release notes](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.4) · [Compare changes](https://github.com/deepseek-ai/deepseek-harness/compare/3c8592f5417a5cb74e52832ac656260f3a3b58ee...22a53e17f6b4c38096bfa655da76c46f2f9887b3)
- **DSH Desktop v2.0.29-next @ 04190576b6c9**
  - `v2.0.28-next` (`91fd0deefd54b0357eccf346bdc5269d41c6962d`) → `v2.0.29-next` (`919309613d3675cd828cf46baadc2b6df9430bee`)
  - 当前导入源码 / Imported source: `5089e9c5da0d4a01834f79e603e37b5fd614d0f3`
  - 上游 `master` HEAD: [`04190576b6c9d8a769088c170cbbfc201a400cba`](https://github.com/anywhere-labs/dsh-desktop/commit/04190576b6c9d8a769088c170cbbfc201a400cba)
  - [Release notes](https://github.com/anywhere-labs/dsh-desktop/releases/tag/v2.0.29-next) · [Compare changes](https://github.com/anywhere-labs/dsh-desktop/compare/5089e9c5da0d4a01834f79e603e37b5fd614d0f3...04190576b6c9d8a769088c170cbbfc201a400cba)

## 同步清单 / Sync checklist

- [ ] 按 `AGENTS.md` 完成实际同步；仅包含本证据文件的草稿 PR 尚未完成上游同步。
- [ ] DeepSeek Harness：更新 `deepseek-harness/` 子模块、`upstream.json` 的 `channels.next`、`vendor/dsh-runtime/`、版本化兼容补丁、工作区依赖和 `yarn.lock`；同步 `dsh-desktop-next/upstream-reference.json` 中受影响的引用文件与摘要。
- [ ] DSH Desktop：先移植到 `dsh-plugin-desktop-beta/`，再同步到 `dsh-desktop-next/`，保留 NSH 功能、Prisma 集成、品牌和声明的 variant 差异，不得覆盖 NSH 定制。同步后更新 `upstream.json` 的 `dshDesktop.channels.next` 基线（`release`、`releaseCommit`、`sourceCommit`；仅上游提交前进时也要更新 `sourceCommit`）。
- [ ] 在同步记录中写明采用的变更、未采用的上游变更及原因。
- [ ] 运行实际执行过的验证（至少包含 `corepack yarn check:desktop-variants`、`corepack yarn typecheck` 以及受影响包的检查）。

## 同步记录 / Sync record

- 采用的变更 / Adopted changes:
- 未采用的上游变更及原因 / Intentionally not adopted:
- 验证 / Verification:
