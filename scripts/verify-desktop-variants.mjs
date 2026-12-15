import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(import.meta.dirname, '..')
const nextRoot = join(root, 'dsh-desktop-next')
const betaRoot = join(root, 'dsh-plugin-desktop-beta')

const SYNCED_FILES = [
  'package.json',
  'cordis.patch.yml',
  'host.cordis.patch.yml',
  'tsconfig.json',
  'tsconfig.packaging.json',
  'tsdown.config.ts',
  'vite.client.config.ts',
  'vite.native-ui.config.ts',
  'vitest.config.ts',
]

const SYNCED_DIRECTORIES = [
  'assets',
  'scripts',
  'src',
  'tests',
]

const OBSOLETE_BETA_FILES = [
  'components.json',
  'tsconfig.client.json',
  'tsconfig.native-ui.json',
  'tsconfig.tests.client.json',
  'tsconfig.tests.json',
]

// Beta and Next may follow different upstream releases (the beta and next channels in
// upstream.json). While they do, each keeps its own upstream-family dependency pins in
// package.json, and the official packages it offers among `dsh.optionalBundles` there;
// the API differences live only in these files.
const UPSTREAM_FAMILY_FILES = [
  'src/upstream-family.ts',
  'src/upstream-family-labels.ts',
  'src/upstream-family-preload.ts',
  'src/client/upstream-family.ts',
  'scripts/upstream-family.ts',
  'tests/upstream-family.ts',
]

// Modules, scripts and specs that only a variant whose release offers their upstream APIs carries. While the
// releases differ, a file below these directories may exist in one variant only; the other variant's
// upstream-family files export what its shared code imports in their place.
const UPSTREAM_FAMILY_DIRECTORIES = [
  'src/upstream-family/',
  'scripts/upstream-family/',
  'tests/upstream-family/',
]

function isUpstreamFamilyModule(relativePath) {
  return UPSTREAM_FAMILY_DIRECTORIES.some(directory => relativePath.startsWith(directory))
}

function isUpstreamFamily(relativePath) {
  return UPSTREAM_FAMILY_FILES.includes(relativePath) || isUpstreamFamilyModule(relativePath)
}

const UPSTREAM_FAMILY_DEPENDENCY = /^@deepseek-ai\/(?:dsh|dsh-.+|cordis|cordis-plugin-.+|schemastery|cosmokit)$/u
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']

/**
 * Capabilities that ship only in the Next product. Their manifest facets are removed
 * from the Beta mirror instead of being copied into it, while every other shared field
 * still mirrors exactly. A Next-only source region uses `// next-only:start` and
 * `// next-only:end`; those lines remain when both variants follow the same runtime.
 */
const NEXT_ONLY_PACKAGE = {
  dependencies: new Set(['dsh-plugin-prisma']),
  optionalBundles: new Set(['dsh-plugin-prisma']),
  scriptPrefixes: new Map([
    ['build', 'yarn workspace dsh-plugin-prisma build && '],
    ['build:dev', 'yarn workspace dsh-plugin-prisma build && '],
  ]),
}

/** Next-only specs for product behaviors that the Beta variant does not carry. */
const NEXT_ONLY_FILES = new Set([
  'tests/browser-guests.spec.ts',
])

function withoutUpstreamFamily(manifest) {
  const copy = { ...manifest }
  for (const field of DEPENDENCY_FIELDS) {
    if (copy[field] === undefined) continue
    const rest = Object.entries(copy[field]).filter(([name]) => !UPSTREAM_FAMILY_DEPENDENCY.test(name))
    if (rest.length > 0) copy[field] = Object.fromEntries(rest)
    else delete copy[field]
  }
  if (Array.isArray(copy.dsh?.optionalBundles)) {
    copy.dsh = { ...copy.dsh, optionalBundles: copy.dsh.optionalBundles.filter(name => !UPSTREAM_FAMILY_DEPENDENCY.test(name)) }
  }
  return copy
}

function withoutNextOnlyPackage(manifest) {
  const copy = { ...manifest }
  for (const field of DEPENDENCY_FIELDS) {
    if (copy[field] === undefined) continue
    const rest = Object.entries(copy[field]).filter(([name]) => !NEXT_ONLY_PACKAGE.dependencies.has(name))
    if (rest.length > 0) copy[field] = Object.fromEntries(rest)
    else delete copy[field]
  }
  if (Array.isArray(copy.dsh?.optionalBundles)) {
    copy.dsh = {
      ...copy.dsh,
      optionalBundles: copy.dsh.optionalBundles.filter(name => !NEXT_ONLY_PACKAGE.optionalBundles.has(name)),
    }
  }
  if (copy.scripts !== undefined) {
    copy.scripts = { ...copy.scripts }
    for (const [name, prefix] of NEXT_ONLY_PACKAGE.scriptPrefixes) {
      if (typeof copy.scripts[name] === 'string' && copy.scripts[name].startsWith(prefix)) {
        copy.scripts[name] = copy.scripts[name].slice(prefix.length)
      }
    }
  }
  return copy
}

function hasNextOnlyPackage(manifest) {
  return DEPENDENCY_FIELDS.some(field => Object.keys(manifest[field] ?? {}).some(name => NEXT_ONLY_PACKAGE.dependencies.has(name)))
    || (Array.isArray(manifest.dsh?.optionalBundles)
      && manifest.dsh.optionalBundles.some(name => NEXT_ONLY_PACKAGE.optionalBundles.has(name)))
    || [...NEXT_ONLY_PACKAGE.scriptPrefixes].some(([name, prefix]) => typeof manifest.scripts?.[name] === 'string'
      && manifest.scripts[name].startsWith(prefix))
}

/**
 * Compare two manifests, ignoring upstream-family dependency pins and optional bundles.
 * @param left - one variant's package.json text.
 * @param right - the other variant's package.json text.
 * @returns whether everything but those pins and bundles is identical.
 */
export function sameOutsideUpstreamFamily(left, right) {
  return JSON.stringify(withoutUpstreamFamily(JSON.parse(left))) === JSON.stringify(withoutUpstreamFamily(JSON.parse(right)))
}

/**
 * Compare two manifests, ignoring upstream-family pins when the runtimes differ and
 * Next-only capability facets in every case.
 * @param left - one variant's package.json text.
 * @param right - the other variant's package.json text.
 * @returns whether every declared shared field is identical.
 */
function sameOutsideDeclared(left, right) {
  let leftManifest = JSON.parse(left)
  let rightManifest = JSON.parse(right)
  if (runtimesDiffer) {
    leftManifest = withoutUpstreamFamily(leftManifest)
    rightManifest = withoutUpstreamFamily(rightManifest)
  }
  return JSON.stringify(withoutNextOnlyPackage(leftManifest)) === JSON.stringify(withoutNextOnlyPackage(rightManifest))
}

/**
 * Keep the target's own upstream-family pins and optional bundles in a manifest synced from the other variant.
 * @param synced - the source manifest after the variant transform.
 * @param target - the target manifest before the sync.
 * @returns the synced manifest text with the target's pins, each dependency map sorted by name, and the target's
 * upstream-family optional bundles after the shared ones.
 */
export function keepUpstreamFamily(synced, target) {
  const manifest = JSON.parse(synced)
  const own = JSON.parse(target)
  for (const field of DEPENDENCY_FIELDS) {
    if (manifest[field] === undefined && own[field] === undefined) continue
    const entries = [
      ...Object.entries(manifest[field] ?? {}).filter(([name]) => !UPSTREAM_FAMILY_DEPENDENCY.test(name)),
      ...Object.entries(own[field] ?? {}).filter(([name]) => UPSTREAM_FAMILY_DEPENDENCY.test(name)),
    ].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    manifest[field] = Object.fromEntries(entries)
  }
  if (Array.isArray(manifest.dsh?.optionalBundles) || Array.isArray(own.dsh?.optionalBundles)) {
    manifest.dsh = { ...manifest.dsh, optionalBundles: [
      ...(manifest.dsh?.optionalBundles ?? []).filter(name => !UPSTREAM_FAMILY_DEPENDENCY.test(name)),
      ...(own.dsh?.optionalBundles ?? []).filter(name => UPSTREAM_FAMILY_DEPENDENCY.test(name)),
    ] }
  }
  return `${JSON.stringify(manifest, null, 2)}\n`
}

/**
 * Keep Next's declared capability facets in a manifest synced from Beta.
 * @param synced - the source manifest after the variant transform.
 * @param target - Next's manifest before the sync.
 * @returns the synced manifest text with Next-only dependencies, bundles and script prefixes.
 */
export function keepNextOnlyPackage(synced, target) {
  const manifest = JSON.parse(synced)
  const own = JSON.parse(target)
  for (const field of DEPENDENCY_FIELDS) {
    if (manifest[field] === undefined && own[field] === undefined) continue
    const shared = Object.entries(manifest[field] ?? {}).filter(([name]) => !NEXT_ONLY_PACKAGE.dependencies.has(name))
    const nextOnly = Object.entries(own[field] ?? {}).filter(([name]) => NEXT_ONLY_PACKAGE.dependencies.has(name))
    manifest[field] = Object.fromEntries([...shared, ...nextOnly].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
  }
  const nextOnlyBundles = (own.dsh?.optionalBundles ?? [])
    .filter(name => NEXT_ONLY_PACKAGE.optionalBundles.has(name))
  if (nextOnlyBundles.length > 0) {
    const shared = (manifest.dsh?.optionalBundles ?? [])
      .filter(name => !NEXT_ONLY_PACKAGE.optionalBundles.has(name))
    manifest.dsh = { ...manifest.dsh, optionalBundles: [...shared, ...nextOnlyBundles] }
  }
  for (const [name, prefix] of NEXT_ONLY_PACKAGE.scriptPrefixes) {
    const value = own.scripts?.[name]
    if (typeof value !== 'string' || !value.startsWith(prefix)) continue
    manifest.scripts ??= {}
    if (typeof manifest.scripts[name] !== 'string') manifest.scripts[name] = ''
    if (!manifest.scripts[name].startsWith(prefix)) manifest.scripts[name] = `${prefix}${manifest.scripts[name]}`
  }
  return `${JSON.stringify(manifest, null, 2)}\n`
}

function stripNextOnlyPackage(text) {
  return `${JSON.stringify(withoutNextOnlyPackage(JSON.parse(text)), null, 2)}\n`
}

const NEXT_ONLY_REGION = /^[ \t]*\/\/ next-only:start\n[\s\S]*?^[ \t]*\/\/ next-only:end\n/gmu

function withoutNextOnly(text) {
  return text.replace(NEXT_ONLY_REGION, '')
}

const BINARY_EXTENSIONS = new Set(['.png', '.webp', '.ico', '.icns'])

function isBinaryPath(relativePath) {
  return BINARY_EXTENSIONS.has(extname(relativePath).toLowerCase())
}

const FILE_SPECIFIC_PAIRS = {
  'package.json': [
    [
      '"description": "Nuclear software harness: a desktop agent built around an unmodified DeepSeek Harness checkout"',
      '"description": "Desktop Beta integration for the DeepSeek Harness"',
    ],
    ['--channel next', '--channel beta'],
    [
      'Nuclear software harness desktop',
      'Agentic coding desktop for the DeepSeek Harness (Beta)',
    ],
    ['"desktopName": "nsh.desktop"', '"desktopName": "dsh-desktop-beta.desktop"'],
    ['"executableName": "nsh"', '"executableName": "dsh-desktop-beta"'],
    ['"packageName": "nsh"', '"packageName": "dsh-desktop-beta"'],
    ['"name": "NSH"', '"name": "DSH"'],
  ],
  'src/data-directory.ts': [
    ['Resolve the NSH data directory', 'Resolve the Next data directory'],
    ['and `~/.nsh` is the default', 'and `~/.dsh` is the default'],
    ['/** The fallback directory is NSH-owned; a chosen directory may already hold NSH data. */',
      '/** The fallback directory may already hold data shared with Stable or the CLI. */'],
    ["join(userHome, '.nsh')", "join(userHome, '.dsh-beta')"],
    ["join(packageRoot, '.nsh', 'home')", "join(packageRoot, '.desktop-next', 'home')"],
  ],
  'tests/data-directory.spec.ts': [
    ['over the NSH default', 'over the shared default'],
    ["join(user, '.nsh')", "join(user, '.dsh-beta')"],
    ["join(variable, '.nsh', 'home')", "join(variable, '.desktop-next', 'home')"],
  ],
  'tests/recovery.spec.ts': [
    ["['electron-user-data', 'nsh-location.json', 'recovery']",
      "['desktop-next-location.json', 'electron-user-data', 'recovery']"],
    ["['electron-user-data', 'nsh-location.json', 'recovery']",
      "['nsh-location.json', 'electron-user-data', 'recovery']"],
  ],
  'src/native-ui/onboarding.tsx': [
    ['<span>NSH</span>', '<span>BETA</span>'],
  ],
  'scripts/verify-fuses.ts': [
    ['linux-unpacked/nsh', 'linux-unpacked/dsh-desktop-beta'],
    ['linux-arm64-unpacked/nsh', 'linux-arm64-unpacked/dsh-desktop-beta'],
  ],
  'scripts/verify-win-installer.ts': [
    [", 'nsh'), 'Next Linux", ", 'dsh-desktop-beta'), 'Next Linux"],
  ],
  'tests/installed-app-icon.spec.ts': [
    ['nsh.desktop', 'dsh-desktop-next.desktop'],
  ],
  'src/client/settings.tsx': [
    ['`~/.nsh`', '`~/.dsh`'],
  ],
  'src/host/office.ts': [
    [' * Installation name under `<home>/dsh-runtimes`. NSH owns its data directory, but the channel name keeps\n'
      + ' * this installation distinct from every other DSH edition, because the tool replaces an installation\n'
      + ' * whose manifest differs.\n',
      ' * Installation name under `<home>/dsh-runtimes`. Next shares `~/.dsh` with the official Desktop, and the\n'
      + ' * tool replaces an installation whose manifest differs, so each edition keeps its own directory.\n'],
  ],
  'tests/desktop-menu.spec.ts': [
    ['NSH.AppImage', 'DSH-NEXT.AppImage'],
  ],
  'scripts/verify-window-controls.mjs': [
    ['Computer Use(（NSH）| \\(NSH\\))', 'Computer Use(（Next）| \\(Next\\))'],
    ['Computer Use \\(NSH\\)', 'Computer Use \\(Next\\)'],
  ],
}

const GLOBAL_PAIRS = [
  ['com.nuclear.nsh.desktop', 'ai.deepseek.dsh.desktop.beta'],
  ['NSH_HOME', 'DSH_DESKTOP_NEXT_HOME'],
  ['nsh-location.json', 'desktop-next-location.json'],
  ['nsh-last-home.json', 'desktop-next-last-home.json'],
  ['NSH-', 'DSH-Desktop-Beta-'],
  ['Computer Use（NSH）', 'Computer Use（Next）'],
  ['Computer Use (NSH)', 'Computer Use (Next)'],
  ["sanitizedName: 'NSH'", "sanitizedName: 'DSH-Desktop-Beta'"],
  ['dsh-desktop-next', 'dsh-plugin-desktop-beta'],
  ['NSH', 'DSH Desktop Beta'],
  ['DSH_NEXT_BUILD_VERSION', 'DSH_BETA_BUILD_VERSION'],
  ['-next(?:\\.[0-9]+)?', '-beta(?:\\.[0-9]+)?'],
  ['x.y.z-next or x.y.z-next.N', 'x.y.z-beta or x.y.z-beta.N'],
  ["channel: 'next'", "channel: 'beta'"],
  ["'X-DSH-Desktop-Channel': 'next'", "'X-DSH-Desktop-Channel': 'beta'"],
  ["toBe('next')", "toBe('beta')"],
  [
    "desktopUpdateFilename(platform, result.latestVersion, 'next'",
    "desktopUpdateFilename(platform, result.latestVersion, 'beta'",
  ],
]

// Next and Beta may follow different upstream DSH runtimes. While they do, the runtime version is a
// declared difference, the upstream family above may differ, and lines between `// next-lead:start`
// and `// next-lead:end` exist only in Next. Once both follow one runtime, remove the markers so those
// lines become shared; the upstream-family files must then mirror as well.
const { channels } = JSON.parse(readFileSync(join(root, 'upstream.json'), 'utf8'))
const runtimesDiffer = channels.next.runtimePackageVersion !== channels.beta.runtimePackageVersion
const RUNTIME_PAIRS = runtimesDiffer ? [[channels.next.runtimePackageVersion, channels.beta.runtimePackageVersion]] : []

// Beta may release on its own whichever runtimes the variants follow, so each variant owns the product version
// its package.json declares and its package spec pins. The pair replaces only that whole version string in these
// files, before the channel suffix mapping below, so fixture versions keep following the shared mapping.
const PRODUCT_VERSION_FILES = new Set(['package.json', 'tests/package.spec.ts'])
const productVersion = directory => JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')).version
const PRODUCT_VERSIONS = { next: productVersion(nextRoot), beta: productVersion(betaRoot) }

function withProductVersion(relativePath, text, from, to) {
  if (!PRODUCT_VERSION_FILES.has(relativePath)) return text
  const escaped = PRODUCT_VERSIONS[from].replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  return text.replace(new RegExp(`(?<![\\w.-])${escaped}(?![\\w.-])`, 'gu'), PRODUCT_VERSIONS[to])
}

// The root check covers Beta through its `check:beta` script. While Beta follows its own upstream
// release, only Beta's full check covers it. While both follow one release, Beta mirrors Next apart
// from declared channel values and the Next suite covers the shared behavior, so Beta only builds,
// checks its frontend and runs the specs related to its channel-specific files.
export const BETA_OWN_RELEASE_CHECK = 'yarn workspace dsh-plugin-desktop-beta check'
export const BETA_MIRROR_CHECK = 'yarn workspace dsh-plugin-desktop-beta build && yarn workspace dsh-plugin-desktop-beta verify:frontend && yarn test:beta-variant'

/**
 * Choose the root `check:beta` script for the recorded upstream channels.
 * @param {{ next: { runtimePackageVersion: string }, beta: { runtimePackageVersion: string } }} [upstreamChannels] - The `upstream.json` channels.
 * @returns {string} The script the root package must declare.
 */
export function expectedBetaCheck(upstreamChannels = channels) {
  return upstreamChannels.next.runtimePackageVersion === upstreamChannels.beta.runtimePackageVersion
    ? BETA_MIRROR_CHECK
    : BETA_OWN_RELEASE_CHECK
}
const NEXT_LEAD_REGION = /^[ \t]*\/\/ next-lead:start\n[\s\S]*?^[ \t]*\/\/ next-lead:end\n/gmu

function withoutNextLead(text) {
  return text.replace(NEXT_LEAD_REGION, '')
}

export function toBetaContent(relativePath, sourceText) {
  let text = withProductVersion(relativePath, withoutNextLead(withoutNextOnly(sourceText)), 'next', 'beta')
  for (const [nextStr, betaStr] of FILE_SPECIFIC_PAIRS[relativePath] ?? []) {
    text = text.replaceAll(nextStr, betaStr)
  }
  for (const [nextStr, betaStr] of [...GLOBAL_PAIRS, ...RUNTIME_PAIRS]) {
    text = text.replaceAll(nextStr, betaStr)
  }
  const converted = text
    .replace(
      /(\b\d+\.\d+\.\d+)-next(?:\.(\d+))?\b/gu,
      (_, ver, rev) => `${ver}-beta.${rev ? String(Number(rev) + 1) : '1'}`,
    )
    .replace(
      /(\b\d+\\\.\d+\\\.\d+)-next(?:\\\.(\d+))?\b/gu,
      (_, ver, rev) => `${ver}-beta\\.${rev ? String(Number(rev) + 1) : '1'}`,
    )
    .replace(
      /(\b\d+\\\\\.\d+\\\\\.\d+)-next(?:\\\\\.(\d+))?\b/gu,
      (_, ver, rev) => `${ver}-beta\\\\.${rev ? String(Number(rev) + 1) : '1'}`,
    )
  return relativePath === 'package.json' ? stripNextOnlyPackage(converted) : converted
}

export function toNextContent(relativePath, sourceText) {
  let text = withProductVersion(relativePath, sourceText, 'beta', 'next')
    .replace(
      /(\b\d+\\\\\.\d+\\\\\.\d+)-beta\\\\\.(\d+)\b/gu,
      (_, ver, rev) => (Number(rev) <= 1 ? `${ver}-next` : `${ver}-next\\\\.${String(Number(rev) - 1)}`),
    )
    .replace(
      /(\b\d+\\\.\d+\\\.\d+)-beta\\\.(\d+)\b/gu,
      (_, ver, rev) => (Number(rev) <= 1 ? `${ver}-next` : `${ver}-next\\.${String(Number(rev) - 1)}`),
    )
    .replace(
      /(\b\d+\.\d+\.\d+)-beta\.(\d+)\b/gu,
      (_, ver, rev) => (Number(rev) <= 1 ? `${ver}-next` : `${ver}-next.${String(Number(rev) - 1)}`),
    )
  for (const [nextStr, betaStr] of [...GLOBAL_PAIRS, ...RUNTIME_PAIRS].reverse()) {
    text = text.replaceAll(betaStr, nextStr)
  }
  for (const [nextStr, betaStr] of [...(FILE_SPECIFIC_PAIRS[relativePath] ?? [])].reverse()) {
    text = text.replaceAll(betaStr, nextStr)
  }
  return text
}

function listDirectoryFiles(baseDir, subDir) {
  const dir = join(baseDir, subDir)
  if (!existsSync(dir)) return []
  const result = []
  function walk(current) {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = join(current, entry.name)
      if (entry.isDirectory()) walk(fullPath)
      else if (entry.isFile()) result.push(relative(baseDir, fullPath).split(sep).join('/'))
    }
  }
  walk(dir)
  return result
}

function collectSyncedPaths(nextDir = nextRoot, betaDir = betaRoot) {
  const paths = new Set(SYNCED_FILES)
  for (const dir of SYNCED_DIRECTORIES) {
    for (const file of listDirectoryFiles(nextDir, dir)) paths.add(file)
    for (const file of listDirectoryFiles(betaDir, dir)) paths.add(file)
  }
  return [...paths].sort()
}

/**
 * List the Beta files whose bytes differ from Next: the declared channel substitutions, plus any
 * Beta-only file. Shared behavior is already covered by the Next suite, so only these files can
 * make a Beta test behave differently.
 * @param {string} [nextDir] - Next package root.
 * @param {string} [betaDir] - Beta package root.
 * @returns {string[]} Sorted package-relative POSIX paths.
 */
export function variantSpecificFiles(nextDir = nextRoot, betaDir = betaRoot) {
  return collectSyncedPaths(nextDir, betaDir).filter(relPath => {
    const betaFile = join(betaDir, ...relPath.split('/'))
    if (!existsSync(betaFile)) return false
    const nextFile = join(nextDir, ...relPath.split('/'))
    return !existsSync(nextFile) || !readFileSync(nextFile).equals(readFileSync(betaFile))
  })
}

export function syncVariants(direction = 'beta-to-next') {
  for (const obsolete of OBSOLETE_BETA_FILES) {
    rmSync(join(betaRoot, obsolete), { force: true })
    rmSync(join(nextRoot, obsolete), { force: true })
  }
  const isBetaToNext = direction === 'beta-to-next'
  const sourceRoot = isBetaToNext ? betaRoot : nextRoot
  const targetRoot = isBetaToNext ? nextRoot : betaRoot
  const sourceName = isBetaToNext ? 'dsh-plugin-desktop-beta' : 'dsh-desktop-next'
  const targetName = isBetaToNext ? 'dsh-desktop-next' : 'dsh-plugin-desktop-beta'
  const transform = isBetaToNext ? toNextContent : toBetaContent
  const ownedByTarget = relPath => runtimesDiffer && isUpstreamFamily(relPath)

  const sourcePaths = new Set(SYNCED_FILES)
  for (const dir of SYNCED_DIRECTORIES) {
    for (const file of listDirectoryFiles(sourceRoot, dir)) sourcePaths.add(file)
  }
  for (const dir of SYNCED_DIRECTORIES) {
    for (const targetFile of listDirectoryFiles(targetRoot, dir)) {
      if (!sourcePaths.has(targetFile) && !ownedByTarget(targetFile)
        && !(isBetaToNext && NEXT_ONLY_FILES.has(targetFile))) {
        rmSync(join(targetRoot, ...targetFile.split('/')), { force: true })
      }
    }
  }
  for (const relPath of [...sourcePaths].sort()) {
    if (!isBetaToNext && NEXT_ONLY_FILES.has(relPath)) {
      rmSync(join(targetRoot, ...relPath.split('/')), { force: true })
      continue
    }
    if (ownedByTarget(relPath)) continue
    const sourceFile = join(sourceRoot, ...relPath.split('/'))
    const targetFile = join(targetRoot, ...relPath.split('/'))
    mkdirSync(dirname(targetFile), { recursive: true })
    if (isBinaryPath(relPath)) {
      writeFileSync(targetFile, readFileSync(sourceFile))
    } else {
      const transformed = transform(relPath, readFileSync(sourceFile, 'utf8'))
      let kept = transformed
      if (relPath === 'package.json' && existsSync(targetFile)) {
        const targetText = readFileSync(targetFile, 'utf8')
        if (runtimesDiffer) kept = keepUpstreamFamily(kept, targetText)
        kept = keepNextOnlyPackage(kept, targetText)
      }
      const current = isBetaToNext && existsSync(targetFile) ? readFileSync(targetFile, 'utf8') : undefined
      if (current !== undefined && current !== withoutNextOnly(current)) {
        // Beta cannot reproduce Next-only lines; keep Next's copy when its shared lines already match.
        if (withoutNextOnly(current) === kept) continue
        throw new Error(`${relPath} carries Next-only lines; edit it in Next and sync with --from=next`)
      }
      if (current !== undefined && current !== withoutNextLead(current)) {
        // Beta cannot reproduce Next-lead lines; keep Next's copy when its shared lines already match.
        if (withoutNextLead(current) === kept) continue
        throw new Error(`${relPath} carries Next-lead lines; edit it in Next and sync with --from=next`)
      }
      writeFileSync(targetFile, kept, 'utf8')
    }
    chmodSync(targetFile, statSync(sourceFile).mode)
  }
  process.stdout.write(`verify-desktop-variants: synced ${String(sourcePaths.size)} files from ${sourceName} to ${targetName}${runtimesDiffer ? ', keeping the target\'s upstream family' : ''}\n`)
}

export function verifyVariants() {
  const differences = []
  for (const obsolete of OBSOLETE_BETA_FILES) {
    if (existsSync(join(betaRoot, obsolete))) differences.push(`${obsolete} (obsolete file must be removed)`)
  }
  const allPaths = collectSyncedPaths()
  for (const relPath of [...new Set([...allPaths, ...UPSTREAM_FAMILY_FILES])].sort()) {
    if (runtimesDiffer && isUpstreamFamilyModule(relPath)) continue
    const nextFile = join(nextRoot, ...relPath.split('/'))
    const betaFile = join(betaRoot, ...relPath.split('/'))
    if (NEXT_ONLY_FILES.has(relPath)) {
      if (!existsSync(nextFile)) differences.push(`${relPath} (declared Next-only file is missing)`)
      else if (existsSync(betaFile)) differences.push(`${relPath} (Next-only file must not be mirrored to Beta)`)
      continue
    }
    if (!existsSync(nextFile) || !existsSync(betaFile)) {
      differences.push(relPath)
      continue
    }
    if (process.platform !== 'win32') {
      const nextExec = (statSync(nextFile).mode & 0o111) !== 0
      const betaExec = (statSync(betaFile).mode & 0o111) !== 0
      if (nextExec !== betaExec) {
        differences.push(`${relPath} (executable permission mismatch)`)
        continue
      }
    }
    if (runtimesDiffer && UPSTREAM_FAMILY_FILES.includes(relPath)) continue
    if (isBinaryPath(relPath)) {
      if (!readFileSync(nextFile).equals(readFileSync(betaFile))) differences.push(relPath)
    } else {
      const actualNext = readFileSync(nextFile, 'utf8')
      const actualBeta = readFileSync(betaFile, 'utf8')
      const expectedBeta = toBetaContent(relPath, actualNext)
      const expectedNext = toNextContent(relPath, actualBeta)
      const actualNextShared = withoutNextOnly(actualNext)
      const aligned = runtimesDiffer && relPath === 'package.json'
        ? sameOutsideDeclared(expectedBeta, actualBeta) && sameOutsideDeclared(expectedNext, actualNext)
        : relPath === 'package.json'
          ? sameOutsideDeclared(expectedBeta, actualBeta) && sameOutsideDeclared(expectedNext, actualNext)
          : expectedBeta === actualBeta && expectedNext === withoutNextLead(actualNextShared)
      if (relPath === 'package.json' && hasNextOnlyPackage(JSON.parse(actualBeta))) {
        differences.push(`${relPath} (Beta carries a Next-only capability)`)
        continue
      }
      if (!aligned) {
        differences.push(relPath)
      } else if (!runtimesDiffer && actualNextShared !== withoutNextLead(actualNextShared)) {
        differences.push(`${relPath} (Beta now uses Next's runtime; remove the next-lead markers and share their lines)`)
      }
    }
  }

  if (differences.length > 0) {
    throw new Error(`Desktop variant source drift between Next and Beta is not declared:\n${differences.map(path => `- ${path}`).join('\n')}`)
  }

  const betaCheck = expectedBetaCheck()
  const declaredBetaCheck = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts?.['check:beta']
  if (declaredBetaCheck !== betaCheck) {
    const reason = runtimesDiffer
      ? `Beta follows upstream ${channels.beta.runtimePackageVersion} and Next ${channels.next.runtimePackageVersion}`
      : 'Beta and Next follow one upstream release'
    throw new Error(`The root check:beta script must be ${JSON.stringify(betaCheck)} while ${reason}; it is ${JSON.stringify(declaredBetaCheck)}`)
  }

  const declared = runtimesDiffer
    ? `; Beta follows upstream ${channels.beta.runtimePackageVersion} and Next ${channels.next.runtimePackageVersion}, so their product versions (${PRODUCT_VERSIONS.beta} and ${PRODUCT_VERSIONS.next}), upstream-family pins and optional bundles, ${UPSTREAM_FAMILY_FILES.join(', ')}, the files below ${UPSTREAM_FAMILY_DIRECTORIES.join(' and ')} and Next-lead lines differ`
    : `; Beta and Next keep their own product versions, ${PRODUCT_VERSIONS.beta} and ${PRODUCT_VERSIONS.next}`
  process.stdout.write(`verify-desktop-variants: ${String(allPaths.length)} files are aligned between Next and Beta${declared}\n`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = new Set(process.argv.slice(2))
  if (args.has('--from=next') || args.has('--sync=beta') || args.has('--next-to-beta')) {
    syncVariants('next-to-beta')
  } else if (args.has('--sync') || args.has('--from=beta') || args.has('--sync=next') || args.has('--beta-to-next')) {
    syncVariants('beta-to-next')
  } else {
    verifyVariants()
  }
}
