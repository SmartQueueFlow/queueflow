> Historical v1 reference. Use the [v2 release guide](v2-release.md) and [current API](v2-api.md) for the active application.

# Queue Flow staff release for shareddev

Run the offline checks on the reviewed integration revision. The AWS steps below
are for a separately approved release. They can change shared resources and incur
charges. Tiran operates the shared sandbox. Yugeesha refreshes client configuration
and tests from the second laptop.

## Offline checks

Use Node.js 24 in the repository root. With dependencies installed, run the
following commands on Windows PowerShell or macOS Terminal. In PowerShell, use
`npm.cmd` and `npx.cmd` if script execution is restricted.

```sh
npm test -- amplify/functions/concurrency.test.ts
npm test
npm run check:backend
npm run lint
```

The [race tests](../amplify/functions/concurrency.test.ts) use simulated Cognito
claims and one in-memory store for both handlers. They check the [storage
invariants](queue-storage.md) after each commit. Live IAM permissions, gateway
authorization and DynamoDB behavior still need verification.

## Deploy the reviewed backend

1. Agree on a test window. Stop any `shareddev` watcher with Ctrl+C before
   changing revisions. Use one operator and one clean checkout. Record the
   candidate and last working Git revisions, the existing shareddev root stack
   name, account, region and user pool in the team's private release notes.
2. Use your own authorized AWS profile. The examples use `queueflow`. Verify
   the account locally with `aws sts get-caller-identity --profile queueflow`
   and the configured region with `aws configure get region --profile queueflow`.
   Confirm the effective region is `eu-north-1`, including any shell overrides.
   Check the existing stack in CloudFormation. Stop on a target mismatch, an
   ongoing update or any proposed removal or replacement of persistent resources.
3. From the reviewed project root, install the locked dependencies with
   `npm ci` if needed and pass the offline checks above. Tiran runs one deployment
   with file watching disabled.

```sh
npx ampx sandbox --identifier shareddev --profile queueflow --once
```

Wait for CLI success and a completed update of the intended stack. Verify the
existing Cognito pool, Staff group and queue, ticket and waiting tables are
intact. Never start a second shared watcher or use sandbox deletion for rollback.

## Refresh both laptops

The sandbox command writes local outputs. On each laptop, regenerate them from
the same deployed root stack after deployment, rollback or API/auth changes.
Replace `SHAREDDEV_ROOT_STACK` with the exact CloudFormation name of the
shareddev root stack. The nested storage and API stacks have separate names.

```sh
npx ampx generate outputs --stack SHAREDDEV_ROOT_STACK --profile queueflow
npm run build
npm run dev -- --port 5173 --strictPort
```

Before starting Vite, stop any previous dev server. Verify locally that the
generated `amplify_outputs.json` references the expected auth region and pool
and that `custom.apiUrl` includes the deployed stage. Keep generated files local
and unmodified. Never share credentials, tokens or raw network captures.
Open `http://localhost:5173` on each laptop and sign in again for fresh claims.

## Isolated live smoke checks

Use only approved test identities in separate browser profiles. Follow the
[Staff assignment steps](../README.md#assign-an-approved-staff-test-user).
Use two ordinary test customers and two Staff sessions. Keep the relevant
tabs visible for the 10-second polling checks. Use a fresh queue named
`SMOKE-<date>-<unique suffix>` and record its ID. Coordinate with other users
because the queue list is shared. Never operate on an existing service queue.

1. Staff creates the test queue. Confirm it opens with no current ticket and
   zero waiting. Refresh the customer list and select the same queue. Verify
   the ordinary account has no Staff tab. With an approved authenticated API
   client, confirm a customer GET to `/queues/{id}/service` returns 403.
2. Join from two profiles for customer A at the same time. Confirm the same
   ticket and a waiting count of one. Join as B and verify the next number,
   one ahead and two waiting. Pause admissions. Existing tickets must remain
   serviceable.
3. Both operators try **Call next** together. Expect one called ticket for A,
   one waiting and matching views after refresh. A competing request can
   receive 409. Confirm A sees CALLED automatically. Complete A and verify
   COMPLETED, a free slot and B still waiting. Refresh A's queue list and
   verify that A cannot rejoin while paused.
4. Race B's cancellation against **Call next**. Only one transition can win.
   If B is called, complete B. Otherwise confirm CANCELLED. Verify no current
   ticket and zero waiting.
5. Reopen, rejoin as A and call the new ticket. Using the [API contract](queue-api.md),
   repeat the Staff completion request with A's **old ticket ID**. Expect 409.
   Confirm the new ticket remains current and A still sees it. Complete it
   using its own ID. Confirm the customer and staff views update automatically.

Finish with the isolated queue empty and paused. There is no queue deletion
endpoint. Leave history intact, sign out and remove only temporary Staff grants.
Record the revision, time, smoke queue ID and outcomes without customer details.

## Rollback

1. Stop testing and any watcher on deployment failure, incorrect access,
   duplicate active tickets or inconsistent counter state. Record the failing
   step and sanitized error. If safe, pause only the smoke queue.
2. Inspect CloudFormation events and wait for any rollback to finish. If the
   stack is stuck, the target is uncertain or recovery would replace the pool
   or tables, stop and involve the AWS owner. Preserve records and locks.
3. If the backend needs reverting, Tiran uses the last working, schema-compatible
   reviewed revision in a clean checkout, reinstalls its locked dependencies,
   reruns the checks and repeats the same one-shot shareddev deployment. For a
   UI-only regression, restore the working UI revision without a backend deploy.
4. Refresh configuration on both laptops, restart Vite and repeat the isolated
   checks with a fresh queue before resuming shared use. A code rollback does
   not undo data writes. Escalate any remaining inconsistencies for review.
