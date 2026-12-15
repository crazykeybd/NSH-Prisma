/** The application's bundled skill root, which the Host scans through `DSH_BUNDLED_SKILL_DIR`. */

import { join } from 'node:path'

/** Application-relative directory holding the skills shipped with this Desktop. */
export const BUNDLED_SKILLS_PATH = 'assets/skills'

/**
 * Directory the Host scans for application-bundled skills.
 *
 * Stable packages its application as a physical directory, so the package root
 * already answers reads and bigint stats without an archive copy.
 * @param appRoot - Application package root.
 * @returns Absolute bundled-skill directory for the Host's environment.
 */
export function bundledSkillDirectory(appRoot: string): string {
  return join(appRoot, ...BUNDLED_SKILLS_PATH.split('/'))
}
