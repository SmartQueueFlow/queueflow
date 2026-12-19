import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Resolve from this package, independently of the caller's working directory.
const root = fileURLToPath(new URL("../", import.meta.url));
const file = new URL("../amplify_outputs.json", import.meta.url);
const { AWS_APP_ID, AWS_BRANCH, AMPLIFY_APP_ID, AMPLIFY_BRANCH } = process.env;
const gen3 = process.env.QUEUEFLOW_GEN3 === "1";
const previewStack = gen3 && process.env.QUEUEFLOW_PREVIEW_STACK?.trim();
const hosting = gen3 || Boolean(AWS_APP_ID || AWS_BRANCH);
const hasOutputs = () => statSync(file, { throwIfNoEntry: false })?.size > 0;

function fail(message) {
  console.error(`Queue Flow build stopped before TypeScript. ${message}`);
  process.exit(1);
}

// Gen 3 hosts the frontend separately. Gen 2 pipeline-deploy writes its own outputs.
if (hosting) {
  const appId = gen3 ? AMPLIFY_APP_ID : AWS_APP_ID;
  const branch = gen3 ? AMPLIFY_BRANCH : AWS_BRANCH;
  if (previewStack && (appId || branch)) {
    fail("Configure only QUEUEFLOW_PREVIEW_STACK for previews. Remove AMPLIFY_APP_ID and AMPLIFY_BRANCH.");
  }
  if (!previewStack && (!appId?.trim() || branch !== "main")) {
    fail(gen3
      ? "Set QUEUEFLOW_PREVIEW_STACK for preview or AMPLIFY_APP_ID and AMPLIFY_BRANCH=main for production."
      : "Expected the main branch and an Amplify Hosting app ID.");
  }
  if (gen3 || !hasOutputs()) {
    const target = previewStack ? ["--stack", previewStack] : ["--app-id", appId, "--branch", branch];
    console.log(previewStack ? "Retrieving preview sandbox outputs." : "Retrieving main branch outputs.");
    const args = ["ampx", "generate", "outputs", ...target, "--format", "json", "--out-dir", root];
    const options = { cwd: root, stdio: "inherit" };
    if (process.env.npm_execpath) {
      execFileSync(process.execPath, [process.env.npm_execpath, "exec", "--", ...args], options);
    } else {
      execFileSync("npx", args, options);
    }
  }
}

if (!hasOutputs()) {
  fail(hosting
    ? "No root amplify_outputs.json. Check the configured backend and output generation."
    : "No root amplify_outputs.json. Generate outputs for your existing Amplify sandbox first.");
}

let outputs;
try {
  outputs = JSON.parse(readFileSync(file, "utf8"));
} catch {
  fail("Cannot read a valid amplify_outputs.json in the project root.");
}

const { auth, custom } = outputs ?? {};
if (!auth?.user_pool_id || !auth.user_pool_client_id || !custom?.apiUrl) {
  fail("The generated outputs must contain a Cognito pool, client and custom.apiUrl.");
}

if (previewStack) {
  if (auth.aws_region !== "ap-south-1" ||
      !/^https:\/\/[a-z0-9-]+\.execute-api\.ap-south-1\.amazonaws\.com\/dev\/?$/.test(custom.apiUrl)) {
    fail("Expected preview Cognito and a development API in ap-south-1.");
  }
} else if (hosting) {
  if (custom.publicOrigin !== "https://queueflow.happycloud.work") fail("Expected the production QR origin.");
  if (auth.aws_region !== "ap-south-1" ||
      !/^https:\/\/[a-z0-9-]+\.execute-api\.ap-south-1\.amazonaws\.com\/prod\/?$/.test(custom.apiUrl)) {
    fail("Expected production Cognito and API outputs for ap-south-1.");
  }
}

console.log("Verified root amplify_outputs.json before TypeScript compilation.");
