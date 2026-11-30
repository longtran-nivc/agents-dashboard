# AGENT.md: set up Mission Control for a user

You are an AI coding agent. The user wants Mission Control running on their GitHub repository, and probably wants to
hand backlog issues to Claude Code agents. Follow these steps in order. Do the work yourself where you can; stop and
ask the user only where a step says so.

## Rules for you

- **Secrets.** Never print, log, commit or paste tokens or passwords. Ask the user to put them into files or
  secret stores themselves when you can't avoid handling them, and never echo them back. `.env` is git-ignored; keep it
  that way. Do not add secrets to command lines that end up in shell history when a file will do.
- **Ask before** anything that is hard to undo or affects other people: creating tokens, changing repository
  settings, labels or branch rules, pushing commits to the user's repository, deploying, or creating cloud
  resources. Say exactly what you will do and wait for a yes.
- **Verify every step** with the check given, and report what you did, what you checked, and what is left.
- Read [README.md](README.md) for the overview and [docs/AGENTS.md](docs/AGENTS.md) for every agent setting.

## 0. Gather what you need

Ask the user for:

1. The repository, as `owner/name`, and where its local checkout is (or where to clone it).
2. Whether they want **agents** (Send to Claude) or only the dashboard.
3. Where agents will run (this machine, or another machine or VM you can reach).
4. Optionally, the name agents should use for them (`ownerName`, default "the maintainer").

Check prerequisites here and report anything missing:

```bash
node -v        # must be 20 or newer
git --version
gh --version && gh auth status          # needed for agents
claude --version                         # needed for agents
```

## 1. Install and try the demo

```bash
npm install
npm test
npm run demo          # leave it running; open http://localhost:5173
```

Check: `curl -s localhost:8787/api/repos` returns `"demo":true`. Tell the user the demo is up; stop it (Ctrl-C)
before the next step.

## 2. GitHub token for the web app (the user does this)

Ask the user to create a **fine-grained personal access token** at GitHub → Settings → Developer settings →
Personal access tokens → Fine-grained tokens:

- Resource owner: the organisation or user that owns the repository. Repository access: only the repositories
  they will connect.
- Repository permissions: **Issues: Read and write**, **Pull requests: Read-only**, **Metadata: Read-only**.
- If they use a GitHub Projects board for status: organisation permission **Projects: Read-only**.
- If the organisation requires approval for fine-grained tokens, an organisation owner must approve it.

Then have them create `.env` from the example and paste the token in themselves:

```bash
cp .env.example .env     # the user sets GITHUB_TOKEN=… and MC_REPOS=owner/name in this file
```

Check without printing the token:

```bash
set -a; . ./.env; set +a
curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $GITHUB_TOKEN" "https://api.github.com/repos/$MC_REPOS"
```

`200` means the token can read the repository; `404` means it can't see it (wrong owner, not selected, or awaiting
approval).

## 3. Run Mission Control on the repository

```bash
npm run dev
```

Check: `curl -s localhost:8787/api/repos` lists the repository and `curl -s localhost:8787/api/repos/OWNER/NAME`
returns JSON with `issues`. Ask the user to open http://localhost:5173.

Then create a config for the repository:

1. Get a suggested config: `curl -s localhost:8787/api/detect/OWNER/NAME` (or the **Connect repo → Detect** button).
2. Adjust it with the user ([docs/CONFIG.md](docs/CONFIG.md)): statuses, the module label prefix as `primary`,
   priorities, milestones.
3. With the user's OK, commit it to their repository as `.github/control-center.json`. (Or keep it local in this
   app as `configs/OWNER__NAME.json`.)

If the dashboard is all they want, you're done: report and stop here (deployment is step 7).

## 4. Turn on agents in the repository

Add an `agents` block to `.github/control-center.json` in the user's repository:

```json
"agents": {
  "dispatch": true,
  "ownerName": "<the user's name, or leave this line out>",
  "maxParallel": 2,
  "start": "scripts/agent/start.sh {n}",
  "claudeArgs": ["--permission-mode", "acceptEdits", "--allowedTools", "Bash(git:*)", "Bash(gh:*)"]
}
```

- Add to `--allowedTools` every command an agent needs to install, build, lint and test **this** repository (look at
  its package scripts, Makefile or CI workflow, e.g. `Bash(npm:*)`, `Bash(pnpm:*)`, `Bash(make:*)`, `Bash(pytest:*)`).
  Unattended agents can't ask for permission; anything not allowed is refused.
- Copy the start script into the user's repository and make it executable:

  ```bash
  mkdir -p <checkout>/scripts/agent
  cp templates/agent/start.sh <checkout>/scripts/agent/start.sh
  chmod +x <checkout>/scripts/agent/start.sh
  ```

- If the repository has no `CLAUDE.md` (or `AGENTS.md`), offer to write a short one: how to install, build, test and
  lint, and the project's conventions. Agents and reviewers read it.
- Optionally configure `reviewers` with the documents each reviewer should treat as the truth
  ([docs/AGENTS.md](docs/AGENTS.md)).

Commit these files on a branch and open a PR in the user's repository, or push to the default branch, **only with
the user's OK**. The orchestrator reads the config from the default branch, so it must be merged before agents start.

Check: after the merge, Mission Control (restart `npm run dev`) shows **Send to Claude** in the Inspector for a
backlog issue.

## 5. Prepare the agent host

On the machine where agents will run:

1. `gh auth login` (the user signs in; agents act with this account). Check: `gh auth status`.
2. Claude Code installed and signed in (`claude`, then `/login`; a Claude subscription or `ANTHROPIC_API_KEY`). Check:
   `claude -p "say ok"` prints a reply.
3. A checkout of the user's repository on its default branch, with its dependencies installed and its tests passing.
4. Trust the checkout once, interactively: `cd <checkout> && claude`, accept "trust this folder", then `/exit`.
   Without this, unattended agents have every command refused.
5. This repository (https://github.com/pestack26-dev/agents-dashboard) cloned and installed (`npm install`).

## 6. Start the orchestrator

```bash
npm run orchestrator -- --repo OWNER/NAME --checkout <checkout>
```

Check: within a minute the repository gets an issue labelled `mc:orchestrator` (the heartbeat), and Mission Control's
Orchestrator card says **online**. Keep it running with tmux, a launchd agent (macOS) or a systemd service (Linux);
offer to set one up.

First run: suggest the user sends one small, well-specified backlog issue with **Send to Claude**, then watch:
`mc:queued` → `agent:<name>` + `agent-state:working` → a PR → reviews → **ready**. Logs are in
`~/.mission-control/OWNER__NAME/logs/`. If the agent reports refused commands, add them to `claudeArgs`.

## 7. Deploy the web app (optional, ask first)

- Anywhere Node runs: `npm run build && npm start`, with `GITHUB_TOKEN`, `MC_REPOS` and **`MC_PASSWORD`** set in that
  environment. Never expose it without a password.
- AWS: follow [docs/CICD.md](docs/CICD.md) (Lambda Web Function, Secrets Manager, GitHub Actions with OIDC). This
  creates cloud resources and an IAM role: confirm each step with the user.

## Troubleshooting

| Symptom | Fix |
|---|---|
| "Repository not found, or the token cannot see it" | Token's resource owner, selected repositories, permissions, or pending approval (step 2) |
| No **Send to Claude** button | `agents.dispatch` is not `true` on the default branch's `.github/control-center.json` |
| Send to Claude fails with 403 | Token lacks **Issues: Read and write** |
| Orchestrator card says "not started" | Orchestrator not running, or `gh` not signed in on the host |
| Agent stops with refused commands | Trust the checkout (step 5.4) and add the commands to `claudeArgs` |
| "couldn't read the worktree from the start command's output" | The start script must print `MC_DIR=` and `MC_BRANCH=` lines |
| Issue stays queued | Its "blocked by" issues are still open, all slots are busy, or every worktree slot is taken |
