export const NAME = "Agent Slides";
export const SLUG = "agent-slides";
export const VERSION = "0.0.1";
export const REPO = "https://github.com/blazejkustra/agent-slides";

const ENV_PREFIX = SLUG.toUpperCase().replace(/[^A-Z0-9]+/g, "_");

export const BRAND = {
  name: NAME,
  slug: SLUG,
  version: VERSION,
  repo: REPO,
  dataDir: `.${SLUG}`,
  configDir: `.${SLUG}`,
  homeFolder: NAME,
  workerPrefix: SLUG,
  mcpServer: SLUG.replace(/[^a-z0-9]+/g, "_"),
};

export const envName = (key: string) => `${ENV_PREFIX}_${key}`;
export const settingKey = (key: string) => `${SLUG}.${key}`;
