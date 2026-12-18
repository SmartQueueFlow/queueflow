import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Resolve from this package, independently of the caller's working directory.
const root = fileURLToPath(new URL("../", import.meta.url));
const file = new URL("../amplify_outputs.json", import.meta.url);
const { AWS_APP_ID, AWS_BRANCH } = process.env;
const hosting = Boolean(AWS_APP_ID || AWS_BRANCH);
const hasOutputs = () => statSync(file, { throwIfNoEntry: false })?.size > 0;

function fail(message) {
  console.error(`Queue Flow build stopped before TypeScript. ${message}`);
  process.exit(1);
}

if (hosting && (AWS_BRANCH !== "main" || !AWS_APP_ID)) {
  fail("Expected the main branch and an Amplify Hosting app ID.");
}

// pipeline-deploy normally writes this file. Retrieval never deploys a backend.
if (hosting && !hasOutputs()) {
  console.log("Retrieving Amplify outputs for the deployed main branch.");
  execFileSync("npx", [
    "ampx", "generate", "outputs", "--branch", AWS_BRANCH, "--app-id", AWS_APP_ID,
    "--format", "json", "--out-dir", root,
  ], { cwd: root, stdio: "inherit" });
}

if (!hasOutputs()) {
  fail(hosting
    ? "No root amplify_outputs.json. Check the main branch deployment and output generation."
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

if (hosting) {
  if (custom.publicOrigin !== "https://queueflow.happycloud.work") fail("Expected the production QR origin.");
  if (auth.aws_region !== "ap-south-1" ||
      !/^https:\/\/[a-z0-9-]+\.execute-api\.ap-south-1\.amazonaws\.com\/prod\/?$/.test(custom.apiUrl)) {
    fail("Expected production Cognito and API outputs for ap-south-1.");
  }
}

console.log("Verified root amplify_outputs.json before TypeScript compilation.");
