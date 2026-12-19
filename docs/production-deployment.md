> Historical v1 reference. Use the [v2 release guide](v2-release.md) and [current API](v2-api.md) for the active application.

# Queue Flow production deployment

This guide covers the first **Amplify Hosting** release with an Amplify Gen 2
backend. Saving the connected app and starting a build can create billable
resources. Complete the account and source checks before authorizing a build.

## Amplify Console settings

| Setting | Production value |
| --- | --- |
| Account and region | Approved production account, Asia Pacific (Mumbai), `ap-south-1` |
| Source | Connect the Queue Flow GitHub repository and select the reviewed `main` branch |
| App | New Amplify Hosting app with full-stack Gen 2 deployment and a static Vite frontend |
| App root | Repository root containing `package.json`, `amplify.yml` and `amplify/backend.ts`. Leave monorepo mode off |
| Backend | A new branch backend for this app ID and `main`. Leave existing-backend reuse off |
| Build settings | Use the checked-in [amplify.yml](../amplify.yml), Amazon Linux 2023 standard image, Node.js 24 via nvm |
| Artifacts | `dist` with all files. Cache only the npm download directory |
| Branch controls | Set `main` as production. Disable branch autodetection and PR previews for this app. Enable continuous deployment only when every approved merge to `main` should deploy |
| Domain | Map only `queueflow.happycloud.work` to `main` with Amplify-managed HTTPS |

1. Confirm the intended account and [Mumbai region](https://docs.aws.amazon.com/general/latest/gr/amplify.html).
   Record the approved source revision. Protect `main` and review changes to
   the build specification, dependencies and backend before release.
2. Connect GitHub with access to this repository. Use a dedicated
   [Amplify service role](https://docs.aws.amazon.com/amplify/latest/userguide/amplify-service-role.html).
   Let the console create it or have the AWS administrator verify the
   [Gen 2 deployment permissions](https://docs.amplify.aws/react/reference/iam-policy/),
   including `AmplifyBackendDeployFullAccess` and the account's CDK bootstrap
   roles in Mumbai. Resolve trust or bootstrap errors with the administrator.
   Never enter personal AWS access keys in build settings.
3. Verify the branch's build configuration against the table. Remove stale
   console build overrides, sandbox configuration and branch-specific URL
   overrides. Confirm a fresh backend will be provisioned before the first build.

## Environment and build sequence

| Variable | Source and use |
| --- | --- |
| `AWS_APP_ID` | Hosting supplies the connected app ID for the deployment |
| `AWS_BRANCH` | Hosting supplies `main`. CDK selects the production stage and exact browser origin at synthesis |
| `AWS_BRANCH_ARN` | Hosting supplies the branch ARN. The build checks its region before deployment |
| `QUEUE_ALLOWED_ORIGIN` | CDK supplies the matching origin to the queue, customer and staff Lambdas |
| `QUEUE_TABLE`, `TICKET_TABLE`, `WAITING_TABLE` | CDK sets the appropriate table references on each Lambda |

**No user-defined Console variables or frontend secrets are required.**
Keep [Hosting's built-in variables](https://docs.aws.amazon.com/amplify/hosting/userguide/environment-variables.html)
under Hosting's control. Leave region, profile and credential overrides unset.
Anything exposed through Vite's `VITE_` variables is public. Keep local environment
files, AWS profiles, private keys and generated outputs out of source control.

1. Hosting checks the target before running the backend phase. A single
   `npm ci --include=dev` installs the shared locked dependencies, including
   CDK, TypeScript and Vite. Backend type checks and offline tests run first.
2. The [Gen 2 pipeline command](https://docs.amplify.aws/react/reference/cli-commands/)
   `npx ampx pipeline-deploy --branch "$AWS_BRANCH" --app-id "$AWS_APP_ID"`
   provisions the branch backend and generates root `amplify_outputs.json`.
   Do not run a sandbox command in Hosting or upload a developer's outputs.
3. If the root file is absent or empty in the frontend workspace, the
   [output preparation script](../scripts/prepare-amplify-outputs.mjs) runs
   `npx ampx generate outputs` for the same app ID and branch before the build.
   This reads the existing branch backend. It cannot provision a missing one.
   `npm run build` runs the same check immediately before TypeScript, including
   when invoked directly. It validates the Cognito region, pool and client and
   the HTTPS Mumbai API endpoint with its `/prod/` stage. Only `dist` is published.
4. [main.tsx](../src/main.tsx) configures Amplify from the generated file.
   [apiConfig.ts](../src/services/apiConfig.ts) reads `custom.apiUrl` including
   the stage. Rebuild the branch after API or auth changes to refresh the bundle.

### If the build cannot resolve amplify_outputs.json

Check the failed job's commit and working directory. The repository root must
contain `amplify.yml`, `package.json`, `amplify/backend.ts` and `src/`. Look for
the dependency install, successful `pipeline-deploy` and the message
`Verified root amplify_outputs.json before TypeScript compilation.` in order.
If the install or deployment is absent, check the connected branch, app root
and full-stack build settings. If retrieval fails, verify that this app's
`main` backend exists and the service role can read its outputs. Keep the
file ignored by Git and avoid printing its contents. Local builds use the
existing sandbox file with `AWS_APP_ID` and `AWS_BRANCH` unset.

## Infrastructure and access

The branch gets its own Cognito pool and app client, REST API, functions,
three DynamoDB tables and private S3 bucket. The CDK identifiers and Amplify
function names are logical names. Physical names are generated. The production
REST API has a distinct display name and leaves the regional API Gateway
CloudWatch role alone. The `Staff` group is scoped to its own pool.
No users, permissions, queues, tickets or files migrate from a sandbox.

After the first successful deployment, compare the new stack's resource IDs
with the sandbox inventory privately. Stop if any persistent resource is shared
or a proposed change would replace one. Leave local sandbox settings and
watchers independent of Hosting. For local sandbox builds leave `AWS_BRANCH`
unset, even when working from a local checkout of `main`.

Authentication uses email sign-in through Amplify Authenticator. The production
app client uses [SDK-only sign-in](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-cognito-userpoolclient.html)
and removes CDK's example OAuth callback. There is no hosted UI or federated
login. No callback or logout URLs are required. Create and verify approved production users, then
follow the [Staff assignment steps](../README.md#assign-an-approved-staff-test-user)
in the new pool. Have users sign out and back in after a group change.

## DNS, HTTPS and routing

In **Hosting → Custom domains**, add `happycloud.work`. Map the `queueflow`
subdomain to `main`. Remove any proposed apex or `www` mappings from this
association, leaving unrelated DNS records intact. Review existing records
before cutover. For Route 53, review the proposed records. For
[external DNS](https://docs.aws.amazon.com/amplify/hosting/userguide/to-add-a-custom-domain-managed-by-a-third-party-dns-provider.html),
publish the exact certificate-validation and traffic records shown by Amplify.
Keep validation records for renewal. Wait for domain availability and verify
the certificate at `https://queueflow.happycloud.work`.

The app uses in-page tabs at `/` with no history-based routes. No SPA rewrite
is currently required. If client-side paths are added, use **Hosting → Rewrites
and redirects** to add a [200 SPA rewrite](https://docs.aws.amazon.com/amplify/hosting/userguide/redirect-rewrite-examples.html)
from `</^[^.]+$/>` to `/index.html` for extensionless paths, after any specific
rules. Verify direct loads and preserve JS, CSS, image and JSON responses.
The API uses its own generated URL and needs no Hosting proxy rule.

## Verify after deployment

- Open the custom HTTPS domain. The default Amplify hostname can serve
  static files but is outside the production API's CORS policy. Check that
  scripts and styles load, reloading works and the API URL ends in `/prod/`.
- In browser Network tools, verify anonymous OPTIONS succeeds for GET, POST
  and PATCH with Authorization and Content-Type. Check the exact
  `Access-Control-Allow-Origin` on preflight, success, a missing-token 401
  and a customer attempting a Staff action (403). Check that an unapproved
  origin receives no matching permission. The sandbox keeps
  `http://localhost:5173` and `/dev/`. CORS complements Cognito authorization.
- Use separate approved Staff and ordinary test sessions. In a uniquely named
  smoke queue, join, pause, call and complete. Verify automatic updates, an
  empty counter and a successful rejoin after reopening. Cancel the test
  ticket, leave the test queue empty and paused, and remove temporary grants.
  Never operate on a real customer's ticket.
- Review Hosting and CloudFormation results, API error rates and Lambda
  failures. Confirm production backups, alarms and cost alerts with the AWS
  owner. Keep tokens, raw headers and customer details out of release notes.

## Failure and rollback

Pause automatic deployments if a release fails. Check the backend stack first
because it may have deployed before a frontend failure. For a frontend-only
regression, restore the previous compatible Hosting build. For a backend
regression, review the last known good, schema-compatible revision and deploy
it through the same app and branch after CloudFormation settles. Recheck
generated outputs, auth and the smoke flow. If rollback would replace a pool,
table or bucket, stop and involve the AWS owner. Preserve both environments
and their data. Never delete a sandbox or production stack to roll back code.
