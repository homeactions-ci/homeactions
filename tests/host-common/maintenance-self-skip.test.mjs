// host-common: maintenance.sh must not skip because of the job that runs it. The runner's maintenance
// job is itself a Runner.Worker and an ancestor of the script; an unrelated worker still skips.
// Fake workers are real processes whose argv[0] ends in Runner.Worker (bash exec -a), inside a sandbox.
// node --test tests/host-common/
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { rendered, tmp } from "./helpers.mjs";

const r = rendered("linux-beta.json");
const PATH_ENV = "/usr/bin:/bin:/usr/sbin:/sbin";
const SKIP = /maintenance: a job is running; skipped/;

function sandbox() {
  const sb = tmp("homeactions-maint-");
  for (const d of ["conf", "hooks", "home", "runner", "tmp", "cache", "log", "state", "bin", "other"]) mkdirSync(path.join(sb, d), { recursive: true });
  writeFileSync(path.join(sb, "maintenance.sh"), r.text("host/maintenance.sh"), { mode: 0o755 });
  writeFileSync(
    path.join(sb, "conf", "tenant.conf"),
    r.text("host/conf/tenant.conf") +
      `\n# test overrides: everything under the sandbox\n` +
      [
        `HA_USER="tenant-user"`,
        `HA_HOME="${sb}/home"`,
        `HA_RUNNER_DIR="${sb}/runner"`,
        `HA_WORK_DIR="${sb}/runner/_work"`,
        `HA_TMP_DIR="${sb}/tmp"`,
        `HA_CACHE_DIR="${sb}/cache"`,
        `HA_LOG_DIR="${sb}/log"`,
        `HA_STATE_DIR="${sb}/state"`,
        `HA_DISK_FLOOR_GB=0`,
        `HA_HOME_MAX_GB=100000`,
      ].join("\n") +
      "\n",
  );
  // The stubs: the tenant user is "tenant-user"; the process table is the sandbox's own processes only,
  // so a real runner on this machine can never change the answer. The ancestor walk itself is real ps.
  writeFileSync(
    path.join(sb, "hooks", "lib.sh"),
    r.text("host/hooks/lib.sh") +
      `\n# test stubs\n` +
      `id() { case "$1" in -un) echo tenant-user ;; *) command id "$@" ;; esac; }\n` +
      `own_processes() { ps -U "$(command id -u)" -o pid=,ppid=,args= 2>/dev/null | awk -v s="${sb}" 'index($0, s) > 0'; }\n` +
      `disk_free_kb() { echo 104857600; }\n`,
  );
  return sb;
}

const env = (sb, extra = {}) => ({ PATH: PATH_ENV, HOME: path.join(sb, "home"), ...extra });

// A maintenance run by hand or by a timer: no Runner.Worker ancestor.
const byHand = (sb) => spawnSync("/bin/bash", [path.join(sb, "maintenance.sh")], { env: env(sb), encoding: "utf8" });

// A maintenance run the way the runner's maintenance job runs it: the script's parent chain includes a
// process whose argv[0] is a Runner.Worker. The worker stays the parent (no exec-optimised last command).
const asRunnerJob = (sb) => {
  const worker = path.join(sb, "bin", "Runner.Worker");
  return spawnSync("/bin/bash", ["-c", `exec -a "$W" /bin/bash -c 'bash "$0"; exit $?' "$S"`], {
    env: env(sb, { W: worker, S: path.join(sb, "maintenance.sh") }),
    encoding: "utf8",
  });
};

// An unrelated job: a Runner.Worker that is not in the script's ancestry. Returns the child to kill.
function unrelatedWorker(sb) {
  const worker = path.join(sb, "other", "Runner.Worker");
  const child = spawn("/bin/bash", ["-c", `exec -a "$W" /bin/sleep 60`], { env: env(sb, { W: worker }), stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (spawnSync("ps", ["-axo", "args="], { encoding: "utf8" }).stdout.includes(worker)) return child;
    spawnSync("/bin/sleep", ["0.1"]);
  }
  child.kill();
  throw new Error("the unrelated fake Runner.Worker never appeared in ps");
}

describe("maintenance.sh does not count the job that runs it", () => {
  test("(a) a Runner.Worker that is an ancestor of the script does not cause a skip", () => {
    const sb = sandbox();
    const res = asRunnerJob(sb);
    assert.doesNotMatch(res.stdout + res.stderr, SKIP, res.stdout + res.stderr);
    assert.match(res.stdout, /maintenance: home /, "the script ran to its report");
  });

  test("(b) an unrelated Runner.Worker still causes a skip when maintenance runs by hand", () => {
    const sb = sandbox();
    const other = unrelatedWorker(sb);
    try {
      const res = byHand(sb);
      assert.match(res.stdout, SKIP, res.stdout + res.stderr);
      assert.doesNotMatch(res.stdout, /maintenance: home /, "it stopped before pruning");
      assert.equal(res.status, 0);
    } finally {
      other.kill();
    }
  });

  test("(c) the job's own worker plus an unrelated worker still skips", () => {
    const sb = sandbox();
    const other = unrelatedWorker(sb);
    try {
      const res = asRunnerJob(sb);
      assert.match(res.stdout, SKIP, res.stdout + res.stderr);
    } finally {
      other.kill();
    }
  });
});
