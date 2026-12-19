import { execFile } from "node:child_process";
import os from "node:os";

const TIMEOUT_MS = 4000;
const START = "__PATH_START__";
const END = "__PATH_END__";
const ENV_START = "__ENV_START__";
const ENV_END = "__ENV_END__";

const CLOUD_SWITCHES = ["CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"];

export const fallbackPathDirs = (home = os.homedir()) => [
  "/opt/homebrew/bin",
  "/opt/homebrew/sbin",
  "/usr/local/bin",
  `${home}/.local/bin`,
  `${home}/.claude/local`,
  "/usr/bin",
  "/bin",
  "/usr/sbin",
  "/sbin",
];

export function mergePath(...parts: Array<string | undefined>) {
  const dirs = parts.flatMap((part) => (part ?? "").split(":")).map((dir) => dir.trim());
  return [...new Set(dirs.filter((dir) => dir.startsWith("/")))].join(":");
}

const between = (text: string, start: string, end: string) => {
  const from = text.indexOf(start);
  const to = from === -1 ? -1 : text.indexOf(end, from + start.length);
  return to === -1 ? undefined : text.slice(from + start.length, to);
};

function parseEnv(block: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const entry of block.split("\0")) {
    const eq = entry.indexOf("=");
    if (eq > 0) vars[entry.slice(0, eq)] = entry.slice(eq + 1);
  }
  return vars;
}

function isCloudVar(key: string) {
  return /^(AWS_|AZURE_|CLOUD_ML_REGION$|VERTEX_REGION_|GOOGLE_APPLICATION_CREDENTIALS$|GOOGLE_CLOUD_PROJECT$|GCLOUD_PROJECT$|CLOUDSDK_)/.test(key);
}

export function claudeSignIn(vars: Record<string, string>): Record<string, string> {
  const cloud = CLOUD_SWITCHES.some((key) => vars[key] && vars[key] !== "0" && vars[key]!.toLowerCase() !== "false");
  const wanted = (key: string) => key.startsWith("ANTHROPIC_") || key.startsWith("CLAUDE_CODE_") || key === "CLAUDE_CONFIG_DIR" || (cloud && isCloudVar(key));
  return Object.fromEntries(Object.entries(vars).filter(([key, value]) => value && wanted(key)));
}

export function parseShellOutput(output: string): { path?: string; signIn: Record<string, string> } {
  const path = between(output, START, END)?.trim();
  const valid = path && path.split(":").every((dir) => dir === "" || dir.startsWith("/")) ? path : undefined;
  return { path: valid, signIn: claudeSignIn(parseEnv(between(output, ENV_START, ENV_END) ?? "")) };
}

function askLoginShell(env: NodeJS.ProcessEnv): Promise<string> {
  const shell = env.SHELL?.startsWith("/") ? env.SHELL : "/bin/zsh";
  const script = `printf '%s' '${START}'; printenv PATH; printf '%s\\n' '${END}'; printf '%s' '${ENV_START}'; env -0; printf '%s\\n' '${ENV_END}'`;
  return new Promise((resolve) => {
    execFile(shell, ["-ilc", script], { timeout: TIMEOUT_MS, maxBuffer: 1024 * 1024, encoding: "utf8" }, (_error, stdout) => resolve(stdout ?? ""));
  });
}

export async function applyLoginShellEnvironment(env: NodeJS.ProcessEnv = process.env) {
  const home = env.HOME || os.homedir();
  env.PATH = mergePath(env.PATH, fallbackPathDirs(home).join(":"));
  const { path, signIn } = parseShellOutput(await askLoginShell(env));
  env.PATH = mergePath(path, env.PATH);
  for (const [key, value] of Object.entries(signIn)) env[key] ??= value;
}
