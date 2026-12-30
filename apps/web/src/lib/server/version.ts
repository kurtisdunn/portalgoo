import 'server-only'
import webPackage from '../../../package.json'

/**
 * The running build: version and commit. The image sets PORTALGOO_VERSION and PORTALGOO_GIT_SHA (scripts/release.sh);
 * a development server falls back to apps/web/package.json's version and "dev".
 */
export function buildInfo(): { version: string; commit: string } {
  return {
    version: process.env.PORTALGOO_VERSION && process.env.PORTALGOO_VERSION !== 'dev' ? process.env.PORTALGOO_VERSION : webPackage.version,
    commit: process.env.PORTALGOO_GIT_SHA && process.env.PORTALGOO_GIT_SHA !== 'unknown' ? process.env.PORTALGOO_GIT_SHA : 'dev',
  }
}
