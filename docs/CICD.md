# CI/CD

Mission Control builds, tests and deploys itself with GitHub Actions. The pipeline is made of two **reusable
workflows** that any other repository can call, plus a CloudFormation template for the AWS side, so the same setup
works for other projects.

```
pull request ──▶ CI (typecheck, tests, build)
push to main ──▶ CI ──▶ Deploy to the Lambda Web Function (OIDC, no AWS keys) ──▶ smoke test
manual run   ──▶ same as push to main, or roll back to an older commit of main (Actions → CI/CD → Run workflow)
```

The deploy ships only commits that are on the default branch, whatever branch a manual run starts from. That
replaces `npm run deploy:aws` from a laptop, which shipped whatever branch was checked out.

**Smoke test.** The deploy sets `APP_COMMIT=<sha>` on the function, and Mission Control's public `/healthz` route
echoes it (`{"ok":true,"commit":"…"}`, no sign-in, no secrets). The job polls it for up to 3 minutes and fails
unless the new commit is the one answering. Any app can do the same: echo the `commit-env` variable on a public
route and set `smoke-expect-commit: true`.

**Rollback.** Actions → CI/CD → Run workflow, and put an older commit of `main` in `ref`. It redeploys that commit
as a new revision, with the same smoke test.

| File | What it is |
| --- | --- |
| `.github/workflows/ci.yml` | Mission Control's pipeline: calls the two reusable workflows below. |
| `.github/workflows/reusable-node-ci.yml` | Reusable CI for any Node.js project: install, then your check commands in order. |
| `.github/workflows/reusable-lambda-web-deploy.yml` | Reusable deploy to an AWS Lambda Web Function: package, `aws lambda-web deploy`, optional smoke test, endpoint in the run summary. |
| `infra/github-deploy-role.yml` | CloudFormation: the IAM role GitHub assumes to deploy one Web Function (and the GitHub OIDC provider, if the account has none yet). |

## How the deploy authenticates

There are no AWS access keys in GitHub. The deploy job asks GitHub for an OIDC token and exchanges it for a
short-lived session of the role from `infra/github-deploy-role.yml`. The role trusts only jobs from **one repository
running in one GitHub environment** (default `production`), and can only:

- read **one** Web Function and create revisions of it, and update its endpoints (it cannot create or delete
  functions, or change their resource policy);
- upload the code package to the AWS CLI's own `awscli-lambdaweb-…` bucket, under that function's prefix;
- pass that function's existing execution role to Lambda.

Add required reviewers to the `production` environment in GitHub (Settings → Environments) if deploys should wait
for an approval.

Deploys never run on pull requests, run one at a time per function (a newer push waits), and are skipped until the
repository variable `AWS_DEPLOY_ROLE_ARN` exists, so CI works before AWS is set up.

## Setting it up (once)

Replace `YOUR_ORG`, `YOUR_REPO`, `REGION` and `ACCOUNT_ID` below with your own values.

1. **Create the deploy role** in your AWS account and Region. If the account already has the GitHub OIDC provider,
   reuse it (`CreateOidcProvider=false`); otherwise let the stack create it (`CreateOidcProvider=true`, and leave
   `ExistingOidcProviderArn` out). First check the function's execution role has the CLI's default name; if this prints an
   error, pass the real name as `ExecutionRoleName=…` below:

   ```bash
   aws iam get-role --role-name awscli-lambdaweb-mission-control --query Role.Arn --output text
   aws iam list-open-id-connect-providers   # should list …:oidc-provider/token.actions.githubusercontent.com
   ```

   Then:

   ```bash
   aws cloudformation deploy --region REGION \
     --stack-name gh-deploy-mission-control \
     --template-file infra/github-deploy-role.yml \
     --capabilities CAPABILITY_NAMED_IAM \
     --parameter-overrides GitHubOrg=YOUR_ORG GitHubRepo=YOUR_REPO FunctionName=mission-control \
       CreateOidcProvider=false \
       ExistingOidcProviderArn=arn:aws:iam::ACCOUNT_ID:oidc-provider/token.actions.githubusercontent.com \
       GitHubOwnerId=OWNER_ID GitHubRepoId=REPO_ID
   ```

   `GitHubOwnerId` and `GitHubRepoId` matter when your organisation uses GitHub's ID-based OIDC subject
   (`repo:ORG@OWNER_ID/REPO@REPO_ID:environment:production`). Without them the role trusts only the name-only
   subject and the deploy fails with "Not authorized to perform sts:AssumeRoleWithWebIdentity". Get them with `gh api repos/OWNER/REPO --jq '"\(.owner.id) \(.id)"'`.

2. **Tell GitHub the role** (its ARN is not a secret, so it's a variable):

   ```bash
   ROLE=$(aws cloudformation describe-stacks --region REGION --stack-name gh-deploy-mission-control \
     --query "Stacks[0].Outputs[?OutputKey=='RoleArn'].OutputValue" --output text)
   gh variable set AWS_DEPLOY_ROLE_ARN --repo YOUR_ORG/YOUR_REPO --body "$ROLE"
   ```

3. **Create the `production` environment** (optionally with required reviewers):

   ```bash
   gh api -X PUT repos/YOUR_ORG/YOUR_REPO/environments/production
   ```

The next push to `main` deploys. The run summary shows the commit and the endpoint URL.

Secrets the app needs at runtime (the GitHub token, the site password) stay in Secrets Manager
(`mission-control/app`); the pipeline never sees them.

## Using it in another project

1. Call the reusable workflows from that repository's `.github/workflows/ci.yml`:

   ```yaml
   name: CI/CD
   on:
     push: { branches: [main] }
     pull_request:
     workflow_dispatch:
   permissions:
     contents: read
   jobs:
     ci:
       uses: pestack26-dev/agents-dashboard/.github/workflows/reusable-node-ci.yml@main
       with:
         node-version: '22'
         checks: |
           npm run lint
           npm test
           npm run build
     deploy:            # leave this job out for CI only
       needs: ci
       if: github.ref == 'refs/heads/main' && github.event_name != 'pull_request' && vars.AWS_DEPLOY_ROLE_ARN != ''
       uses: pestack26-dev/agents-dashboard/.github/workflows/reusable-lambda-web-deploy.yml@main
       permissions:
         id-token: write
         contents: read
       with:
         function-name: my-app
         region: REGION
         package-command: npm run package:aws   # whatever builds the deployable directory
         code-dir: .aws-build
         smoke-path: /healthz                    # optional, a public route
         smoke-expect-commit: true               # if that route echoes APP_COMMIT
       secrets:
         role-arn: ${{ vars.AWS_DEPLOY_ROLE_ARN }}
   ```

   Pin `@main` to a tag or commit SHA if you want upgrades to be deliberate.

2. Deploy `infra/github-deploy-role.yml` once for that repository and function (set `GitHubOrg`, `GitHubRepo`,
   `FunctionName`, plus `GitHubOwnerId` and `GitHubRepoId`; reuse the account's OIDC provider with
   `CreateOidcProvider=false`), then set its
   `AWS_DEPLOY_ROLE_ARN` variable and `production` environment as above.

If your copy of this repository is private, other repositories can only call its workflows after you allow it:
Settings → Actions → General → Access → "Accessible from repositories in the … organization".

### Inputs

`reusable-node-ci.yml`: `node-version` (default 22) or `node-version-file`, `working-directory`, `install`
(default `npm ci`), `checks` (one command per line), `upload-artifact` (optional path).

`reusable-lambda-web-deploy.yml`: `function-name`, `region` (required), `environment` (default `production`, must
match the role's trust), `node-version`, `working-directory`, `install`, `package-command`, `code-dir`,
`extra-deploy-args` (passed to `aws lambda-web deploy`, e.g. `--env KEY=VALUE`), `smoke-path` (a public route;
it must answer 2xx), `smoke-expect-commit`, `commit-env` (default `APP_COMMIT`), `ref` (commit to deploy, for
rollbacks), `runs-on` (runner labels as JSON). Secret: `role-arn`. Outputs: `url`, `commit`.

Both workflows take `runs-on` (default `"ubuntu-24.04"`), so a repo with self-hosted runners can pass
`${{ vars.CI_RUNS_ON || '"ubuntu-24.04"' }}`. Third-party actions are pinned to commit SHAs.
