#!/usr/bin/env bash
# Mission Control agent start script (template). Copy it into your repository as scripts/agent/start.sh and
# make it executable. The orchestrator runs it in your main checkout as `scripts/agent/start.sh <issue>` before
# it starts an agent on that issue.
#
# It claims the issue for one agent, creates a git worktree on a fresh branch from the default branch, and
# prints where that is (MC_DIR / MC_BRANCH / MC_AGENT lines, which the orchestrator reads).
#
# Settings (environment, all optional):
#   MC_WORKTREES      folder for worktrees (default: ../<repo>-worktrees next to this checkout)
#   MC_MAX_WORKTREES  most agent worktrees at once (default 9; keep agents.maxWorktrees the same)
#   MC_AGENT_PREFIX   agent name prefix (default: this machine's short host name)
#
# Requires: git, gh (signed in), and an issue number.
set -euo pipefail

n="${1:?usage: start.sh <issue-number>}"
root="$(git rev-parse --show-toplevel)"
name="$(basename "$root")"
wt_root="${MC_WORKTREES:-$(dirname "$root")/${name}-worktrees}"
max="${MC_MAX_WORKTREES:-9}"
prefix="${MC_AGENT_PREFIX:-$(hostname -s 2>/dev/null || echo agent)}"

base="$(gh repo view --json defaultBranchRef --jq .defaultBranchRef.name)"
title="$(gh issue view "$n" --json title --jq .title)"
slug="$(printf '%s' "$title" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9]+/-/g; s/^-+|-+$//g' | cut -c1-40 | sed -E 's/-+$//')"
branch="agent/${n}-${slug:-issue}"
dir="${wt_root}/issue-${n}"

# Respect the worktree limit (the orchestrator keeps the issue queued when it sees this message). Only agent
# worktrees count: each has an .agent-issue file.
in_use=0
while IFS= read -r wt; do [ -f "$wt/.agent-issue" ] && in_use=$((in_use + 1)); done < <(git -C "$root" worktree list --porcelain | sed -n 's/^worktree //p')
if [ "$in_use" -ge "$max" ] && [ ! -d "$dir" ]; then
  echo "${max} worktrees are already running. Finish or clean one up first."
  exit 3
fi

# One claim per issue, across machines: the oldest "agent-claim:" comment wins. A claim this machine made on an
# earlier try (one that stopped before the agent started) still counts as ours.
first="$(gh api "repos/{owner}/{repo}/issues/${n}/comments" --paginate --jq '.[] | select(.body | startswith("agent-claim:")) | .body' | head -n1)"
if [ -z "$first" ]; then
  gh issue comment "$n" --body "agent-claim: ${prefix} $(date -u +%Y-%m-%dT%H:%M:%SZ) $$" >/dev/null
  first="$(gh api "repos/{owner}/{repo}/issues/${n}/comments" --paginate --jq '.[] | select(.body | startswith("agent-claim:")) | .body' | head -n1)"
fi
owner="$(printf '%s' "${first#agent-claim: }" | cut -d' ' -f1)"
if [ "$owner" != "$prefix" ]; then
  echo "Issue #${n} was claimed first by ${owner}. Pick another one."
  exit 2
fi

if git -C "$root" show-ref --verify --quiet "refs/heads/${branch}"; then
  echo "Branch ${branch} already exists here. Is another agent on this machine working on #${n}?"
  exit 4
fi

git -C "$root" fetch -q origin "$base"
mkdir -p "$wt_root"
git -C "$root" worktree add -q -b "$branch" "$dir" "origin/${base}"

# Find a free slot number for the agent's name (1..max).
slot=1
while gh issue list --label "agent:${prefix}-${slot}" --state open --json number --jq 'length' | grep -qv '^0$'; do
  slot=$((slot + 1)); [ "$slot" -gt "$max" ] && break
done
agent="${prefix}-${slot}"

gh issue edit "$n" --add-label "agent:${agent}" >/dev/null 2>&1 || {
  gh label create "agent:${agent}" --color 5319e7 --description "Mission Control agent" >/dev/null 2>&1 || true
  gh issue edit "$n" --add-label "agent:${agent}" >/dev/null
}

# Mark it in progress (the orchestrator reads "no assignee and no status:in-progress" as released by the agent).
gh issue edit "$n" --add-label "status:in-progress" --add-assignee "@me" >/dev/null 2>&1 || {
  gh label create "status:in-progress" --color 1d76db >/dev/null 2>&1 || true
  gh issue edit "$n" --add-label "status:in-progress" --add-assignee "@me" >/dev/null
}

# The worktree belongs to this issue (the orchestrator finds stale agent worktrees by this file).
echo "$n" > "${dir}/.agent-issue"
exclude="$(git -C "$root" rev-parse --git-common-dir)/info/exclude"
grep -qx '.agent-issue' "$exclude" 2>/dev/null || echo '.agent-issue' >> "$exclude"

echo "Claimed #${n} for ${agent}."
echo "MC_DIR=${dir}"
echo "MC_BRANCH=${branch}"
echo "MC_AGENT=${agent}"
