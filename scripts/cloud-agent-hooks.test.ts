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

/** cursor-team-marketplace team-harness 1.18.1 merge commit (canonical-patch-release-1.18.1). */
export const CANONICAL_TEAM_HARNESS_SHA =
  "fe5186b2687a51a0df5ff001ff50720dd83112ab";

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
    "7d2e5313d06b32aecbab5510dc8004df05e49db0ceeb3718ef99d1c51d61a8ee",
  "cloud-agent-session-path.sh":
    "ea04c789da03f2dc9545022ddd1c610f0f75c4d2536b644319853c3e387e506f",
  "cloud-agent-start.sh":
    "129a4b07698b0feab5ef412285fcb177e59389f5706e1fa1c013b34c5318fab6",
  "ensure-hooks.sh":
    "1f2d85b5c8daedab7eaa79ec5a45a0878a1f28b9de1d8778d872ce991c9770c3",
  "prepare-git-hooks.sh":
    "5e59fe87b46fed9278ad8bbd46a29a9280cffafacde5a6b70b6792ba64d37e6e",
  "verify-git-hooks.sh":
    "2d7466b9681b75714687ad28148f972d6f5e5d04149451f5aa6965b58b0b2f22",
  "husky-shim-repair.sh":
    "e95632a6fda7b24aa671e08aaabc4a971976d08a98473e443ef7e969a6597024",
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

describe("Cloud Agent lifecycle (team-harness 1.18.1)", () => {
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