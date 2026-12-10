# Mission Control on GitLab

Mission Control runs on GitLab repositories as well as GitHub ones: the dashboard, Send to Claude, the orchestrator,
the three fresh reviewers, fix rounds, the decision log, the repair queue and auto-merge all work the same way. Name a
GitLab project as `gitlab:group/project` (subgroups allowed, such as `gitlab:acme/platform/shop`); a plain `owner/name`
is still a GitHub repository.

## Dashboard

```bash
# .env (never commit it)
MC_REPOS=gitlab:acme/shop,acme/web        # GitLab and GitHub repositories can sit side by side
MC_BIND=127.0.0.1                         # on your own machine: keep the server off the network
# GITLAB_TOKEN=                           # optional: see below
# GITLAB_URL=https://gitlab.example.org   # self-managed GitLab (default https://gitlab.com)
```

The server reaches GitLab in one of two ways:

- **On your own machine:** leave `GITLAB_TOKEN` unset and sign in once with `glab auth login`. The server calls
  `glab api`, so no token is copied anywhere.
- **On a server (AWS, a VM):** set `GITLAB_TOKEN` to a personal, group or project access token with the `api` scope
  and at least the Reporter role on the project (`read_api` is enough without Send to Claude). Replies sent from the
  dashboard are posted as that token's user and count as the maintainer's decisions, so a group or project token's
  bot user is fine. The server never follows redirects with the token.

The dashboard's repository routes take `group/project`, so a project in a subgroup (`a/b/c`) can be served by the
orchestrator but not yet shown in the dashboard.

The config file is `.gitlab/control-center.json` on the default branch (`.github/control-center.json` is read too).
Its format is the same as on GitHub; see [CONFIG.md](CONFIG.md) and [AGENTS.md](AGENTS.md).

## Orchestrator

```bash
glab auth login                    # once, as the account agents post as
npm run orchestrator -- --repo gitlab:acme/shop --checkout ~/code/shop
```

Without `--repo`, the orchestrator reads the checkout's `origin` remote and picks GitHub or GitLab from it (any host
with "gitlab" in its name counts as GitLab). It talks to GitLab only through `glab`, signed in as you. When the
repository has no `scripts/agent/start.sh`, agents start from
[`templates/agent/start-gitlab.sh`](../templates/agent/start-gitlab.sh), which needs `glab` and `node`.

Allow agents the `glab` commands they need in `agents.claudeArgs`, for example:

```json
"claudeArgs": ["--permission-mode", "acceptEdits",
  "--allowedTools", "Bash(git:*)", "Bash(glab issue view:*)", "Bash(glab issue note:*)", "Bash(glab mr create:*)",
  "Bash(glab mr view:*)", "Bash(glab mr note:*)", "Bash(glab ci get:*)", "Bash(glab ci trace:*)", "Bash(make test:*)",
  "--disallowedTools", "Bash(git push --force:*)", "Bash(git push -f:*)", "Bash(glab mr merge:*)", "Bash(glab api:*)"]
```

Reviewers get read-only `glab mr view`, `glab mr diff`, `glab issue view` and `glab ci get` on GitLab, and can't merge,
approve or comment.

## What differs from GitHub

| On GitHub | On GitLab |
|---|---|
| Pull request `#12` | Merge request `!12`; comments the orchestrator writes say "MR !12" so GitLab links them |
| Issue numbers | The project's issue number (iid), as GitLab shows it |
| "Blocked by" dependencies | Linked issues of type "is blocked by" (GitLab Premium). On Free, nothing blocks: queue issues in the order you want, or use `next:N` |
| Sub-issues and parent issue | Not read: an issue never waits on children |
| Required status checks | GitLab has none per check: every job that isn't `allow_failure` counts |
| Check runs | Pipeline jobs on the commit. A retried job replaces its failure; a manual job that never ran counts as skipped |
| No CI | A project without `.gitlab-ci.yml` gets one passing "no CI configured" check, so issues don't wait for a pipeline that never comes |
| Re-run failed jobs | Retries the commit's failed pipelines once |
| Update branch (merge the base in) | GitLab's API can only rebase, so the orchestrator merges the target branch into the MR branch with git in a worktree of its own and pushes. Never a rebase or a force push; a head that moved, a conflict or a fork MR is left alone |
| "Only behind" | The MR lacks commits on its target and has no conflict (GitLab's diverged-commit count, or `need_rebase`). Auto-merge waits for it, and branch sync merges the target in |
| Merge | `PUT /merge_requests/:iid/merge` pinned to the reviewed head, with the project's merge method |
| Size of a change | The list API has no line counts, so the dashboard's size metric is 0 for merge requests |

Labels (`mc:queued`, `agent-state:*`, `review:*:*`, `next:N` …) are plain project labels, so GitLab Free is enough;
scoped labels are not used.
