// host-common: the git object cache (gitCache: true). Real git against a bare repository that stands
// in for the server, so the tests see what a job's own fetch downloads. The steps between seed and
// fetch are the ones actions/checkout runs on a workspace it keeps (detached check, clean, reset).
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { rendered, bash, tmp, hasCmd } from "./helpers.mjs";

const ON = rendered("two-tenant-mac.json");
const OFF = rendered("dedicated-mac.json");

const PRELUDE = `
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
HA_BANNER=test; HA_GIT_CACHE=1; HA_GIT_CACHE_DIR="$D/cache/git"; HA_WORK_DIR="$D/work"
SERVER=https://git.example; SLUG=example-org/app; WS="$D/work/app/app"; CACHE="$HA_GIT_CACHE_DIR/git.example/example-org/app.git"
git init -q --bare "$D/origin.git"; git -c init.defaultBranch=main init -q "$D/src"
commit() { (cd "$D/src" && echo "$1" > "f$1.txt" && git add . && git commit -q -m "c$1" && git push -q "$D/origin.git" HEAD:refs/heads/main); }
plain_checkout() { mkdir -p "$WS" && git -C "$WS" -c init.defaultBranch=main init -q && git -C "$WS" remote add origin "$SERVER/$SLUG"; }
job_fetch() { git -C "$WS" fetch -q "$@" "file://$D/origin.git" '+refs/heads/*:refs/remotes/origin/*'; }
own_objects() { git -C "$WS" count-objects -v | awk '/^count:|^in-pack:/ { n += $2 } END { print n + 0 }'; }
wipe() { rm -rf "$D/work/app"; }
`;
const run = (code) => {
  const d = tmp("homeactions-git-");
  const r = bash(`D="${d}"\n${PRELUDE}\n${code}`, { lib: ON.file("host/hooks/lib.sh") });
  return { ...r, d };
};

describe("git object cache", { skip: !hasCmd("git") && "git is not installed" }, () => {
  test("the rendered conf turns it on only when the profile asks", () => {
    assert.match(ON.text("host/conf/tenant.conf"), /^HA_GIT_CACHE=1$/m);
    assert.match(ON.text("host/conf/tenant.conf"), new RegExp(`^HA_GIT_CACHE_DIR="${ON.derived.cacheDir}/git"$`, "m"));
    assert.match(OFF.text("host/conf/tenant.conf"), /^HA_GIT_CACHE=0$/m);
  });

  test("the first job fills it; the next job's fetch downloads only the new commit, and its checkout is whole", () => {
    const r = run(`
      set -e
      commit 1; commit 2
      echo "seed-before:[$(git_cache_seed "$WS" "$SERVER" "$SLUG")]"
      plain_checkout; job_fetch
      echo "store:[$(git_cache_store "$WS" "$SERVER" "$SLUG")]"
      wipe; commit 3
      echo "seed:[$(git_cache_seed "$WS" "$SERVER" "$SLUG")]"
      echo "url:[$(git -C "$WS" config --local --get remote.origin.url)]"
      echo "head:[$(git -C "$WS" rev-parse --symbolic-full-name --verify --quiet HEAD)]"
      git -C "$WS" clean -ffdx; git -C "$WS" reset -q --hard HEAD
      before="$(own_objects)"; job_fetch; echo "fetched:[$(( $(own_objects) - before ))]"
      git -C "$WS" checkout -q --force -B main refs/remotes/origin/main
      echo "files:[$(cd "$WS" && ls | tr '\\n' ' ')]"
      git -C "$WS" fsck --connectivity-only >/dev/null 2>&1 && echo "fsck:[ok]"
      echo "store2:[$(git_cache_store "$WS" "$SERVER" "$SLUG")]"
      [ "$(git -C "$CACHE" rev-parse refs/remotes/origin/main)" = "$(git -C "$D/origin.git" rev-parse refs/heads/main)" ] && echo "cache:[current]"
    `);
    assert.equal(r.status, 0, r.out);
    for (const line of ["seed-before:[]", "store:[stored]", "seed:[seeded]", "url:[https://git.example/example-org/app]", "head:[HEAD]", "fetched:[3]", "files:[f1.txt f2.txt f3.txt ]", "fsck:[ok]", "store2:[stored]", "cache:[current]"]) {
      assert.ok(r.stdout.includes(`${line}\n`), `${line} missing from:\n${r.out}`);
    }
  });

  test("a shallow clone, a partial clone and a clone of another remote are never copied into it", () => {
    const r = run(`
      commit 1; commit 2
      plain_checkout; job_fetch --depth=1
      echo "shallow:[$(git_cache_store "$WS" "$SERVER" "$SLUG")]"
      wipe; plain_checkout; job_fetch; git -C "$WS" config remote.origin.promisor true
      echo "partial:[$(git_cache_store "$WS" "$SERVER" "$SLUG")]"
      wipe; plain_checkout; job_fetch
      echo "other:[$(git_cache_store "$WS" "$SERVER" example-org/other)]"
      [ -e "$HA_GIT_CACHE_DIR" ] || echo "cache:[absent]"
    `);
    assert.equal(r.status, 0, r.out);
    assert.equal(r.stdout, "shallow:[]\npartial:[]\nother:[]\ncache:[absent]\n", r.out);
  });

  test("a cache that fails its check is deleted, and the workspace is left for a plain checkout", () => {
    const r = run(`
      commit 1; plain_checkout; job_fetch; git_cache_store "$WS" "$SERVER" "$SLUG" >/dev/null; wipe
      rm -rf "$CACHE"/objects/[0-9a-f][0-9a-f] "$CACHE"/objects/pack
      out="$(git_cache_seed "$WS" "$SERVER" "$SLUG")"
      echo "seed:[$(printf '%s\\n' "$out" | grep -v '^::warning::')]"
      printf '%s\\n' "$out" | grep -c 'failed its check; deleted'
      [ -e "$CACHE" ] || echo "cache:[deleted]"; [ -e "$WS/.git" ] || echo "ws:[plain]"
    `);
    assert.equal(r.status, 0, r.out);
    assert.equal(r.stdout, "seed:[]\n1\ncache:[deleted]\nws:[plain]\n", r.out);
  });

  test("never seeds over files, outside the work directory, or when it is off; odd remotes get no path", () => {
    const r = run(`
      commit 1; plain_checkout; job_fetch; git_cache_store "$WS" "$SERVER" "$SLUG" >/dev/null; wipe
      mkdir -p "$WS" && touch "$WS/leftover"; echo "files:[$(git_cache_seed "$WS" "$SERVER" "$SLUG")]"; wipe
      echo "outside:[$(git_cache_seed "$D/elsewhere/app" "$SERVER" "$SLUG")]"; [ -e "$D/elsewhere" ] || echo "outside:[untouched]"
      echo "off:[$(HA_GIT_CACHE=0; git_cache_seed "$WS" "$SERVER" "$SLUG"; git_cache_store "$WS" "$SERVER" "$SLUG")]"
      for remote in "https://git.example:8443 a/b" "https://git.example a" "https://git.example a/b/c" "https://git.example ../b" "https://git.example a/.git" "https://.. a/b" " a/b"; do
        set -- $remote; git_cache_path "$1" "\${2:-}" && echo "PATH GIVEN for $remote"
      done
      git_cache_path https://git.example/ example-org/my.app_2
    `);
    assert.equal(r.stdout, `files:[]\noutside:[]\noutside:[untouched]\noff:[]\n${r.d}/cache/git/git.example/example-org/my.app_2.git\n`, r.out);
  });
});
