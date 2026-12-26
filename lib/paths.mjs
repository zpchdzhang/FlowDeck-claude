// Where FlowDeck keeps a project's state. The hooks and bin/fd-state must agree, so both resolve it here.
// The project is CLAUDE_PROJECT_DIR (set for hooks) or the cwd, widened to its git top level, so a `cd src`
// in Bash does not switch projects. The `storage` setting picks ~/.fd-plan/<project>/ (home) or <project>/.fd-plan/.
// shortcut: outside git, fd-state run from a subfolder still uses that subfolder; each git worktree is its own project.
// The default project directory is <basename(root)>-<first 8 hex of sha256(realpath(root))>, so two repositories or
// worktrees whose top-level folders share a name never share state.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { join, basename, dirname, resolve } from "node:path";
import { homedir } from "node:os";
import { option } from "./config.mjs";

export function projectRoot(cwd = process.cwd()) {
  const start = process.env.CLAUDE_PROJECT_DIR || cwd;
  const git = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: start, encoding: "utf8" });
  return git.status === 0 ? git.stdout.trim() : start;
}

export function canonicalRoot(root) {
  try { return realpathSync(root); } catch { return resolve(root); }
}

export function projectSlug(root = projectRoot()) {
  const canonical = canonicalRoot(root);
  const hash = createHash("sha256").update(canonical).digest("hex").slice(0, 8);
  return `${basename(canonical)}-${hash}`;
}

export function planDir(cwd, slug) {
  const root = projectRoot(cwd);
  if (option("storage", root) === "project") return join(root, ".fd-plan");
  return join(homedir(), ".fd-plan", slug ?? projectSlug(root));
}

// Main repository root for a checkout or linked worktree (handles `git worktree add` checkouts).
export function repoRoot(root = projectRoot()) {
  const canonical = canonicalRoot(root);
  const git = spawnSync("git", ["-C", canonical, "rev-parse", "--git-common-dir"], { encoding: "utf8" });
  if (git.status !== 0) return canonical;
  const common = git.stdout.trim();
  if (!common) return canonical;
  const commonDir = resolve(canonical, common);
  return basename(commonDir) === ".git" ? canonicalRoot(dirname(commonDir)) : canonicalRoot(commonDir);
}

// Normalize git remote URLs (scp-like, ssh://, https://) to <host>/<path> for project matching.
export function normalizeRemoteKey(url) {
  const raw = String(url ?? "").trim();
  if (!raw) return null;
  let host = "";
  let path = "";
  if (raw.includes("://")) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === "file:") return null;
      host = parsed.hostname;
      path = parsed.pathname;
    } catch {
      return null;
    }
  } else {
    if (raw.startsWith("/") || raw.startsWith(".") || raw.startsWith("~") || /^[A-Za-z]:[\\/]/.test(raw)) return null;
    const scp = raw.match(/^(?:[^@/\\]+@)?([^:/\\]+):(.+)$/);
    if (!scp) return null;
    host = scp[1];
    path = scp[2];
  }
  host = host.toLowerCase();
  path = path.replace(/^\/+/, "").replace(/\/+$/, "").replace(/\.git$/i, "");
  if (!host || !path) return null;
  return `${host}/${path}`;
}

export function repoRemote(root = projectRoot()) {
  const canonical = canonicalRoot(root);
  const git = spawnSync("git", ["-C", canonical, "remote", "get-url", "origin"], { encoding: "utf8" });
  const url = git.status === 0 ? git.stdout.trim() : "";
  return { url: url || null, key: normalizeRemoteKey(url) };
}

// Persisted alongside task state so a deleted worktree still maps to its project and Claude session logs.
export function projectMeta(root = projectRoot()) {
  const workspacePath = canonicalRoot(root);
  const remote = repoRemote(workspacePath);
  return {
    workspace_path: workspacePath,
    repo_root: repoRoot(workspacePath),
    repo_remote: remote.url,
    repo_remote_key: remote.key,
  };
}
