# QueueFlow

React and TypeScript run on Vite. Amplify Gen 2 defines authentication and a REST API backed by Lambda in the same repository.

Start with the [v2 implementation and release guide](docs/v2-release.md), [HTTP and storage contracts](docs/v2-api.md) and [employee access instructions](docs/v2-access.md). Drain and back up v1 before any cutover. The earlier MVP documents describe historical behavior.

## Local development

Use Node.js 24 and npm. From the repository root run

```sh
npm ci
npm run dev
```

Open http://localhost:5173. The app imports a local `amplify_outputs.json` for Amplify configuration. To run the smoke test without that file, follow the checks below.

Keep UI code in `src/components` and `src/pages`, reusable hooks in `src/hooks`, and API clients in `src/services`. Backend resources live under `amplify/`.

## Amplify frontend builds

The `queueflow-production` frontend uses Gen 3 [amplify.jsonc](amplify.jsonc).
Its build reads an existing Gen 2 backend. It does not run the full-stack
[amplify.yml](amplify.yml) pipeline or deploy backend changes.

| Gen 3 environment | Variables available during the build | Backend |
| --- | --- | --- |
| Preview | `QUEUEFLOW_PREVIEW_STACK` only | The shared development sandbox's root CloudFormation stack in Mumbai |
| Production | `AMPLIFY_APP_ID` and `AMPLIFY_BRANCH=main` | The existing Gen 2 app in Mumbai |

Set these in the corresponding Amplify environment. Keep the generated outputs
out of Git. The preview expects a `/dev/` API. For browser testing the sandbox
must allow the preview origin and use it for QR links. A localhost-only sandbox
can build the preview but cannot serve API requests from the preview site.
Before a production release verify that the deployed backend exposes the
`/prod/` API and `custom.publicOrigin` for `https://queueflow.happycloud.work`.

## Checks

Use Node.js 24 in the repository root. Install dependencies once with registry access or a populated npm cache.

| Step | Windows PowerShell | macOS Terminal |
| --- | --- | --- |
| Install dependencies | `npm.cmd ci` | `npm ci` |
| Run tests once | `npm.cmd test` | `npm test` |

Vitest runs once and exits. The React smoke test uses jsdom and Testing Library with mocked authentication and queue data. It runs offline without AWS credentials, a sandbox, or generated outputs.

You can also run the following checks. The app build requires `amplify_outputs.json`.

```sh
npm run lint
npm run build
npm run check:backend
```

## Employee access and public entry

Only developers create Admin identities in the Cognito console. Admins invite Staff and assign counters. Employees sign in at `/login`. A public QR opens `/s/{publicServiceId}` with no login. For migration, use the dry run in the release guide. Never publish the generated outputs or staff manifests.

## Optional AWS sandbox

Each developer should use their own AWS credentials and a unique sandbox identifier. Verify the account and region first. The sandbox command creates AWS resources and may incur charges.

```sh
aws sts get-caller-identity --profile queueflow
aws configure get region --profile queueflow
npx ampx sandbox --profile queueflow --identifier "$USER"
```

Keep the existing sandbox profile and region. After deployment, Amplify generates `amplify_outputs.json` locally. The API base URL is `custom.apiUrl`. The QR origin is `custom.publicOrigin`. See the [v2 API](docs/v2-api.md) for the active routes.

Stopping the watcher leaves resources running. To remove your own sandbox when finished, run

```sh
npx ampx sandbox delete --profile queueflow --identifier "$USER"
```
