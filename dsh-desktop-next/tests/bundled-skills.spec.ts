import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import * as SkillFileSystem from '@deepseek-ai/dsh-skill-filesystem'
import { describe, expect, it } from 'vitest'
import { BUNDLED_SKILLS_PATH, bundledSkillDirectory } from '../src/bundled-skills.ts'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))
const skillsRoot = join(packageRoot, ...BUNDLED_SKILLS_PATH.split('/'))
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u
const STAGES = ['nuclear-dev', 'nuclear-plan', 'nuclear-requirements', 'nuclear-design',
  'nuclear-implementation', 'nuclear-test', 'nuclear-vv', 'nuclear-release',
  'nuclear-install', 'nuclear-setup'] as const

/** Parsed top-level frontmatter fields of one SKILL.md. */
function frontmatter(file: string): Map<string, string> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(readFileSync(file, 'utf8'))
  if (match === null) throw new Error(`${file} has no frontmatter`)
  const fields = new Map<string, string>()
  for (const line of match[1]!.split(/\r?\n/u)) {
    const field = /^([A-Za-z][\w-]*):\s*(.+)$/u.exec(line)
    if (field !== null) fields.set(field[1]!, field[2]!.trim())
  }
  return fields
}

/** Every SKILL.md below a directory, relative to it. */
function skillFiles(root: string): string[] {
  const found: string[] = []
  const walk = (directory: string, prefix: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      if (entry.isDirectory()) walk(join(directory, entry.name), relative)
      else if (entry.name === 'SKILL.md') found.push(relative)
    }
  }
  walk(root, '')
  return found
}

describe('bundled skills', () => {
  it('ships each nuclear-dev-kit skill as one top-level directory bundle', () => {
    const bundles = readdirSync(skillsRoot, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name)
      .sort()
    expect(bundles).toHaveLength(76)
    for (const name of STAGES) expect(bundles, name).toContain(name)
    expect(bundles).toContain('process-asset-router')
    expect(bundles).toContain('p1-software-naming-rules')
    for (const name of ['babysit', 'find-skills', 'create-skill', 'create-subagent', 'agent-generator',
      'using-superpowers', 'create-rule', 'skill-generator', 'migrate-to-skills',
      'review', 'review-code', 'review-security',
      'answer-me-with-html', 'design-taste-frontend', 'agent-browser']) {
      expect(bundles, name).toContain(name)
    }
    // Host-only Codex/Cursor bundles stay out: they reference Canvas, hooks,
    // .cursor/rules, ~/.codex, CLI status lines or editor settings.
    for (const name of ['automate', 'canvas', 'create-hook',
      'onboard', 'review-bugbot', 'statusline', 'update-cli-config', 'update-cursor-settings']) {
      expect(bundles, name).not.toContain(name)
    }
    // Anthropic's proprietary pptx terms forbid copying it into an installer.
    expect(bundles).not.toContain('pptx')
    for (const name of bundles) {
      expect(name, name).toMatch(KEBAB)
      const files = skillFiles(join(skillsRoot, name))
      expect(files, name).toEqual(['SKILL.md'])
      const fields = frontmatter(join(skillsRoot, name, 'SKILL.md'))
      expect(fields.get('name'), name).toBe(name)
      expect(fields.get('description')?.length ?? 0, name).toBeGreaterThan(0)
    }
  })

  it('keeps the relative resource paths the skills reference resolvable', () => {
    for (const path of ['nuclear-dev/scripts/nuclearctl.py', 'nuclear-dev/references/domain-index.md',
      'nuclear-install/scripts/quickinstall.py']) {
      expect(existsSync(join(skillsRoot, ...path.split('/'))), path).toBe(true)
    }
    // Stage skills resolve the optional process-asset package at ../../process-assets.
    const mapping = resolve(skillsRoot, 'nuclear-plan', '..', '..', 'process-assets', 'STAGE-MAPPING.md')
    expect(existsSync(mapping), mapping).toBe(true)
    expect(statSync(resolve(skillsRoot, 'nuclear-plan', '..', '..', 'process-assets', 'scripts', 'assetctl.py')).isFile()).toBe(true)
  })

  it('points the Host at the physical unpacked copy inside an archive', () => {
    const development = join('checkout', 'app')
    expect(bundledSkillDirectory(development)).toBe(join(development, 'assets', 'skills'))
    const archived = join('resources', 'app.asar')
    expect(bundledSkillDirectory(archived)).toBe(join('resources', 'app.asar.unpacked', 'assets', 'skills'))
  })

  it('discovers every bundle through the real local filesystem provider', async () => {
    const ctx = new Context()
    try {
      await ctx.plugin(SkillRegistry)
      await ctx.plugin(SkillFileSystem, { includeDefaultRoots: false, bundledSkillDir: skillsRoot, watch: false })
      const snapshot = await ctx.skills.snapshot()
      expect(snapshot.complete).toBe(true)
      expect(snapshot.skills).toHaveLength(76)
      expect(snapshot.skills.every(skill => skill.source === 'bundled')).toBe(true)
      for (const name of STAGES) {
        expect((await ctx.skills.get(name))?.content.trim().length ?? 0, name).toBeGreaterThan(0)
      }
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
