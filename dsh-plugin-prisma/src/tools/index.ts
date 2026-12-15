/**
 * Prisma tools for the `prisma` Agent preset.
 *
 * Every tool goes through the runtime, so it starts a local Prisma on first use
 * or attaches to the configured remote server, then speaks the same REST API the
 * Web UI uses. Failures return a structured `{ ok: false }` value instead of
 * throwing a bare error, keeping the model able to recover and explain what
 * happened.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-working-directory'
import type { SkillRegistration, SkillRegistry } from '@deepseek-ai/dsh-skill'
import {
  PrismaRuntimeError,
  prismaRuntime,
  stopAllPrismaRuntimes,
  withPrismaProject,
  type PrismaRemoteProject,
  type PrismaRuntime,
} from '../runtime.js'
import { PRISMA_WORKFLOW_SKILL } from './skill.js'

export const name = 'prisma-tools'
export const inject = ['tools', 'workingDirectory', 'skills']

const outputSchema = { type: 'json' } as const

/** Remote project selected explicitly inside one Agent Session. */
const sessionProjects = new WeakMap<object, PrismaRemoteProject>()

function sessionProject(exec: ToolRunContext): PrismaRemoteProject | undefined {
  return exec.agent === undefined ? undefined : sessionProjects.get(exec.agent)
}

function setSessionProject(exec: ToolRunContext, project: PrismaRemoteProject | undefined): void {
  if (exec.agent === undefined) return
  if (project === undefined) sessionProjects.delete(exec.agent)
  else sessionProjects.set(exec.agent, project)
}

function render(value: JsonValue): { type: 'text'; text: string }[] {
  return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }]
}

function failed(cause: unknown, runtime: PrismaRuntime | undefined): JsonValue {
  const code = cause instanceof PrismaRuntimeError ? cause.code : 'prisma-tool-failed'
  const message = cause instanceof Error ? cause.message : String(cause)
  const tail = runtime?.snapshot().logTail.slice(-12) ?? []
  return { ok: false, code, message, logTail: tail }
}

async function run(
  ctx: Context,
  exec: ToolRunContext,
  operation: (runtime: PrismaRuntime, project: PrismaRemoteProject | undefined) => Promise<JsonValue>,
): Promise<JsonValue> {
  let runtime: PrismaRuntime | undefined
  try {
    if (exec.agent === undefined) {
      throw new PrismaRuntimeError(
        'prisma-workspace-required',
        'Prisma 工具必须在 Agent 会话中运行，以便定位当前工作区。',
      )
    }
    const workspace = await ctx.workingDirectory.ensure(exec.agent, exec.signal)
    const active = prismaRuntime({ workspace })
    runtime = active
    const project = sessionProject(exec)
    return await withPrismaProject(project, () => operation(active, project))
  } catch (cause) {
    return failed(cause, runtime)
  }
}

function ok(value: Record<string, JsonValue>): JsonValue {
  return { ok: true, ...value }
}

function optional(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed === undefined || trimmed === '' ? undefined : trimmed
}

interface ProjectRecord {
  readonly id?: string
  readonly name?: string
}

interface ProjectListing {
  readonly current?: ProjectRecord
  readonly projects?: readonly ProjectRecord[]
}

interface ProjectSelection {
  readonly id?: string
  readonly name?: string
}

function projectRecord(value: ProjectRecord | undefined): PrismaRemoteProject | undefined {
  const id = optional(value?.id)
  const name = optional(value?.name)
  return id === undefined && name === undefined
    ? undefined
    : { ...(id === undefined ? {} : { id }), ...(name === undefined ? {} : { name }) }
}

function projectJson(project: PrismaRemoteProject | undefined): JsonValue {
  return project === undefined
    ? null
    : { ...(project.id === undefined ? {} : { id: project.id }), ...(project.name === undefined ? {} : { name: project.name }) }
}

async function remoteProjects(runtime: PrismaRuntime): Promise<ProjectListing> {
  return await runtime.api<ProjectListing>('/api/projects', { skipProjectActivation: true })
}

async function switchRemoteProject(
  runtime: PrismaRuntime,
  exec: ToolRunContext,
  selection: ProjectSelection,
): Promise<JsonValue> {
  if (!runtime.isRemote()) {
    return {
      ok: false,
      code: 'prisma-project-remote-only',
      message: '内置/工作区模式下 Prisma 项目就是当前 Agent 工作区，不能单独切换项目。',
    }
  }
  const listing = await remoteProjects(runtime)
  const projects = listing.projects ?? []
  const byId = selection.id === undefined
    ? undefined
    : projects.find(project => project.id === selection.id)
  const byName = selection.name === undefined
    ? undefined
    : projects.filter(project => project.name === selection.name)
  if (selection.id !== undefined && byId === undefined) {
    return {
      ok: false,
      code: 'prisma-project-not-found',
      message: `Project id not found: ${selection.id}`,
      projects: projects as unknown as JsonValue,
    }
  }
  if (selection.id === undefined && byName !== undefined && byName.length === 0) {
    return {
      ok: false,
      code: 'prisma-project-not-found',
      message: `Project name not found: ${selection.name ?? '(empty)'}`,
      projects: projects as unknown as JsonValue,
    }
  }
  if (selection.id === undefined && (byName?.length ?? 0) > 1) {
    return {
      ok: false,
      code: 'prisma-project-ambiguous',
      message: `Project name matches more than one project: ${selection.name ?? '(empty)'}`,
      projects: byName as unknown as JsonValue,
    }
  }
  const target = projectRecord(byId ?? byName?.[0])
  if (target?.id === undefined) {
    return {
      ok: false,
      code: 'prisma-project-required',
      message: 'Provide project_id or project_name from prisma_projects.',
      projects: projects as unknown as JsonValue,
    }
  }
  const activated = await runtime.api<{ current?: ProjectRecord }>('/api/projects/activate', {
    method: 'POST',
    body: { project_id: target.id },
    skipProjectActivation: true,
  })
  const current = projectRecord(activated.current) ?? target
  setSessionProject(exec, current)
  return ok({
    project: (activated.current ?? projectJson(current)) as JsonValue,
    sessionProject: projectJson(current),
  })
}

async function createRemoteProject(
  runtime: PrismaRuntime,
  exec: ToolRunContext,
  input: { name: string; software_key: string; description?: string | undefined },
): Promise<JsonValue> {
  if (!runtime.isRemote()) {
    return {
      ok: false,
      code: 'prisma-project-remote-only',
      message: '内置/工作区模式下 Prisma 项目由 Agent 工作区决定，不能单独创建项目。',
    }
  }
  const created = await runtime.api<{ current?: ProjectRecord; project?: ProjectRecord }>('/api/projects/create', {
    method: 'POST',
    body: {
      name: input.name,
      software_key: input.software_key,
      description: input.description ?? '',
    },
    skipProjectActivation: true,
  })
  const current = projectRecord(created.current ?? created.project)
  if (current === undefined) {
    throw new PrismaRuntimeError('prisma-project-create-failed', 'Prisma created no usable project record.')
  }
  setSessionProject(exec, current)
  return ok({
    project: (created.current ?? created.project ?? projectJson(current)) as JsonValue,
    sessionProject: projectJson(current),
  })
}

/**
 * Register the Prisma tool set in the calling scope.
 * @param ctx - Agent/preset context carrying `ctx.tools`.
 */
export function apply(ctx: Context): void {
  const workflowSkill: SkillRegistration = {
    name: PRISMA_WORKFLOW_SKILL.name,
    description: PRISMA_WORKFLOW_SKILL.description,
    content: PRISMA_WORKFLOW_SKILL.content,
    source: 'bundled',
  }
  const skills = (ctx as Context & { skills: SkillRegistry }).skills
  ctx.effect(() => skills.register(workflowSkill), 'prisma: workflow skill')

  ctx.effect(() => () => {
    void stopAllPrismaRuntimes()
  }, 'prisma: workspace runtimes')

  ctx.tools.register(defineTool({
    name: 'prisma_status',
    host: 'independent',
    description: 'Start (if needed) and report the managed or remote Prisma server, the active project and the current run state.',
    parameters: {},
    output: { schema: outputSchema, render: (_args, value) => render(value) },
    execute: (_args, exec) => run(ctx, exec, async (runtime, project) => {
      await runtime.ensureStarted()
      const prisma = await runtime.api<JsonValue>('/api/status')
      return ok({
        runtime: runtime.snapshot() as unknown as JsonValue,
        prisma,
        sessionProject: projectJson(project),
      })
    }),
  }))

  ctx.tools.register(defineTool({
    name: 'prisma_projects',
    host: 'independent',
    description: 'List Prisma projects, the server-active project and the project selected for this Agent Session.',
    parameters: {},
    output: { schema: outputSchema, render: (_args, value) => render(value) },
    execute: (_args, exec) => run(ctx, exec, async (runtime, project) => {
      const projects = await remoteProjects(runtime)
      return ok({ projects: projects as unknown as JsonValue, sessionProject: projectJson(project) })
    }),
  }))

  ctx.tools.register(defineTool({
    name: 'prisma_software',
    host: 'independent',
    description: 'List software adapters registered on the Prisma server. Use a key such as relap5, nusolsyslmr or locust with prisma_project_create.',
    parameters: {},
    output: { schema: outputSchema, render: (_args, value) => render(value) },
    execute: (_args, exec) => run(ctx, exec, async runtime =>
      ok({ software: await runtime.api<JsonValue>('/api/software', { skipProjectActivation: true }) })),
  }))

  ctx.tools.register(defineTool({
    name: 'prisma_files',
    host: 'independent',
    description: 'List one directory inside the active project, defaulting to its root. Use it after switching or creating a project to discover input decks, data/*.xlsx scripts, check files and results instead of guessing paths.',
    parameters: {
      path: { type: 'string', description: 'Project-relative directory; omit for the project root.' },
    },
    output: { schema: outputSchema, render: (_args, value) => render(value) },
    execute: (args, exec) => run(ctx, exec, async runtime => {
      const path = optional(args.path) ?? '.'
      const listing = await runtime.api<{ error?: string } & Record<string, JsonValue>>(
        `/api/files?path=${encodeURIComponent(path)}`,
      )
      if (typeof listing.error === 'string' && listing.error !== '') {
        return { ok: false, code: 'prisma-files-failed', message: listing.error }
      }
      return ok({ listing })
    }),
  }))

  ctx.tools.register(defineTool({
    name: 'prisma_project_create',
    host: 'independent',
    description: 'Create a project on a remote multiuser Prisma server and select it for this Agent Session. Workspace/embedded mode still binds the project to the Agent workspace.',
    parameters: {
      name: { type: 'string', required: true, description: 'Project display name.' },
      software_key: { type: 'string', required: true, description: 'Software adapter key, for example relap5, nusolsyslmr or locust.' },
      description: { type: 'string', description: 'Optional project description.' },
    },
    output: { schema: outputSchema, render: (_args, value) => render(value) },
    execute: (args, exec) => run(ctx, exec, async runtime =>
      await createRemoteProject(runtime, exec, {
        name: args.name,
        software_key: args.software_key,
        ...(optional(args.description) === undefined ? {} : { description: optional(args.description) }),
      })),
  }))

  ctx.tools.register(defineTool({
    name: 'prisma_project_switch',
    host: 'independent',
    description: 'Select an existing remote Prisma project for this Agent Session. Every later Prisma tool call in this Session activates that project. Use clear=true to return to the workspace-bound project.',
    parameters: {
      project_id: { type: 'string', description: 'Project id from prisma_projects.' },
      project_name: { type: 'string', description: 'Exact project display name from prisma_projects.' },
      clear: { type: 'boolean', description: 'Clear the Session selection and fall back to the workspace-bound project.' },
    },
    output: { schema: outputSchema, render: (_args, value) => render(value) },
    execute: (args, exec) => run(ctx, exec, async runtime => {
      if (args.clear === true) {
        setSessionProject(exec, undefined)
        return ok({ sessionProject: null, note: '已清除会话选择；下一次 Prisma 调用按当前 Agent 工作区的默认项目解析。' })
      }
      const id = optional(args.project_id)
      const name = optional(args.project_name)
      if (id === undefined && name === undefined) {
        return {
          ok: false,
          code: 'prisma-project-required',
          message: 'Provide project_id, project_name, or clear=true.',
        }
      }
      return await switchRemoteProject(runtime, exec, {
        ...(id === undefined ? {} : { id }),
        ...(name === undefined ? {} : { name }),
      })
    }),
  }))

  ctx.tools.register(defineTool({
    name: 'prisma_project_activate',
    host: 'independent',
    description: 'Select an existing remote Prisma project for this Agent Session by id (alias of prisma_project_switch). Workspace/embedded mode returns the current workspace project.',
    parameters: {
      project_id: { type: 'string', required: true, description: 'Project id from prisma_projects.' },
    },
    output: { schema: outputSchema, render: (_args, value) => render(value) },
    execute: (args, exec) => run(ctx, exec, async runtime => {
      if (runtime.isRemote()) {
        return await switchRemoteProject(runtime, exec, { id: args.project_id })
      }
      const projects = await runtime.api<{ current?: JsonValue }>('/api/projects')
      return ok({
        project: projects.current ?? null,
        note: '内置/工作区模式下 Prisma 项目由当前 Agent 工作区决定，activate 不改变项目。',
      })
    }),
  }))

  ctx.tools.register(defineTool({
    name: 'prisma_input_read',
    host: 'independent',
    description: 'Read one input deck inside the active project. Returns path, text, encoding, newline, size and sha256; pass that sha256 to prisma_input_write.',
    parameters: {
      path: { type: 'string', required: true, description: 'Project-relative path under inputs/.' },
    },
    output: { schema: outputSchema, render: (_args, value) => render(value) },
    execute: (args, exec) => run(ctx, exec, async runtime => ok({
      file: await runtime.api<JsonValue>(`/api/input/file?path=${encodeURIComponent(args.path)}`),
    })),
  }))

  ctx.tools.register(defineTool({
    name: 'prisma_input_write',
    host: 'independent',
    description: 'Atomically write one input deck. `expected_sha256` must be the sha256 most recently read; a stale value returns input_conflict instead of overwriting.',
    parameters: {
      path: { type: 'string', required: true, description: 'Project-relative path under inputs/.' },
      text: { type: 'string', required: true, description: 'Complete new file content (max 8 MB).' },
      expected_sha256: { type: 'string', required: true, description: 'sha256 returned by prisma_input_read.' },
      encoding: { type: 'string', description: 'Encoding returned by prisma_input_read: utf-8, utf-8-sig or gb18030.' },
      newline: { type: 'string', description: 'Newline returned by prisma_input_read: LF or CRLF.' },
    },
    output: { schema: outputSchema, render: (_args, value) => render(value) },
    execute: (args, exec) => run(ctx, exec, async runtime => ok({
      file: await runtime.api<JsonValue>('/api/input/file', {
        method: 'POST',
        body: {
          path: args.path,
          text: args.text,
          expectedSha256: args.expected_sha256,
          ...(optional(args.encoding) === undefined ? {} : { encoding: args.encoding }),
          ...(args.newline === undefined || args.newline === '' ? {} : { newline: args.newline }),
        },
      }),
    })),
  }))

  ctx.tools.register(defineTool({
    name: 'prisma_script_read',
    host: 'independent',
    description: 'Read the active project test script (an .xlsx case list) as cases plus the project revision.',
    parameters: {
      path: { type: 'string', required: true, description: 'Project-relative script path, for example data/test_data.xlsx.' },
    },
    output: { schema: outputSchema, render: (_args, value) => render(value) },
    execute: (args, exec) => run(ctx, exec, async runtime => ok({
      script: await runtime.api<JsonValue>(`/api/script?path=${encodeURIComponent(args.path)}`),
    })),
  }))

  ctx.tools.register(defineTool({
    name: 'prisma_script_save',
    host: 'independent',
    description: 'Replace a test script case list. `base_revision` must be the current project revision (from prisma_script_read or a previous save); a stale revision is rejected.',
    parameters: {
      path: { type: 'string', required: true, description: 'Project-relative script path.' },
      cases: { type: 'array', required: true, description: 'Complete case list to save.' },
      base_revision: { type: 'integer', required: true, description: 'Project revision the edit is based on.' },
    },
    output: { schema: outputSchema, render: (_args, value) => render(value) },
    execute: (args, exec) => run(ctx, exec, async runtime => ok({
      script: await runtime.api<JsonValue>('/api/script/save', {
        method: 'POST',
        body: { path: args.path, cases: args.cases, base_revision: args.base_revision },
      }),
    })),
  }))

  ctx.tools.register(defineTool({
    name: 'prisma_script_wizard',
    host: 'independent',
    description: 'Preview script cases the Prisma wizard would build from a spec, without writing a file. Omit `spec` to read the wizard defaults.',
    parameters: {
      spec: { type: 'json', description: 'Wizard specification object.' },
    },
    output: { schema: outputSchema, render: (_args, value) => render(value) },
    execute: (args, exec) => run(ctx, exec, async runtime => {
      if (args.spec === undefined) {
        return ok({ defaults: await runtime.api<JsonValue>('/api/script/wizard') })
      }
      return ok({
        preview: await runtime.api<JsonValue>('/api/script/wizard/preview', {
          method: 'POST',
          body: { spec: args.spec },
        }),
      })
    }),
  }))

  ctx.tools.register(defineTool({
    name: 'prisma_run',
    host: 'independent',
    description: 'Start a Prisma test run for the active project. Returns immediately; poll prisma_run_status and prisma_logs for progress.',
    parameters: {
      script: { type: 'string', description: 'Project-relative script path; omit for the configured default.' },
      check: { type: 'string', description: 'Project-relative check (comparison) file path.' },
      exe: { type: 'string', description: 'Executable path or library alias; omit for the configured default.' },
      mode: { type: 'string', description: 'Run mode understood by Prisma (for example parallel).' },
      workers: { type: 'integer', description: 'Worker count.' },
    },
    output: { schema: outputSchema, render: (_args, value) => render(value) },
    execute: (args, exec) => run(ctx, exec, async runtime => ok({
      run: await runtime.api<JsonValue>('/api/run', {
        method: 'POST',
        body: {
          ...(optional(args.script) === undefined ? {} : { script: args.script }),
          ...(optional(args.check) === undefined ? {} : { check: args.check }),
          ...(optional(args.exe) === undefined ? {} : { exe: args.exe }),
          ...(optional(args.mode) === undefined ? {} : { mode: args.mode }),
          ...(args.workers === undefined ? {} : { workers: args.workers }),
        },
      }),
    })),
  }))

  ctx.tools.register(defineTool({
    name: 'prisma_run_status',
    host: 'independent',
    description: 'Read the active project run state, progress and counters.',
    parameters: {},
    output: { schema: outputSchema, render: (_args, value) => render(value) },
    execute: (_args, exec) => run(ctx, exec, async runtime =>
      ok({ status: await runtime.api<JsonValue>('/api/status') })),
  }))

  ctx.tools.register(defineTool({
    name: 'prisma_stop',
    host: 'independent',
    description: 'Ask Prisma to stop the running test run. The managed server itself keeps running.',
    parameters: {},
    output: { schema: outputSchema, render: (_args, value) => render(value) },
    execute: (_args, exec) => run(ctx, exec, async runtime =>
      ok({ stop: await runtime.api<JsonValue>('/api/stop', { method: 'POST', body: {} }) })),
  }))

  ctx.tools.register(defineTool({
    name: 'prisma_results',
    host: 'independent',
    description: 'Read comparison results for the active project, optionally filtered by a script case order.',
    parameters: {
      path: { type: 'string', description: 'Project-relative result file; omit for the configured default.' },
      script: { type: 'string', description: 'Project-relative script path used to filter and order rows.' },
    },
    output: { schema: outputSchema, render: (_args, value) => render(value) },
    execute: (args, exec) => run(ctx, exec, async runtime => {
      const search = new URLSearchParams()
      const path = optional(args.path)
      const script = optional(args.script)
      if (path !== undefined) search.set('path', path)
      if (script !== undefined) search.set('script', script)
      const suffix = search.size === 0 ? '' : `?${search.toString()}`
      return ok({ results: await runtime.api<JsonValue>(`/api/results${suffix}`) })
    }),
  }))

  ctx.tools.register(defineTool({
    name: 'prisma_logs',
    host: 'independent',
    description: 'Read new Prisma run log lines after a sequence number. Use the returned last seq for the next call.',
    parameters: {
      after: { type: 'integer', description: 'Return lines with seq greater than this; defaults to 0.' },
    },
    output: { schema: outputSchema, render: (_args, value) => render(value) },
    execute: (args, exec) => run(ctx, exec, async runtime => {
      const after = args.after ?? 0
      const payload = await runtime.api<{ lines?: { seq?: number }[] }>(`/api/logs?after=${String(after)}`)
      const lines = payload.lines ?? []
      const last = lines.length === 0 ? after : Math.max(...lines.map(line => line.seq ?? 0))
      return ok({ lines: lines as unknown as JsonValue, lastSeq: last })
    }),
  }))
}
