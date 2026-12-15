/** The application's bundled skill root, which the Host scans through `DSH_BUNDLED_SKILL_DIR`. */

import { join } from 'node:path'
import { unpackedPath } from './asar-archive-policy.ts'

/** Application-relative directory holding the skills shipped with this Desktop. */
export const BUNDLED_SKILLS_PATH = 'assets/skills'

/**
 * Physical directory the Host scans for application-bundled skills.
 *
 * The local `skill-filesystem` provider stats a configured bundled root with
 * `bigint` and reads its bundles directly from the host filesystem, so the root
 * must be the `app.asar.unpacked` copy beside the archive. Development trees
 * and already-physical paths pass through unchanged.
 * @param appRoot - Application package root, `app.asar` included when packaged.
 * @returns Absolute bundled-skill directory for the Host's environment.
 */
export function bundledSkillDirectory(appRoot: string): string {
  return unpackedPath(join(appRoot, ...BUNDLED_SKILLS_PATH.split('/')))
}
