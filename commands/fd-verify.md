---
description: FlowDeck pipeline stage. Verify the implementation by running tests, checking regression on the plan's affected files, then review and security scan; blocks /flowdeck:fd-done on failure. Run only when continuing the pipeline after fd-execute, or when the user names /flowdeck:fd-verify.
argument-hint: [--topic=<slug>]
---

`<fd>` is this project's FlowDeck directory, the one `fd-state path` prints (`~/.fd-plan/<project>/`, or `<project>/.fd-plan/` when the storage setting is `project`).

# Verify

Run the verification pipeline for the active topic. `/flowdeck:fd-done` will not close a task until this passes.

**Input:** $ARGUMENTS — optional `--topic=<slug>` to target a topic other than the active one, and `--security=on|off` to answer the security question below without being asked.

**Asking.** Every decision in this command is asked with the `AskUserQuestion` tool, and the text layouts shown are only the fallback for when the tool is unavailable (non-interactive runs) or denied. If `AskUserQuestion` is not in your tool list but `ToolSearch` is, load it first with `ToolSearch` query `select:AskUserQuestion`. Use 2-4 short options, your recommendation first and labelled `(Recommended)`; free text arrives as "Other". A typed answer in the form shown (`Y`, `N`, `CONFIRM`, a revision) is equally valid.

Step 4 uses Claude Code's built-in `code-review` and `security-review` skills. This command never runs a substitute of its own.

**State writes.** Every change to `STATE.md` or `checkpoint.json` in this command goes through `fd-state`, which is on the Bash PATH while the plugin is enabled: `fd-state set key=value ...` (quote values that contain spaces). It validates the keys and values and renders `state.json`, `STATE.md` and `checkpoint.json` together, so do not edit those files by hand. Where a step below says to update STATE.md or merge into the checkpoint, pass the same keys, leaving out `version`, `project` and `saved_at` (it sets them); append to a list with `steps_complete+=3`. If it rejects a value, fix the value and retry. Only if the `fd-state` command is not found, say so and write the files as the step describes.

**Agent names.** Set the `description` of every `Agent` call to the agent's own name (`researcher`, `coder`, `tester`), followed by what it is working on in parentheses when one stage runs several of the same kind (`coder (fix: <failing test>)`, `coder (fix: <finding>)`). Anything else about the check or step goes in the brief.

**Models.** Before the first `Agent` call in this command, run `fd-state models <main>` once, where `<main>` is the model you are running on (for example `opus`, or your full model id). It prints `agent=model` pairs from the user's FlowDeck settings (`/config`: agent models and per-agent overrides). Pass that model as the `model` parameter of every `Agent` call to that agent. If the command fails or prints nothing, leave `model` out so the agent inherits your model.

## Pre-flight

1. `<fd>/STATE.md` must exist. If not: `No planning workspace. Run /flowdeck:fd-task first.`
2. Resolve `<topic>` from `--topic`, else from `topic` in STATE.md.
3. `steps_complete` must not be empty. If it is: `No steps completed yet. Run /flowdeck:fd-execute first.`

## Verification mode

After pre-flight, record that FlowDeck is waiting for the user:

```bash
fd-state set awaiting_user=true current_command=fd-verify current_stage=VERIFY topic=<topic>
```

Then ask how to verify `<topic>` with `AskUserQuestion` (header `验证方式`). Put the options in this order:

- `自动验证 (Recommended)` — run the automated pipeline below: tests, regression, code review, and (if chosen) the security audit.
- `人工验证` — the user verifies manually in a local or deployed environment and tells FlowDeck whether it passed. Passing records manual verification and continues to `/flowdeck:fd-done`; failing enters the fix/redevelop loop.
- `跳过测试` — skip verification directly. Do not run tests, do not ask for a reason, and do not record a skip reason. The task can continue to `/flowdeck:fd-done` without being stuck at `not_verified`.

If `AskUserQuestion` is unavailable, print:

```
请选择 "<topic>" 的验证方式：
  [1] 自动验证（推荐）— 运行自动测试、回归和代码评审
  [2] 人工验证 — 你在本地或部署环境验证后选择是否通过
  [3] 跳过测试 — 直接跳过，不运行测试、不记录原因
```

Wait for the answer:

- `自动验证` / `1` → clear the wait marker (`fd-state set awaiting_user=false`) and continue with "Before verification: two questions" and the automatic pipeline below.
- `人工验证` / `2` → follow "Manual verification" below. Do not run the automatic pipeline, Steps 1–4b, or the extra-skills step.
- `跳过测试` / `3` → follow "Skip verification" below. Do not run the automatic pipeline, Steps 1–4b, or the extra-skills step.

## Manual verification

1. Keep the waiting marker set while asking the user. If it is not already set, run `fd-state set awaiting_user=true current_command=fd-verify current_stage=VERIFY topic=<topic>`. Then ask `AskUserQuestion` with header `人工验证` and question `人工验证是否通过？`:
   - `通过` — the user finished manual verification and it passed.
   - `未通过` — the user found a problem.
   If the tool is unavailable, print `人工验证是否通过？回复 通过 或 未通过。` and wait.

2. If **通过**:

   Record the result through `fd-state` (quote values for your shell; `<topic>` is the active topic):

   ```bash
   fd-state set status=verified verified_by=manual security_check=skipped blockers='[]' awaiting_user=false accepted_risks+='Manual verification only; automated tests, regression, code review and security audit were not run' "last_action=<topic> manually verified by user — passed" "next_action=run /flowdeck:fd-done" current_command=fd-verify current_stage=complete topic=<topic>
   ```

   Then continue straight into closing the task: invoke the Skill tool with skill `flowdeck:fd-done` and carry on with that stage. `fd-done` has its own confirmations for the slop check, the commit message and the push.

3. If **未通过**:

   First record a provisional failed state (clear stale blockers; keep the gate open):

   ```bash
   fd-state set status=not_verified blockers='[]' awaiting_user=true "last_action=<topic> manual verification failed — waiting for problem description" "next_action=describe the failure, then choose fix or redevelop" current_command=fd-verify current_stage=VERIFY topic=<topic>
   ```

   Do not use `AskUserQuestion` for the problem description. Print a normal chat message:

   ```
   请描述未通过的问题、期望结果或报错，可直接在当前聊天输入框回复，支持粘贴截图。
   ```

   Then end your turn and wait for the user's next message. Do not mark the task verified and do not invoke `fd-done`.

4. When the user replies with the problem description (and optional screenshots):

   This next message continues the same `/flowdeck:fd-verify` run; do not restart the command, re-ask the verification mode, or ask the user to re-run it.

   - Read the text and inspect any attached screenshots; summarize the failure clearly.
   - Replace the provisional blockers with the failure summary (pass a valid JSON string array, quoting it safely for the shell):

     ```bash
     fd-state set status=not_verified blockers='["<failure summary>"]' awaiting_user=true "last_action=<topic> manual verification failed: <failure summary>" "next_action=fix or redevelop then re-verify" current_command=fd-verify current_stage=VERIFY topic=<topic>
     ```

   - Ask `AskUserQuestion` with header `处理方式` and question `如何处理本次人工验证失败？`:
     - `修复 (Recommended)` — fix the reported problem in the current implementation, then re-verify.
     - `重新开发` — redo the implementation from the plan and failure description, then re-verify.
     Fallback: print `选择处理方式：回复 修复 或 重新开发。` and wait.
   - If the user stops or chooses something else, keep `status=not_verified` and stop; never invoke `fd-done`.

5. If the user chooses **修复**:

   - Keep `current_command=fd-verify` and `current_stage=VERIFY`; the edit gate stays open.
   - Clear the waiting marker so the panel shows rework in progress: `fd-state set awaiting_user=false current_command=fd-verify current_stage=VERIFY topic=<topic>`.
   - Delegate the targeted fix to one foreground `Agent` with `subagent_type: flowdeck:coder` (follow the Delegation and Models rules above; run `fd-state models <main>` first). Give it the failure summary, screenshot findings, the plan path, affected files, constraints, stage rules, and tell it not to commit or push. If the cause is unclear, send it to `flowdeck:debug-specialist` first.
   - Review the coder's diff. If `topic_branch` is set, commit only the files changed by the fix with `git commit -m "fd(<topic>): manual verify fix <n>"` (never push).
   - Update `last_action` to record the fix attempt; keep `status=not_verified` until re-verified.
   - Continue with step 7.

6. If the user chooses **重新开发**:

   - Keep `current_command=fd-verify` and `current_stage=VERIFY`.
   - Clear the waiting marker so the panel shows rework in progress: `fd-state set awaiting_user=false current_command=fd-verify current_stage=VERIFY topic=<topic>`.
   - Re-read `plan.md` and treat the failure description as the redevelopment brief. If the failure requires changing requirements or plan scope, confirm the change with the user and update `plan.md` first; otherwise keep the plan as-is.
   - Delegate the redevelopment to one foreground `Agent` with `subagent_type: flowdeck:coder` (same briefing rules, including the failure summary, screenshots, plan, affected files, constraints, and not to commit or push). Ask it to re-implement the affected behavior rather than only patching a symptom.
   - Review the diff. If `topic_branch` is set, commit the changed files with `git commit -m "fd(<topic>): manual verify redevelop <n>"` (never push).
   - Update `last_action` to record the redevelopment attempt; keep `status=not_verified` until re-verified.
   - Continue with step 7.

7. **Next loop**: Tell the user to redeploy/refresh if needed, then set the waiting marker again (`fd-state set awaiting_user=true current_command=fd-verify current_stage=VERIFY topic=<topic>`) and ask `AskUserQuestion` again: `修复/重新开发已完成，请重新人工验证。人工验证是否通过？` with the same `通过` / `未通过` options. Handle the answer exactly as in steps 2–6:
   - 通过 → record manual verification and continue to `/flowdeck:fd-done`.
   - 未通过 → ask for the problem description in the normal chat input again and repeat the fix/redevelop loop.
   Never run the automatic verification pipeline in this loop.

## Skip verification

When the user chose `跳过测试`, do not run tests, do not ask for a reason or risk confirmation, and do not record a skip reason.

Record the skipped result through `fd-state`:

```bash
fd-state set status=verified verified_by='verification skipped' security_check=skipped blockers='[]' awaiting_user=false "last_action=<topic> verification skipped by user" "next_action=run /flowdeck:fd-done" current_command=fd-verify current_stage=complete topic=<topic>
```

Then continue straight into closing the task: invoke the Skill tool with skill `flowdeck:fd-done` and carry on with that stage. Do not run Steps 1–4b or the extra-skills step.

## Before verification: two questions

These two questions apply only to `自动验证`. Unless STATE.md already has `security_check` and `auto_fix` (a re-run keeps the earlier answers), ask once before running anything. `--security=on|off` and `--fix=on|off` answer them up front. Before asking, run `fd-state set awaiting_user=true`; after the user answers, run `fd-state set awaiting_user=false` before starting the automated checks.

```
Before I verify "<topic>":

1. Security audit? [Y] yes (recommended)  [N] skip
   Uses Claude Code's built-in security-review: slower and costlier than the other checks. It reviews committed work on this branch against origin/HEAD (a local ref, nothing is pushed), so uncommitted changes are not seen.
   Skipping lets the verdict be VERIFIED with nobody having checked for injection, auth gaps or leaked secrets; fd-done will say so.

2. Auto-fix? [Y] yes (recommended)  [N] report only
   If a check fails I will edit your code to fix it and re-run, up to 2 attempts, committing each fix on the topic branch if there is one. Nothing is pushed.

Reply e.g. "Y Y".
```

**Call `AskUserQuestion` now instead of printing the block above (print it only if the tool is unavailable):** one `AskUserQuestion` call with two questions, headers `Security` (`Run audit (Recommended)`, `Skip`) and `Auto-fix` (`Allow up to 2 fix attempts (Recommended)`, `Report only`); put the implications in each question's text.

Wait for the answer, then record `security_check: on|skipped` and `auto_fix: on|off` in STATE.md. Step 4 runs the security part only when `security_check` is `on`; the fix loop runs only when `auto_fix` is `on`.

## Delegation

Run Steps 1-3 in one foreground `Agent` call with `subagent_type: flowdeck:tester` so test logs stay out of this conversation. It returns only: pass/fail per check, the failing test names with the first lines of each error, coverage per affected file, and dependents the Affect section missed. You keep Step 4, the report and the verdict.

Give every delegate here its model from Models. The tester cannot see this conversation, so brief it with the topic, the path of `plan.md` (its Affect section) and the stage rules, and the Step 1-3 text. It has no edit tools. Delegation is not optional: a small or one-line change is not a reason to do the work yourself, and neither is cost. Fall back only when the `Agent` call itself returned an error, and say so. If it cannot run the suite (no runner), it says so and you report that; never pass by default.

## Step 1: Tests

Read the stage rules listed in the "FlowDeck rules" section of the session context first (testing, security, language patterns). Judge Step 4 against them.

Detect the runner from the project manifest: `npm test` or `bun test` for Node, `cargo test` for Rust, `pytest` for Python, `go test ./...` for Go. Run the full suite.

All tests must pass, with no failures and no unexplained skips.

If no runner is configured, say so explicitly and fail the check: `No test script found — cannot verify. Configure a test runner before /flowdeck:fd-done.` Never pass by default.

## Step 2: Browser tests

Only for web projects (a frontend framework in the manifest, or `public/index.html`):
- Playwright configured (`playwright.config.*` exists): run the E2E suite and include the result in the verdict.
- Web project without Playwright: note that UI behavior is unverified. Do not fail the verdict for this.
- Not a web project: skip.

## Step 3: Regression scope

Read the Affect section of `<fd>/<topic>/plan.md` and take its Affected Files list as the regression scope.

For each affected file, confirm it has test coverage. An uncovered changed file is a HIGH finding.

Find dependents the plan missed by following the blast-radius procedure in the `fd-codenav` skill, and check that the files that reference each affected file have passing tests. Log any dependent that the plan's Affect section did not list as a planning gap. If only Grep was available, say the check is text-based and does not catch dynamic imports.

If the Affect section is missing, skip this step, record that the regression scope is unknown, and mark the verdict NOT VERIFIED.

## Step 4: Review and scan

**Review.** Call the Skill tool with skill `code-review` and args `high`. Its report is an input to this step, not the end of your turn: carry on afterwards. Never pass `ultra`, `--fix` or `--comment`. Any confirmed bug or CRITICAL/HIGH finding is blocking. The review does not measure coverage: judge the 80% target for changed files from the Step 1 test results, and treat a miss as a HIGH finding.

**Security.** If `security_check` is `skipped`, do not run it: its status is **SKIPPED (by choice)**. Otherwise: `security-review` diffs `origin/HEAD...`, so it sees only committed work. It also silently receives an empty diff when there is none, and a model will then improvise a review. Guard against that:

1. Run `git rev-parse --verify origin/HEAD`. If it fails, tell the user `git remote set-head origin <default-branch>` fixes it, and ask before running anything.
2. Run `git diff --name-only origin/HEAD...`. It must list the task's changed files. If it is empty because the work is uncommitted, ask the user to commit it on the topic branch (`topic_branch` in `checkpoint.json`).
3. Only then run it in a foreground `Agent` call with `subagent_type: flowdeck:security-auditor` and this prompt: `Call the Skill tool with skill security-review. Do not review anything yourself. Return the skill's complete report verbatim, including its lists of commits and files examined.` Run in this conversation, the skill's report took over the turn and the stage stopped after it; in a subagent it comes back as a tool result and you carry straight on to Step 5 and the verdict. Check that its output names the files and commits it examined. If those sections are empty, treat the check as **NOT RUN** and discard any review that did not come from the skill's own flow.
4. Any Critical or High finding is blocking.

If the Security check was chosen but cannot run, its status is **NOT RUN** and the verdict is NOT VERIFIED. Tell the user what is missing and offer: fix the setup, or switch to skipping (set `security_check: skipped` and record the reason in STATE.md).

## Step 4b: Extra skills

**Required on every run, even when you expect nothing is configured; never skip it:** run `fd-state skills verify` and follow ${CLAUDE_PLUGIN_ROOT}/rules/extra-skills.md. Run the skills after the checks in Steps 1-4; add the report section to the Step 5 report. They do not change the verdict. Address findings: hand each one to `flowdeck:coder` as a fix step, then re-run the tests (outside the automatic fix loop).

## Step 5: Report

```
════════════════════════════════════════════════════
VERIFICATION: <topic>
════════════════════════════════════════════════════

| Check        | Status            | Details            |
|--------------|-------------------|--------------------|
| Tests        | PASS / FAIL       | N/N passed         |
| Browser E2E  | PASS / N/A        | [or: not configured] |
| Regression   | PASS / FAIL       | [uncovered files]  |
| Code review  | PASS / FAIL       | [summary]          |
| Security     | PASS / FAIL / NOT RUN / SKIPPED | [summary] |

Extra skills: Configured: <skills or none> — <ran / skipped / failed, one line each>
Verdict: VERIFIED | VERIFIED (security skipped) | NOT VERIFIED
════════════════════════════════════════════════════
```

## No-go conditions (automatic NOT VERIFIED)

These automatic no-go conditions apply only to `自动验证`. `人工验证` and `跳过测试` follow their own sections above and are explicit user choices.

- Any test failure
- A CRITICAL security finding
- A CRITICAL review finding
- An affected file with no test coverage
- The Security check was chosen and is NOT RUN (a deliberate skip is not a no-go)

## Step 6: Go or no-go

**VERIFIED** (including "security skipped"): set STATE.md `status: verified`, `last_action: <topic> verified — all checks passed`, `next_action: run /flowdeck:fd-done`. Then continue straight into closing the task: invoke the Skill tool with skill `flowdeck:fd-done` and carry on with that stage. `fd-done` has its own confirmations for the slop check, the commit message and the push, so nothing is committed or pushed without the user. On **NOT VERIFIED** do not continue: present the options below and stop.

**NOT VERIFIED:** set STATE.md `status: not_verified`, list the failures under `blockers`, and print the required fixes. Then run the fix loop below. Do not set `status: verified` on a failing run.

### Fix loop (up to 2 attempts, no prompt)

Only when `auto_fix` is `on` (otherwise go straight to the options below). The user was told at the start that code may change, and the gate is open in `VERIFY`, so fix the problems yourself rather than asking. Upstream only offers this as a manual option; the automatic loop is a deliberate addition.

Fix automatically: failing tests, confirmed review bugs and CRITICAL/HIGH findings, security Critical/High findings, and affected files with no test (write the test). Do not fix automatically, and stop the loop: no test runner, security NOT RUN, a missing Affect section, or a fix that needs a change outside `plan.md`'s scope or a new requirement.

Per attempt:
1. Fix each blocker at its root cause, test first for a bug. If the cause is not evident from the failing output, first send it to one foreground `Agent` with `subagent_type: flowdeck:debug-specialist` (read-only; it returns cause, smallest fix and the regression test). Then delegate the fix to one foreground `Agent` with `subagent_type: flowdeck:coder`, giving it the failing output, the diagnosis, the files involved and the stage rules, and tell it not to commit or push; you review its diff summary before committing.
2. If `topic_branch` is set, commit the fix: `git add` only the files you changed, `git commit -m "fd(<topic>): verify fix <n>"`. Never push.
3. Re-run Step 1 (full suite) and every check that failed. Re-run `code-review` and, if enabled, `security-review` whenever code changed, since a fix can introduce new findings.
4. Print the Step 5 table again and say what attempt this was.

If the verdict is now VERIFIED, continue as above. Stop the loop early if an attempt leaves the same failures unchanged. After the second failed attempt, or on an early stop, offer:

```
  [1] Fix issues yourself (or tell me what to try) and re-run /flowdeck:fd-verify
  [2] Stop here (no rollback is run automatically)
``` `/flowdeck:fd-done` refuses to close unless STATE.md says `verified`.

## Step 7: Checkpoint

Merge into `<fd>/checkpoint.json`:

```json
{
  "current_command": "fd-verify",
  "current_stage": "VERIFY",
  "topic": "<topic>"
}
```

On a passing verdict, set `current_stage: complete`. On a failing verdict, keep `current_stage: VERIFY`: the gate allows edits only in `EXECUTE` and `VERIFY`, so any other stage would block the fixes, and `fd-done` still refuses because `status` is `not_verified`.

## Error handling

- STATE.md missing: point to `/flowdeck:fd-task`.
- Test runner missing: report with the remedy. Do not pass.
- Partial failure during a check: do not update STATE.md. Report and stop.

## Completion

Report the verdict, per-check status and required fixes. Next step: `/flowdeck:fd-done` on pass; on fail, fix the code (edits stay open) and re-run `/flowdeck:fd-verify`.

For `人工验证`, passing records `verified_by: manual` and continues to `/flowdeck:fd-done`; failing enters the fix/redevelop loop and never closes until the user confirms a pass. For `跳过测试`, the task is recorded as `verified_by: verification skipped` and continues to `/flowdeck:fd-done` immediately.
