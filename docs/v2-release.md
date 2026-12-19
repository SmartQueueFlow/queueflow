# Queue Flow v2 implementation and release guide

**Production cutover on 19 December 2026** — The Gen 2 backend and Gen 3 frontend were upgraded to v2. Three DynamoDB backups were verified before migration. Both queues were empty and migrated to paused services with one counter each. The reconciliation report showed no remaining transactions or issues. Both public service links and the employee login page loaded on the production domain. Complete [employee setup](v2-access.md), assign staff and verify service on a real device before opening admissions.

## Review by phase

Each phase ran Vitest, `npm run check:backend` and `npm run build` after implementation. Counts below are cumulative passing results after fixes. The build used the checkout’s ignored sandbox outputs. The initial 207 tests include v1 regressions. The v2 entry point and API replaced the old entry points in phase 9.

| Phase | Files to review | What changed | Tests |
|---|---|---|---:|
| Baseline | `shared/queue.ts`, `amplify/storage/keys.ts`, `amplify/functions/shared/routes.ts` | Confirmed 3 DynamoDB tables, 9 authenticated operations, one slot per queue, email sign-in, tabs and dev/prod stage validation | 207 |
| 1 | `shared/v2.ts`, `amplify/functions/v2/contracts.test.ts`, [API guide](v2-api.md) | Public and private types, roles and lifecycle | 219 |
| 2 | `amplify/auth/resource.ts`, `amplify/functions/v2/access.ts`, `src/v2/Shell.tsx` | Employee-only routing, admin-only creation, strict group checks and live profile checks | 224 |
| 3 | `amplify/functions/v2/{store,http,work}.ts`, `src/v2/{Manage.tsx,client.ts,flow.css}` | Versioned CRUD, name locks, assignments, handover audit, search, conflict recovery and responsive layout | 231 |
| 4 | `amplify/functions/v2/{directory,resource}.ts`, `src/v2/Directory.tsx` | Dedicated Cognito management, invitations, account lifecycle and password reset | 236 |
| 5 | `amplify/functions/v2/public.ts`, `src/v2/{guest.ts,Qr.tsx}`, `src/services/apiConfig.ts` | Trusted QR origin, local PNG, guest capability, CORS, throttling and safe projections | 238 |
| 6 | `amplify/functions/v2/{tickets,guest}.ts`, `src/v2/Visit.tsx` | Confirmed join, recovery, atomic transfer, cancellation and rejoin | 241 |
| 7 | `amplify/functions/v2/{desk,journey.test}.ts`, `src/v2/Desk.tsx` | Assigned-counter FIFO, grace, recall, start, completion, retries and race tests | 244 |
| 8 | `amplify/functions/v2/eta.ts`, `src/v2/useLive.ts`, `src/v2/Visit.test.tsx` | Rolling durations, error measurement, adaptive polling, offline and stale-request handling | 250 |
| 9 | `src/App.tsx`, `amplify/{api,backend}.ts`, `amplify/functions/v2/{routes,migration}.ts`, `scripts/migrate.ts`, `customHttp.yml` | V2 cutover, CDK permissions, migration, reconciliation and release checks | 299 |

`src/LegacyApp.tsx` and legacy handlers remain available to offline regression tests. The production entry point does not mount them. Only the [v2 route registry](../amplify/functions/v2/routes.ts) is exposed. The three existing Lambda definitions now target work, guest and desk. The directory function is the only added application Lambda. The original bucket, pool, REST API and table construct IDs remain in place. One company uses the server namespace `main`.

### Verification limits

The test harness models transaction conditions in memory. It cannot verify real IAM, deployment dependencies, DynamoDB throughput, Cognito challenge behavior or browser compatibility. Local CDK assertions cover the REST methods, gateway responses and table keys. The output checker was also tested with synthetic production-shaped inputs for a matching configuration, incorrect stage and incorrect QR origin. Actual branch outputs must be verified separately.

## Manual AWS setup and release order

1. Confirm AWS account, region, branch, pool ID, app client ID, storage stack, API ID, stage and current deployed revision. Disable automatic builds during the change window. Record the last compatible backend and frontend artifacts. Keep credentials and generated files outside source control. Preserve the existing Hosting app, pool, tables and domain.
2. First rehearse with a separate Gen 2 sandbox, an isolated test pool, approved test recipients and synthetic records. Use Node 24 and the locked npm dependencies. Run `npm ci`, `npm test`, `npm run check:backend`, `npm run lint` and `npm run build`. For an authorized sandbox deployment use the existing sandbox workflow with AWS_BRANCH unset. Verify output IDs before testing. Never use production credentials for this rehearsal.
3. Configure non-secret synthesis values. Set `QUEUE_COMPANY_NAME` to the public company name. Its fallback is Queue Flow. Set `QUEUE_NO_SHOW_SECONDS` to a positive integer, default 120. A development build defaults to `http://localhost:5173`. For a phone test set `QUEUE_DEV_ORIGIN` to the exact HTTPS test frontend origin without a trailing slash before sandbox synthesis, regenerate outputs and serve the build there. A QR pointing to localhost will fail on a different device.
4. Keep both apps in Mumbai, `ap-south-1`. The Gen 3 frontend uses [amplify.jsonc](../amplify.jsonc). A push to `main` builds the frontend against the existing Gen 2 backend. It does not run the backend phase in [amplify.yml](../amplify.yml). Check the deployment role and bootstrap permissions. Review the change set for replacements, removals, cycles and service quotas. Stop on any proposed replacement of the pool, client, API, tables or bucket. Check that no legacy item has a `v2ExpiresAt` field before enabling TTL and that no other TTL attribute is configured.
5. **Before production deployment**, pause, drain, freeze writes, back up and migrate as described below. If any v1 customer remains, postpone the release. Leave the original authenticated UI, API and recovery available to finish draining. Avoid running both versions against active lines.
6. Once separately authorized, deploy the reviewed Gen 2 backend from CI with `AWS_BRANCH=main` set during synthesis. Run `npx ampx pipeline-deploy --branch main --app-id "$AMPLIFY_APP_ID" --outputs-format json` against the existing backend app. Verify the `Admin` and `Staff` groups, v2 routes, the HTTPS execute-api URL ending in `/prod/` and `custom.publicOrigin` equal to `https://queueflow.happycloud.work`. A missing origin can indicate a v1 backend. Check the deployed API before retrying the frontend. Keep the existing production domain and certificate.
7. Release the matching frontend to Gen 3 production. Its build retrieves the Gen 2 outputs using `AMPLIFY_APP_ID` and `AMPLIFY_BRANCH=main` and publishes only `dist`. The [SPA fallback](https://docs.aws.amazon.com/amplify/latest/userguide/yml-specification-syntax.html) in `amplify.jsonc` serves `/index.html` for client routes. Check direct GET and reload for /login, employee routes and a real service link. Verify security headers on deep links and the root. Check JS, CSS, PNG and auth requests for CSP errors.
8. Verify the deployed Cognito pool is email-only, [admin-only creation](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AdminCreateUserConfigType.html) is active and Staff and Admin exist. Keep password recovery and the temporary-password challenge enabled. Verify email delivery settings, quotas, sender, and the invitation template containing `{username}` and `{####}`. No SMS workflow is needed. Follow [employee access](v2-access.md) to create the first two administrators in the console. Never promote a managed staff profile in place. For a console group change, invalidate sessions and account for previously issued token lifetimes.
9. Inspect the deployed roles. Only staff-directory may call the listed Cognito Admin operations on the intended pool. No administrative credentials belong in the browser. Verify table grants including [transaction checks](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis-iam.html), no queue-table access from v2 handlers, no DynamoDB scans by runtime Lambdas, and no old routes or public Lambda URLs. Verify REST authorizer coverage and exact-origin [CORS](https://docs.aws.amazon.com/apigateway/latest/developerguide/how-to-cors.html) for OPTIONS, successful responses and errors.
10. Verify migrated staff profiles. For new employees, open /admin/staff, enter a verified work email, unique employee code, display name and optional phone. Default to [Cognito email invitation](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AdminCreateUser.html). For manual delivery use HTTPS, share the one-time password privately, then dismiss it. The login and code are immutable through the app. Edit name and phone in the profile. If provisioning fails, retry with the same work email, code and delivery mode. Never edit the stored account marker. If the manual response was lost, arrange a verified password reset or console recovery. A retry cannot reveal the original password. Check the inbox before repeating an uncertain reset.
11. Create Deposits and Withdrawals, set durations, add three counters to Deposits and assign one available Staff member per counter at /admin/assignments. Confirm staff can see their counters. Open counters, then open the service only after all checks pass. An admin can use Service QR to download a PNG, print it or copy the canonical URL. Verify the destination with a phone before publishing. A renamed service retains its link.
12. For handover, pause the counter, finish its current ticket, select a replacement and reopen when ready. Release without replacement requires an empty line. For emergency disable, verify the profile becomes disabled and the counter pauses. Retry any unfinished external account change after 30 seconds. An admin can replace disabled staff with a current ticket in place. The handover is recorded. Removal requires releasing or replacing the employee first.

## Database migration

The migration CLI defaults to reporting. Only `--aws` accesses AWS. The optional `--apply` requires the exact physical destination table name and writes conditional inserts. It never deletes legacy rows or signs in customers. The small-installation tool reads all three tables with paginated, consistent scans and holds the inventory in memory. Budget for read capacity and memory. A scan is not a single transactional snapshot. Run during a write freeze.

### Offline rehearsal

```sh
node --import tsx scripts/migrate.ts --fixture scripts/demo-queues.json
```

Observed synthetic dry run, with two proposed transactions, zero blockers and zero reconciliation issues.

| Old queue | Stable service | Default counter | Last number | History rows |
|---|---|---|---:|---:|
| demo-deposits | legacy-bf59a9a8dacaf90f5d48bde8c3286783 | legacy-bf59a9a8dacaf90f5d48bde8c3286783-1 | 17 | 1 |
| demo-withdrawals | legacy-56ad58ffc7ef5d961ceddbd72b19fbe5 | legacy-56ad58ffc7ef5d961ceddbd72b19fbe5-1 | 0 | 0 |

The repeatability test in `amplify/functions/v2/migration.test.ts` applies the planned inserts to an in-memory inventory, plans again, checks that no writes remain and verifies balances. The production map is intentionally generated by the operator against the correct environment.

### Operator procedure

1. In v1 pause every queue. Allow authenticated customers to cancel or finish. Verify no current slot, waiting entry, active lock or nonterminal visit remains. Freeze queue creation and reopening. Resolve incomplete metadata, duplicate service names, invalid counters or orphaned records with the data owner. Never treat missing sequence data as zero.
2. Create and verify recoverable on-demand backups of all three tables. Record physical names, region, revision, backup identifiers and the freeze time. Rehearse recovery into separate tables. Preserve old Cognito users. Do not infer guest ownership from account identifiers or ticket numbers.
3. From the reviewed stack outputs or original Lambda configuration, export `AWS_PROFILE`, `AWS_REGION`, `QUEUE_TABLE`, `TICKET_TABLE`, `WAITING_TABLE` and `USER_POOL_ID`. Confirm `aws sts get-caller-identity`. Use a separate operator role with read access for reporting and narrowly scoped conditional inserts and condition checks for apply. Use the same account and branch for all inputs.
4. Prepare a private JSON array outside the repository containing one object per approved existing staff identity with `sub`, `displayName`, lowercase `workEmail` and uppercase `employeeCode`. Use the real Cognito sub. The CLI checks enabled status and exclusive Staff membership with AdminGetUser and AdminListGroupsForUser. Never include passwords. Export `STAFF_FILE` as the absolute path. Omit the entire `--staff "$STAFF_FILE"` argument if there are no existing staff.
5. Run the read-only report. Review each mapping, terminal count, last number, blockers, issues and transaction count privately.

```sh
node --import tsx scripts/migrate.ts --aws --staff "$STAFF_FILE"
```

6. Only with approval, backups, a verified freeze and clean report, run the conditional migration. Then issue the same read-only report again.

```sh
node --import tsx scripts/migrate.ts --aws --staff "$STAFF_FILE" --apply "$TICKET_TABLE"
node --import tsx scripts/migrate.ts --aws --staff "$STAFF_FILE"
```

7. Require zero remaining transactions and no blockers or issues. Each queue has its own transaction checking v1 version, paused status, last number and empty slot. A stable mapping marker, random public link, service, counter and uniqueness locks are inserted together. Staff records are inserted separately. Partial runs can resume after resolving conflicts. Never clear a marker to force a rerun. Original history remains under the old ID. Migrated counters begin paused, unassigned and empty, carrying the previous last number. Verify the first issued number is one higher.
8. After cutover, use `node --import tsx scripts/migrate.ts --aws` under a freeze for reconciliation. Inspect service totals, counter slots, guest locks, FIFO sequences, handovers and assignment pairs. Investigate any `Rebuild DURATIONS` issue by comparing terminal visits to the corresponding recent sample. For missing samples, a reviewed maintenance script can replay the exported `record(ticket)` in `amplify/functions/v2/eta.ts` for verified completed visits. Recheck results. Never replay a completion API call to repair statistics.

## Rollback and cost controls

Before v2 accepts traffic, keep all admissions paused. If deployment fails, identify which backend and frontend actually deployed. Restore the last compatible pair only after verifying no v2 visit exists. Keep additive rows, backups and Cognito users intact. A resumed v1 queue can advance its sequence. Resolve any subsequent mapping drift explicitly before retrying migration.

After any v2 ticket is accepted, pause admissions and transfers, preserve guest recovery, drain or reconcile all outstanding visits and back up the latest state. Prefer a compatible forward fix. Never route active v2 customers into v1 or restore an old snapshot over newly issued tickets. Reconcile history and sequence watermarks before any version change. Stop on resource replacement or data loss risk.

Check the two-week retention of application Lambda logs and disable request body tracing, full header logging and credential capture in any external monitoring. Monitor API Gateway request count, 4XX, 5XX, latency and throttles, Lambda duration, errors and invocations, DynamoDB read/write consumption, throttles and transaction conflicts, Cognito mail volume, Hosting bandwidth and build minutes. Review AWS Budgets, remaining credits, region pricing, retention and backup charges with the account owner. Free Tier eligibility depends on actual usage and account terms.

The stage starts at 25 requests per second with burst 50. Guest writes are limited to 90 attempts per source IP per minute, including transaction retries. Shared premises may use one NAT address. Rehearse this case and tune with evidence. Ticket polls use 5 seconds when next, 10 seconds with up to three ahead and 30 seconds farther back. The overview is refreshed on changes, resume and at most once per minute during ordinary polling. No new scheduler, analytics service, paid SMS, QR service or always-on worker is involved.

## End-to-end acceptance checklist

Perform these checks in a sandbox first, then repeat approved smoke checks in the deployed environment with isolated test records.

- [ ] Review the change set, generated environment IDs, domain, TLS, stage, headers, SPA rewrites, permissions and alarm coverage. Reload a mobile deep link and verify that only the intended five public or guest routes bypass the employee authorizer.
- [ ] Complete console bootstrap for two Admin users and password changes. Verify registration fails both through the UI and direct Cognito SignUp. Deny missing, invalid, legacy and dual-role identities. Neither Admin can be changed through staff CRUD.
- [ ] Create Staff via email and manual handover. Test first login, forgotten password, reset, partial provisioning retry, duplicate email and code. Verify no password replay, logs or caches. Check disabled access with a still-valid old token and test reactivation and archive.
- [ ] As Staff create, edit and archive eligible services and counters. Attempt protected fields, cross-service IDs, assignment, official QR export and another counter’s actions. Confirm denial. Confirm Admin cannot serve.
- [ ] Race two assignments for the same employee. Verify one succeeds. Check normal handover preserves queued customers, emergency handover preserves a current visit and the previous employee loses access.
- [ ] Print one Deposits QR with three counters. Scan from a real phone. Verify no sign-in or automatic join, no staff data, accessible labels and keyboard navigation. Rename the service and rescan. A signed-in employee sees the workspace action and sign-out.
- [ ] Confirm Counter 2, refresh and rescan. Test two tabs, another browser, another service, connection loss, timeouts, duplicate keys and payload changes. Check that guessed ticket IDs or display numbers cannot recover or mutate another ticket.
- [ ] Join different lines. Verify prefixes, independent numbers and FIFO ordering including cancellation gaps. Switch from Counter 2 to Counter 3 behind existing guests. Check the same opaque ID and original join time, new sequence and counter entry time, and unchanged reservation.
- [ ] Race a switch against call-next. Test a stale version, same target, paused destination and failed transaction. Check one valid position, no negative counts and no double release. Test cancellation and rejoining at the tail.
- [ ] Call, recall, start and complete from the assigned staff session. Verify the guest sees each state and the call instruction. Confirm no-show requires confirmation and server grace. Check rejoin and that no-shows do not change duration history.
- [ ] Verify the 14-minute example, slow and fast counters, idle and busy zero-ahead cases, unavailable counters, long service uncertainty and a transfer recalculation. Review mean absolute error and bias before tuning.
- [ ] Verify offline backoff, hidden-tab pause, return refresh, terminal polling stop, focus and live announcements. Check narrow screens and print preview. Verify storage loss is explained.
- [ ] Repeat the migration report after apply, reconcile the ledger, check legacy endpoint retirement, verify retention and cost metrics and rehearse rollback before enabling normal traffic.

