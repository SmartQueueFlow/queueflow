# QueueFlow

React and TypeScript run on Vite. Amplify Gen 2 defines authentication and a REST API backed by Lambda in the same repository.

For Amplify Hosting on `main` in Mumbai, follow the [production deployment guide](docs/production-deployment.md).

## Local development

Use Node.js 24 and npm. From the repository root run

```sh
npm ci
npm run dev
```

Open http://localhost:5173. The app imports a local `amplify_outputs.json` for Amplify configuration. To run the smoke test without that file, follow the checks below.

Keep UI code in `src/components` and `src/pages`, reusable hooks in `src/hooks`, and API clients in `src/services`. Backend resources live under `amplify/`.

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

## Assign an approved Staff test user

The existing Amplify auth resource defines the `Staff` group. Sign-up grants no
group membership. The offline tests use simulated claims and need no AWS changes.

After a reviewed deployment, an authorized administrator can grant test access
in the intended test environment.

1. Confirm the AWS account, region and existing Queue Flow user pool. In the
   Amazon Cognito console, open that pool and select **Groups**.
2. Open **Staff** and choose **Add users to group**. Verify the approved test
   account's username and email, select only that account and confirm. If the
   group is missing, check the deployment before continuing.
3. Have the user sign out and back in to obtain fresh tokens. Verify membership
   in the console and keep a separate ordinary account for access checks.
4. When testing ends, remove the temporary membership and sign out.

## Optional AWS sandbox

Each developer should use their own AWS credentials and a unique sandbox identifier. Verify the account and region first. The sandbox command creates AWS resources and may incur charges.

```sh
aws sts get-caller-identity --profile queueflow
aws configure get region --profile queueflow
npx ampx sandbox --profile queueflow --identifier "$USER"
```

Keep the existing sandbox profile and region. After deployment, Amplify generates `amplify_outputs.json` locally. The API base URL is `custom.apiUrl`. See the [backend module map](docs/backend-module-map.md) for protected routes and the customer handler handoff.

Stopping the watcher leaves resources running. To remove your own sandbox when finished, run

```sh
npx ampx sandbox delete --profile queueflow --identifier "$USER"
```
