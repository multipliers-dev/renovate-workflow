import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/** cursor-team-marketplace team-harness 1.18.0 merge commit (canonical-lifecycle-release). */
export const CANONICAL_TEAM_HARNESS_SHA =
  "09e837f25f2bddf2afb5ee79ddcea958ee4e6a93";

const repoRoot = resolve(process.cwd());

const vendoredScripts: Record<string, string> = {
  "cloud-agent-install.sh": join(repoRoot, "scripts/cloud-agent-install.sh"),
  "cloud-agent-session-path.sh": join(
    repoRoot,
    "scripts/cloud-agent-session-path.sh",
  ),
  "cloud-agent-start.sh": join(repoRoot, "scripts/cloud-agent-start.sh"),
  "ensure-hooks.sh": join(repoRoot, "scripts/ensure-hooks.sh"),
  "prepare-git-hooks.sh": join(repoRoot, "scripts/prepare-git-hooks.sh"),
  "verify-git-hooks.sh": join(repoRoot, "scripts/verify-git-hooks.sh"),
  "husky-shim-repair.sh": join(repoRoot, "scripts/husky-shim-repair.sh"),
  "session-ensure-git-hooks.sh": join(
    repoRoot,
    "scripts/session-ensure-git-hooks.sh",
  ),
};

const expectedSha256: Record<string, string> = {
  "cloud-agent-install.sh":
    "2040585e6d571e82c26bde8ff1a1c2b8aadf63b792396456dd939003989024a6",
  "cloud-agent-session-path.sh":
    "ea04c789da03f2dc9545022ddd1c610f0f75c4d2536b644319853c3e387e506f",
  "cloud-agent-start.sh":
    "18e330c6c0d4a59d44af57c25b775d86cbc6fe4333da9ded5dc8dbc9c7c2fa06",
  "ensure-hooks.sh":
    "a453df567a7739b18a837c97c446514b9d69cfaeca4acc48abae0c177fc66b2a",
  "prepare-git-hooks.sh":
    "d696b775f6237745c5e1fa2d921ed8517db858cdeb3bddec7b10921a13372f4f",
  "verify-git-hooks.sh":
    "2d7466b9681b75714687ad28148f972d6f5e5d04149451f5aa6965b58b0b2f22",
  "husky-shim-repair.sh":
    "852caeebcb759c92dcd4a167e6618dca3cfda95ff0b1e130b89d75075c1f15fa",
  "session-ensure-git-hooks.sh":
    "e90ee33e3c06555146f359e456bd752571ba3907a781a1a92671385ed65518dd",
};

function sha256File(path: string): string {
  const data = readFileSync(path);
  return createHash("sha256").update(data).digest("hex");
}

function expectExecutable(path: string): void {
  expect(
    statSync(path).mode & 0o111,
    `${path} must be executable`,
  ).toBeTruthy();
}

function envWithoutGit(
  overrides: Record<string, string | undefined> = {},
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CURSOR_AGENT_SOCKET: "/nonexistent/cursor-agent.sock",
    ...overrides,
  };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_COMMON_DIR;
  return env;
}

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function startRanMarkerPath(repo: string): string {
  return join(repo, "start-ran.marker");
}

function makeRepoWithStart(useMarkerStub = false): string {
  const repo = mkdtempSync(join(tmpdir(), "rw-cloud-path-"));
  tempDirs.push(repo);
  const scripts = join(repo, "scripts");
  mkdirSync(scripts, { recursive: true });
  if (useMarkerStub) {
    writeFileSync(
      join(scripts, "cloud-agent-start.sh"),
      `#!/usr/bin/env sh
printf started >"$CLOUD_AGENT_START_RAN_MARKER"
exit 0
`,
      { mode: 0o755 },
    );
  } else {
    writeFileSync(
      join(scripts, "cloud-agent-start.sh"),
      readFileSync(vendoredScripts["cloud-agent-start.sh"]),
      { mode: 0o755 },
    );
  }
  writeFileSync(join(scripts, "ensure-hooks.sh"), "#!/usr/bin/env sh\nexit 0\n", {
    mode: 0o755,
  });
  return repo;
}

function runComposed(repo: string): ReturnType<typeof spawnSync> {
  const marker = startRanMarkerPath(repo);
  return spawnSync(
    "sh",
    [
      "-c",
      ". ./scripts/cloud-agent-session-path.sh && sh ./scripts/cloud-agent-start.sh",
    ],
    {
      cwd: repo,
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: repo,
        PATH: "/usr/bin:/bin",
        CURSOR_AGENT_SOCKET: "/nonexistent/cursor-agent.sock",
        CLOUD_AGENT_START_RAN_MARKER: marker,
      },
    },
  );
}

describe("Cloud Agent lifecycle (team-harness 1.18.0)", () => {
  it("C3 — vendored Layer-1 + lifecycle scripts match canonical SHA256", () => {
    for (const [name, path] of Object.entries(vendoredScripts)) {
      expect(sha256File(path), name).toBe(expectedSha256[name]);
    }
  });

  it("C1 — environment.json uses bootstrap install and explicit session-path before start", () => {
    const env = JSON.parse(
      readFileSync(join(repoRoot, ".cursor/environment.json"), "utf8"),
    ) as { install?: string; start?: string };
    expect(env.install).toBe("sh scripts/cloud-agent-bootstrap-install.sh");
    expect(env.start).toBe(
      ". scripts/cloud-agent-session-path.sh && sh scripts/cloud-agent-start.sh",
    );
    const bootstrap = readFileSync(
      join(repoRoot, "scripts/cloud-agent-bootstrap-install.sh"),
      "utf8",
    );
    expect(bootstrap).toContain('CLOUD_AGENT_INSTALL_CMD="npm ci"');
  });

  it("keeps lifecycle scripts executable", () => {
    expectExecutable(join(repoRoot, "scripts/cloud-agent-bootstrap-install.sh"));
    for (const path of Object.values(vendoredScripts)) {
      expectExecutable(path);
    }
  });

  it("D11 — cloud-agent-start blocks on ensure-hooks wait (diagnostic + hooks)", () => {
    const startScript = readFileSync(vendoredScripts["cloud-agent-start.sh"], "utf8");
    expect(startScript).toContain("ENSURE_HOOKS_MODE=wait");
    expect(startScript).toContain("ENSURE_HOOKS_START_WAIT_SECS:-120");
    expect(startScript).not.toMatch(
      /\. \"\$SCRIPT_DIR\/cloud-agent-session-path\.sh\"/,
    );
  });

  it("fails clearly when install has no dependency command", () => {
    const work = mkdtempSync(join(tmpdir(), "rw-cloud-install-"));
    tempDirs.push(work);
    mkdirSync(join(work, "scripts"), { recursive: true });
    writeFileSync(
      join(work, "scripts", "cloud-agent-install.sh"),
      readFileSync(vendoredScripts["cloud-agent-install.sh"]),
      { mode: 0o755 },
    );
    writeFileSync(
      join(work, "scripts", "cloud-agent-session-path.sh"),
      readFileSync(vendoredScripts["cloud-agent-session-path.sh"]),
      { mode: 0o755 },
    );

    const result = spawnSync(
      "sh",
      [join(work, "scripts", "cloud-agent-install.sh")],
      {
        cwd: work,
        encoding: "utf8",
        env: envWithoutGit({
          HOME: work,
          CLOUD_AGENT_INSTALL_CMD: "",
        }),
      },
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("CLOUD_AGENT_INSTALL_CMD");
  });
});

describe("session PATH correction (baseline requires explicit source)", () => {
  it("P1 — session-path puts /usr/local/bin first", () => {
    const sessionPath = vendoredScripts["cloud-agent-session-path.sh"];
    const result = execFileSync(
      "sh",
      ["-c", `. "${sessionPath}" && printf %s "$PATH"`],
      {
        encoding: "utf8",
        env: { ...process.env, PATH: "/exec-daemon:/usr/bin:/bin" },
      },
    );
    const parts = result.split(":").filter(Boolean);
    expect(parts[0]).toBe("/usr/local/bin");
  });

  it("P6 — missing session-path prevents start from running", () => {
    const repo = makeRepoWithStart(true);
    const marker = startRanMarkerPath(repo);
    const result = runComposed(repo);
    expect(result.status).not.toBe(0);
    expect(existsSync(marker)).toBe(false);
  });

  it("P7 — session-path exits non-zero prevents start", () => {
    const repo = makeRepoWithStart(true);
    const marker = startRanMarkerPath(repo);
    writeFileSync(
      join(repo, "scripts", "cloud-agent-session-path.sh"),
      "#!/usr/bin/env sh\nexit 1\n",
      { mode: 0o755 },
    );
    const result = runComposed(repo);
    expect(result.status).not.toBe(0);
    expect(existsSync(marker)).toBe(false);
  });

  it("P8 — non-executable session-path prevents start", () => {
    const repo = makeRepoWithStart(true);
    const marker = startRanMarkerPath(repo);
    const sessionPath = join(repo, "scripts", "cloud-agent-session-path.sh");
    writeFileSync(sessionPath, "#!/usr/bin/env sh\nexit 0\n", { mode: 0o644 });
    chmodSync(sessionPath, 0o000);
    const result = runComposed(repo);
    expect(result.status).not.toBe(0);
    expect(existsSync(marker)).toBe(false);
    chmodSync(sessionPath, 0o644);
  });
});