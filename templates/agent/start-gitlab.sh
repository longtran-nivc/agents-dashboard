#!/usr/bin/env bash
# Mission Control agent start script for GitLab repositories (template). The orchestrator uses it when the repository
# has no scripts/agent/start.sh of its own; copy it there to change it. It runs in your main checkout as
# `start-gitlab.sh <issue>` before an agent starts on that issue.
#
# It claims the issue for one agent, creates a git worktree on a fresh branch from the default branch, and
# prints where that is (MC_DIR / MC_BRANCH / MC_AGENT lines, which the orchestrator reads).
#
# Settings (environment, all optional):
#   MC_WORKTREES      folder for worktrees (default: ../<repo>-worktrees next to this checkout)
#   MC_MAX_WORKTREES  most agent worktrees at once (default 9; keep agents.maxWorktrees the same)
#   MC_AGENT_PREFIX   agent name prefix (default: this machine's short host name)
#   MC_PROJECT        the GitLab project, group/project (default: read from the origin remote; the orchestrator sets it)
#
# Requires: git, glab (signed in), node (to read glab's JSON), and an issue number.
set -euo pipefail

n="${1:?usage: start-gitlab.sh <issue-number>}"
root="$(git rev-parse --show-toplevel)"
name="$(basename "$root")"
wt_root="${MC_WORKTREES:-$(dirname "$root")/${name}-worktrees}"
max="${MC_MAX_WORKTREES:-9}"
prefix="${MC_AGENT_PREFIX:-$(hostname -s 2>/dev/null || echo agent)}"

# The project, named explicitly: glab's own guess picks among the checkout's remotes and can land on another project
# (a mirror, an old home of the repo).
origin="$(git -C "$root" remote get-url origin)"
case "$origin" in
  *://*) host="${origin#*://}"; host="${host#*@}"; path="${host#*/}"; host="${host%%/*}"; host="${host%%:*}" ;;
  *:*) host="${origin%%:*}"; host="${host#*@}"; path="${origin#*:}" ;;
  *) echo "Can't read the origin remote: ${origin}"; exit 5 ;;
esac
project="${MC_PROJECT:-${path%.git}}"
api_root="projects/$(printf '%s' "$project" | sed 's#/#%2F#g')"
gl() { glab api --hostname "$host" "$@"; }
repo_flag=(-R "https://${host}/${project}")

# Evaluate a JavaScript expression over the JSON on stdin (bound to v), and print the result.
json() { node -e 'let d="";process.stdin.on("data",(c)=>d+=c).on("end",()=>{const r=new Function("v","return ("+process.argv[1]+")")(JSON.parse(d||"null"));process.stdout.write(r==null?"":String(r));});' "$1"; }

base="$(gl "$api_root" | json 'v.default_branch')"
title="$(gl "${api_root}/issues/${n}" | json 'v.title')"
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

# One claim per issue, across machines: the oldest "agent-claim:" note wins. A claim this machine made on an
# earlier try (one that stopped before the agent started) still counts as ours.
first_claim() {
  gl "${api_root}/issues/${n}/notes?sort=asc&order_by=created_at&per_page=100" \
    | json 'v.filter((x) => !x.system && x.body.startsWith("agent-claim:")).map((x) => x.body)[0] ?? ""'
}
first="$(first_claim)"
if [ -z "$first" ]; then
  glab issue note "$n" "${repo_flag[@]}" -m "agent-claim: ${prefix} $(date -u +%Y-%m-%dT%H:%M:%SZ) $$" >/dev/null
  first="$(first_claim)"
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
while [ "$(gl "${api_root}/issues?state=opened&labels=agent:${prefix}-${slot}&per_page=1" | json 'v.length')" != "0" ]; do
  slot=$((slot + 1)); [ "$slot" -gt "$max" ] && break
done
agent="${prefix}-${slot}"

# Name the agent and mark the issue in progress (the orchestrator reads "no assignee and no status:in-progress" as
# released by the agent). GitLab creates a label the first time an issue gets it.
me="$(gl user | json 'v.username')"
glab issue update "$n" "${repo_flag[@]}" --label "agent:${agent},status:in-progress" --assignee "+${me}" >/dev/null

# The worktree belongs to this issue (the orchestrator finds stale agent worktrees by this file).
echo "$n" > "${dir}/.agent-issue"
exclude="$(git -C "$root" rev-parse --git-common-dir)/info/exclude"
grep -qx '.agent-issue' "$exclude" 2>/dev/null || echo '.agent-issue' >> "$exclude"

echo "Claimed #${n} for ${agent}."
echo "MC_DIR=${dir}"
echo "MC_BRANCH=${branch}"
echo "MC_AGENT=${agent}"
