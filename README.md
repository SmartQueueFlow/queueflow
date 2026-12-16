# QueueFlow

React and TypeScript run on Vite. Amplify Gen 2 defines authentication and a REST API backed by Lambda in the same repository.

## Local development

Use Node.js 24 and npm. From the repository root run

```sh
npm ci
npm run dev
```

Open http://localhost:5173. The starter UI runs without AWS credentials or a deployed backend.

Keep UI code in `src/components` and `src/pages`, reusable hooks in `src/hooks`, and API clients in `src/services`. Backend resources live under `amplify/`.

## Checks

```sh
npm run lint
npm run build
npm run check:backend
```

## Optional AWS sandbox

Each developer should use their own AWS credentials and a unique sandbox identifier. Verify the account and region first. The sandbox command creates AWS resources and may incur charges.

```sh
aws sts get-caller-identity --profile queueflow
aws configure get region --profile queueflow
npx ampx sandbox --profile queueflow --identifier "$USER"
```

The expected region is `eu-north-1`. After deployment, Amplify generates `amplify_outputs.json` locally. Append `health` to the base URL in `custom.API.QueueFlowApi.endpoint` to call the public GET endpoint. It returns `{"status":"ok"}` and does not check downstream services.

Stopping the watcher leaves resources running. To remove your own sandbox when finished, run

```sh
npx ampx sandbox delete --profile queueflow --identifier "$USER"
```
