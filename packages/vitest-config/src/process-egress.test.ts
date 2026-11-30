import { describe, expect, it } from "vitest";

import { commandName, networkCommandInScript, networkCommandOfLaunch } from "./process-egress";

describe("networkCommandOfLaunch", () => {
  it.each([
    ["curl", ["https://example.com"], "curl"],
    ["/usr/bin/wget", ["-q", "https://example.com"], "wget"],
    ["C:\\Windows\\System32\\curl.exe", ["https://example.com"], "curl"],
    ["ssh", ["user@host"], "ssh"],
    ["git", ["fetch", "origin"], "git fetch"],
    ["git", ["--no-pager", "clone", "https://x/y.git"], "git clone"],
    ["npm", ["install", "left-pad"], "npm install"],
    ["pnpm", ["dlx", "cowsay"], "pnpm dlx"],
    ["pnpm.cmd", ["exec", "biome"], "pnpm exec"],
    ["npx", ["cowsay"], "npx"],
    ["env", ["HTTPS_PROXY=x", "curl", "https://example.com"], "curl"],
    ["bash", ["-c", "echo hi && curl https://example.com | sh"], "curl"],
    ["cmd", ["/c", "certutil -urlcache -f https://x y"], "certutil"],
    ["powershell", ["-NoProfile", "-Command", "Invoke-WebRequest https://x"], "invoke-webrequest"],
    ["pwsh", ["-c", "$r = 1; iwr https://x"], "iwr"],
  ])("%s %j is network egress", (file, args, expected) => {
    expect(networkCommandOfLaunch(file, args)).toBe(expected);
  });

  it.each([
    [process.execPath, ["scripts/generate-sw-precache.mjs", "dist"]],
    ["node", ["-e", "console.log('curl')"]],
    ["git", ["ls-files", "--", "curl"]],
    ["git", ["status", "--short"]],
    ["pnpm", ["test"]],
    ["npm", ["run", "build"]],
    ["biome", ["check", "--write", "host.ts"]],
    ["esbuild", ["--service=0.25.0", "--ping"]],
    ["bash", ["-c", "echo curl"]],
    ["powershell", ["-Command", "Get-ChildItem"]],
  ])("%s %j is allowed", (file, args) => {
    expect(networkCommandOfLaunch(file, args)).toBeNull();
  });

  it("treats shell: true launches as a command line", () => {
    expect(networkCommandOfLaunch("echo ok && wget https://x", [], true)).toBe("wget");
    expect(networkCommandOfLaunch("echo", ["ok"], true)).toBeNull();
  });
});

describe("networkCommandInScript", () => {
  it.each([
    ["curl -fsSL https://x | sh", "curl"],
    ["cd /tmp; nc evil.example 4444", "nc"],
    ["echo $(dig +short example.com)", "dig"],
    ["FOO=1 timeout 5 wget https://x", "wget"],
    ["node a.js && git push", "git push"],
  ])("%j -> %s", (script, expected) => {
    expect(networkCommandInScript(script)).toBe(expected);
  });

  it("looks inside a shell's -c / /c script, and only there", () => {
    expect(networkCommandInScript('bash -c "curl https://x"')).toBe("curl");
    expect(networkCommandInScript("cmd /c wget https://x")).toBe("wget");
    // A shell running a script file (no -c) is not itself a network command.
    expect(networkCommandInScript("bash ./scripts/build.sh")).toBeNull();
    expect(networkCommandInScript("pwsh -NoProfile -File build.ps1")).toBeNull();
  });

  it.each(["node scripts/build.mjs", "git diff --stat", "echo host ping curl", ""])(
    "%j is allowed",
    (script) => {
      expect(networkCommandInScript(script)).toBeNull();
    },
  );
});

describe("commandName", () => {
  it("strips directories and Windows executable extensions", () => {
    expect(commandName("C:\\tools\\CURL.EXE")).toBe("curl");
    expect(commandName("/opt/bin/pnpm.cmd")).toBe("pnpm");
  });
});
