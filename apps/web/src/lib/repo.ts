/** Where Portalgoo's source and releases live. If you run a changed version for others, point this at your source (AGPL-3.0). */
export const REPO_URL = 'https://github.com/kurtisdunn/portalgoo'

/** The registry its images are published to. */
export const IMAGE_REGISTRY = 'ghcr.io/kurtisdunn'

/** A version's release page, with the agent downloads. */
export const releaseUrl = (version: string) => `${REPO_URL}/releases/tag/v${version}`
