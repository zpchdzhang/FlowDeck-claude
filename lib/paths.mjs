// Where FlowDeck keeps a project's state. The hooks and bin/fd-state must agree, so both resolve it here.
// The project is CLAUDE_PROJECT_DIR (set for hooks) or the cwd, widened to its git top level, so a `cd src`
// in Bash does not switch projects. The `storage` setting picks ~/.fd-plan/<project>/ (home) or <project>/.fd-plan/.
// shortcut: outside git, fd-state run from a subfolder still uses that subfolder; each git worktree is its own project.
// The default project directory is <basename(root)>-<first 8 hex of sha256(realpath(root))>, so two repositories or
// worktrees whose top-level folders share a name never share state.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { join, basename, resolve } from "node:path";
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
