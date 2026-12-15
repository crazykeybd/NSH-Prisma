import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { SkillRegistration } from '@deepseek-ai/dsh-skill'
import { PRISMA_WORKFLOW_SKILL } from '../src/tools/skill.js'
import { apply } from '../src/tools/index.js'

describe('Prisma workflow skill', () => {
  it('covers the complete remote workflow', () => {
    expect(PRISMA_WORKFLOW_SKILL.name).toBe('prisma-remote-workflow')
    expect(PRISMA_WORKFLOW_SKILL.description).toContain('远程 Prisma')
    expect(PRISMA_WORKFLOW_SKILL.content.startsWith('# 远程 Prisma 全流程')).toBe(true)
    for (const step of ['prisma_status', 'prisma_projects', 'prisma_software', 'prisma_project_create',
      'prisma_project_switch', 'prisma_files', 'prisma_input_read', 'prisma_input_write',
      'prisma_script_read', 'prisma_script_wizard', 'prisma_script_save', 'prisma_run',
      'prisma_run_status', 'prisma_logs', 'prisma_results']) {
      expect(PRISMA_WORKFLOW_SKILL.content, step).toContain(step)
    }
  })

  it('keeps the write guards and the AI-route prohibition', () => {
    expect(PRISMA_WORKFLOW_SKILL.content).toContain('expected_sha256')
    expect(PRISMA_WORKFLOW_SKILL.content).toContain('base_revision')
    expect(PRISMA_WORKFLOW_SKILL.content).toContain('写操作前必须先说明影响')
    expect(PRISMA_WORKFLOW_SKILL.content).toContain('/api/ai/*')
    expect(PRISMA_WORKFLOW_SKILL.content).not.toMatch(/^---/u)
  })

  it('registers the skill when the Prisma preset tools mount', () => {
    const skills: SkillRegistration[] = []
    const tools: string[] = []
    const ctx = {
      skills: {
        register(skill: SkillRegistration) {
          skills.push(skill)
          return () => {}
        },
      },
      effect(run: () => unknown) {
        run()
      },
      tools: {
        register(tool: { name: string }) {
          tools.push(tool.name)
        },
      },
    } as unknown as Context

    apply(ctx)

    expect(skills.map(skill => skill.name)).toEqual(['prisma-remote-workflow'])
    expect(skills[0]?.description).toBe(PRISMA_WORKFLOW_SKILL.description)
    expect(tools).toContain('prisma_status')
    expect(tools).toContain('prisma_results')
  })
})
