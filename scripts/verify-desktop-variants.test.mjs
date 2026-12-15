import assert from 'node:assert/strict'
import test from 'node:test'
import { keepNextOnlyPackage, toBetaContent } from './verify-desktop-variants.mjs'

test('removes Next-only source regions from the Beta mirror', () => {
  const source = [
    'const before = 1',
    '// next-only:start',
    'const capability = 2',
    '// next-only:end',
    'const after = 3',
    '',
  ].join('\n')
  assert.equal(toBetaContent('src/example.ts', source), 'const before = 1\nconst after = 3\n')
})

test('removes Next-only package facets from the Beta manifest', () => {
  const source = `${JSON.stringify({
    name: 'fixture',
    version: '0.0.0',
    scripts: { build: 'yarn workspace dsh-plugin-prisma build && tsc' },
    dependencies: { alpha: '1.0.0', 'dsh-plugin-prisma': '0.1.0' },
    dsh: { optionalBundles: ['alpha', 'dsh-plugin-prisma'] },
  }, null, 2)}\n`
  const beta = JSON.parse(toBetaContent('package.json', source))
  assert.deepEqual(beta.dependencies, { alpha: '1.0.0' })
  assert.deepEqual(beta.dsh.optionalBundles, ['alpha'])
  assert.equal(beta.scripts.build, 'tsc')
})

test('keeps Next capability facets when syncing a manifest from Beta', () => {
  const beta = `${JSON.stringify({
    name: 'fixture',
    version: '0.0.0',
    scripts: { build: 'tsc' },
    dependencies: { alpha: '1.0.0' },
    dsh: { optionalBundles: ['alpha'] },
  }, null, 2)}\n`
  const next = `${JSON.stringify({
    name: 'fixture',
    version: '0.0.0',
    scripts: { build: 'yarn workspace dsh-plugin-prisma build && tsc' },
    dependencies: { alpha: '1.0.0', 'dsh-plugin-prisma': '0.1.0' },
    dsh: { optionalBundles: ['alpha', 'dsh-plugin-prisma'] },
  }, null, 2)}\n`
  const synced = JSON.parse(keepNextOnlyPackage(beta, next))
  assert.deepEqual(synced.dependencies, { alpha: '1.0.0', 'dsh-plugin-prisma': '0.1.0' })
  assert.deepEqual(synced.dsh.optionalBundles, ['alpha', 'dsh-plugin-prisma'])
  assert.equal(synced.scripts.build, 'yarn workspace dsh-plugin-prisma build && tsc')
})
