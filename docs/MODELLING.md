# Modelling GitHub issues for Mission Control

Mission Control reads plain GitHub data, so there is nothing to install in the repo. Following these conventions makes every issue land in the right cluster, with the right colour, links and stats. Each rule is optional; anything you skip falls back to a default.

| In GitHub | Convention | Shows up as | If missing |
|---|---|---|---|
| Issue | One issue per feature or requirement a person can finish in roughly 1 to 10 days. Split bigger work into sub-issues. | One node | n/a |
| Title | Optional ID prefix: `PAY-3: Routing rules engine`. Set `key.pattern` once in the config. | Node key and label | Key is `#123` |
| Body | First paragraph is the spec or user story. Add acceptance criteria below. End with `Related: #141, PAY-4`. | Inspector text, plus links between nodes | "No description", no links |
| Labels | `prefix:value`, one value per prefix: `module:payments`, `type:bug`, `priority:P0` | Group-by perspectives, filters, node size (priority) | Grouped under "none" |
| Milestone | One per release or phase: `M1 · Payments core`, `v2.4` | Milestone perspective and progress bars | "No milestone" |
| Assignee | The first assignee is the owner. Put reviewers on the PR, not the issue. | Assignee perspective, live feed | "Unassigned" |
| Status | Either let it be derived (assigned = in progress, open PR = review, merged = done) or use a GitHub Projects v2 single-select field called `Status`. | Node colour and Status perspective | Backlog |
| Linked PR | Put `Closes #123` in the PR description, or link it from the issue's Development panel. | PR link (opens on GitHub), lines of code, review state, checks | No PR data |
| Sub-issues | Use GitHub sub-issues for task breakdown under a feature issue | Links to the parent node | No hierarchy |
| CI artifacts | Upload `junit.xml` and a `cloc --json` report on each PR (planned) | Test counts, failing-test ring | PR additions used for size |

## Recommended labels

```bash
# where the work lives (becomes the primary group)
gh label create "module:payments"      --color 38C6FF
gh label create "module:subscriptions" --color 38C6FF
# what kind of work
gh label create "type:feature" --color 47E0A0
gh label create "type:bug"     --color FF5C7A
gh label create "type:chore"   --color 7D8DB0
# how urgent (order is set in the config)
gh label create "priority:P0" --color FFB547
gh label create "priority:P1" --color FFD58A
gh label create "priority:P2" --color C9D3E6
```

Label colours only matter on GitHub; Mission Control colours nodes by status.

## Example issue

```
Title:     PAY-3: Routing rules engine
Labels:    module:payments  type:feature  priority:P0
Milestone: M1 · Payments core
Assignee:  @khoa

Route by amount, currency, BIN/issuer, country, product, campaign, MID load
and rolling approval rate. Weighted load balancing. Rules ordered and testable.

### Acceptance criteria
- [ ] Rule change is versioned and can be rolled back
- [ ] Decision log searchable in under 2 s

Related: PAY-2, PAY-5, PAY-6
```

An issue template that follows this model is in `.github/ISSUE_TEMPLATE/feature.yml`.

## Pull requests

- Branch: `<assignee>/<key>-short-name`, e.g. `khoa/pay-3-routing-rules`
- PR description starts with `Closes #103` so GitHub links it and closes the issue on merge
- One PR per issue where possible. If a PR covers several issues, add a `Closes` line for each
- Draft PRs count as in progress; ready-for-review PRs count as in review

## Do and don't

- Do keep one value per label prefix. With two `module:` labels the node goes in the first one only.
- Do close duplicates as "not planned". They are hidden, not counted as done.
- Don't use a status label if you use a Projects board. Pick one source of truth in the config.
