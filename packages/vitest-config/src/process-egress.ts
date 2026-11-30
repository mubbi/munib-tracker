/**
 * Classifies a child-process launch as network egress (pure, no Node imports).
 *
 * Used by the no-network test guards to refuse `child_process` launches of
 * network tools. The block is deliberately narrow: only a known network
 * binary, or a package-manager / git subcommand that downloads or uploads, is
 * refused — `node script.mjs`, `git ls-files`, Biome, esbuild and the test
 * runners' own workers keep working. A spawned process runs without the guard,
 * so this closes the common "shell out to curl" escape, not every one.
 *
 * Mirrored in `apps/app/src/test-support/no-network.ts` (Jest cannot import this
 * workspace package); `process-egress.test.ts` keeps the two lists identical.
 */

/** Executables whose job is network I/O (compared by lower-case basename, no extension). */
export const NETWORK_COMMANDS: readonly string[] = [
  "curl",
  "wget",
  "aria2c",
  "http",
  "https",
  "nc",
  "ncat",
  "netcat",
  "socat",
  "telnet",
  "ssh",
  "scp",
  "sftp",
  "ftp",
  "tftp",
  "rsync",
  "nslookup",
  "dig",
  "host",
  "ping",
  "ping6",
  "traceroute",
  "tracert",
  "tracepath",
  "mtr",
  "whois",
  "bitsadmin",
  "certutil",
  "invoke-webrequest",
  "invoke-restmethod",
  "iwr",
  "irm",
  "start-bitstransfer",
];

/** Package runners that always fetch from a registry. */
const ALWAYS_FETCHING_RUNNERS = new Set(["npx", "pnpx", "bunx"]);
/** Package managers, and their subcommands that reach a registry. */
const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun", "corepack"]);
const PACKAGE_MANAGER_NETWORK = new Set([
  "install",
  "i",
  "ci",
  "add",
  "update",
  "up",
  "upgrade",
  "publish",
  "view",
  "info",
  "show",
  "outdated",
  "audit",
  "dlx",
  "exec",
  "x",
  "create",
  "fetch",
]);
/** git subcommands that talk to a remote. */
const GIT_NETWORK = new Set(["clone", "fetch", "pull", "push", "ls-remote"]);
/** Interpreters whose script argument is itself a command line. */
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "cmd", "powershell", "pwsh"]);
/** Flags after which a shell's argument is the script. */
const SHELL_SCRIPT_FLAGS = new Set(["-c", "/c", "/k", "-command", "-encodedcommand"]);
/** Prefix words that run the command that follows them. */
const WRAPPERS = new Set([
  "env",
  "sudo",
  "nohup",
  "time",
  "nice",
  "timeout",
  "xargs",
  "exec",
  "command",
  "call",
  "start",
]);

const NETWORK_COMMAND_SET = new Set(NETWORK_COMMANDS);

/** Lower-case basename without a Windows executable extension. */
export function commandName(token: string): string {
  const base = token.replace(/^.*[\\/]/, "").toLowerCase();
  return base.replace(/\.(exe|cmd|bat|com|ps1)$/, "");
}

function unquote(token: string): string {
  return token.replace(/^["']|["']$/g, "");
}

function tokenize(segment: string): string[] {
  return (segment.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(unquote);
}

/** The network command a token list starts with, or null. */
function networkCommandOfTokens(tokens: readonly string[]): string | null {
  let i = 0;
  // Skip `VAR=value`, wrappers and their flags / numeric arguments (`timeout 5 curl …`).
  while (i < tokens.length) {
    const token = tokens[i] ?? "";
    const name = commandName(token);
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token) || WRAPPERS.has(name)) {
      i += 1;
      while (i < tokens.length && /^(-|\/[a-z]$|\d)/i.test(tokens[i] ?? "")) i += 1;
      continue;
    }
    break;
  }
  const command = tokens[i];
  if (command === undefined) return null;
  const name = commandName(command);
  const rest = tokens.slice(i + 1);
  if (NETWORK_COMMAND_SET.has(name) || ALWAYS_FETCHING_RUNNERS.has(name)) return name;
  if (name === "git") {
    const sub = rest.find((t) => !t.startsWith("-"))?.toLowerCase();
    return sub && GIT_NETWORK.has(sub) ? `git ${sub}` : null;
  }
  if (PACKAGE_MANAGERS.has(name)) {
    const sub = rest.find((t) => !t.startsWith("-"))?.toLowerCase();
    return sub && PACKAGE_MANAGER_NETWORK.has(sub) ? `${name} ${sub}` : null;
  }
  if (SHELLS.has(name)) {
    const flag = rest.findIndex((t) => SHELL_SCRIPT_FLAGS.has(t.toLowerCase()));
    if (flag >= 0) return networkCommandInScript(rest.slice(flag + 1).join(" "));
  }
  return null;
}

/**
 * The first network command in a shell command line (`a && curl x | sh`), or
 * null. Splits on the usual separators and command substitution.
 */
export function networkCommandInScript(script: string): string | null {
  for (const segment of script.split(/&&|\|\||[;&|\n\r`(){}]|\$\(/)) {
    const found = networkCommandOfTokens(tokenize(segment));
    if (found) return found;
  }
  return null;
}

/**
 * The network command a `spawn` / `execFile`-style launch runs, or null.
 * `shell: true` (or a shell binary) means the arguments form a command line.
 */
export function networkCommandOfLaunch(
  file: string,
  args: readonly string[] = [],
  shell = false,
): string | null {
  if (shell) return networkCommandInScript([file, ...args].join(" "));
  return networkCommandOfTokens([file, ...args]);
}
