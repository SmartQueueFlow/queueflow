import { directory } from "./functions/v2/resource";
import { defineBackend } from "@aws-amplify/backend";
import { apiEnvironment, defineApi } from "./api";
import { auth } from "./auth/resource";
import { customer } from "./functions/customer/resource";
import { getQueues } from "./functions/get-queues/resource";
import { staff } from "./functions/staff/resource";
import { defineTicketTables } from "./storage/tables";

import { Table, AttributeType, BillingMode } from "aws-cdk-lib/aws-dynamodb";

import { Bucket, BlockPublicAccess } from "aws-cdk-lib/aws-s3";

const backend = defineBackend({
  auth,
  directory,
  getQueues,
  customer,
  staff,
});

backend.auth.resources.cfnResources.cfnUserPool.addPropertyOverride(
  "AdminCreateUserConfig.AllowAdminCreateUserOnly",
  true,
);
const environment = apiEnvironment(process.env.AWS_BRANCH);
if (environment.stageName === "prod") {
  // Authenticator signs in directly with Cognito. Remove CDK's example OAuth
  // callback and code flow without changing the sandbox client or SDK flows.
  const { cfnUserPoolClient } = backend.auth.resources.cfnResources;
  cfnUserPoolClient.allowedOAuthFlowsUserPoolClient = false;
  cfnUserPoolClient.allowedOAuthFlows = undefined;
  cfnUserPoolClient.allowedOAuthScopes = undefined;
  cfnUserPoolClient.callbackUrLs = undefined;
  cfnUserPoolClient.logoutUrLs = undefined;
}

// Database and storage
const storageStack = backend.createStack("QueueFlowStorage");

new Table(storageStack, "QueuesTable", {
  partitionKey: {
    name: "queueId",
    type: AttributeType.STRING,
  },
  billingMode: BillingMode.PAY_PER_REQUEST,
});

const { ticketTable, waitingTable } = defineTicketTables(storageStack);

const bucket = new Bucket(storageStack, "QueueFlowFiles", {
  blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
  enforceSSL: true,
});

const pool = backend.auth.resources.userPool;
backend.directory.addEnvironment("USER_POOL_ID", pool.userPoolId);
pool.grant(
  backend.directory.resources.lambda,
  ...[
    "AdminCreateUser",
    "AdminGetUser",
    "AdminAddUserToGroup",
    "AdminListGroupsForUser",
    "AdminDisableUser",
    "AdminEnableUser",
    "AdminUserGlobalSignOut",
    "AdminResetUserPassword",
  ].map((action) => "cognito-idp:" + action),
);

const handlers = {
  work: backend.getQueues.resources.lambda,
  guest: backend.customer.resources.lambda,
  desk: backend.staff.resources.lambda,
  directory: backend.directory.resources.lambda,
};

// Keep the original queue table for drained v1 history. No v2 Lambda can modify it.

for (const fn of [
  backend.getQueues,
  backend.customer,
  backend.staff,
  backend.directory,
]) {
  fn.addEnvironment("TICKET_TABLE", ticketTable.tableName);
  fn.addEnvironment("QUEUE_ALLOWED_ORIGIN", environment.allowedOrigin);
  fn.addEnvironment("COMPANY_ID", "main");
  ticketTable.grant(
    fn.resources.lambda,
    "dynamodb:GetItem",
    "dynamodb:PutItem",
    "dynamodb:ConditionCheckItem",
  );
}
for (const fn of [backend.customer, backend.staff]) {
  fn.addEnvironment("WAITING_TABLE", waitingTable.tableName);
  waitingTable.grant(
    fn.resources.lambda,
    "dynamodb:Query",
    "dynamodb:DeleteItem",
  );
}
for (const fn of [handlers.work, handlers.guest, handlers.directory])
  ticketTable.grant(fn, "dynamodb:Query");
ticketTable.grant(handlers.work, "dynamodb:DeleteItem");
ticketTable.grant(handlers.guest, "dynamodb:UpdateItem");
waitingTable.grant(handlers.guest, "dynamodb:PutItem");
backend.customer.addEnvironment(
  "COMPANY_NAME",
  process.env.QUEUE_COMPANY_NAME || "Queue Flow",
);
backend.staff.addEnvironment(
  "NO_SHOW_SECONDS",
  process.env.QUEUE_NO_SHOW_SECONDS || "120",
);
const api = defineApi(
  backend.createStack("QueueFlowApi"),
  backend.auth.resources.userPool,
  handlers,
  environment,
);

// Export configuration for frontend
backend.addOutput({
  custom: {
    apiUrl: api.url,
    publicOrigin: environment.allowedOrigin,
    bucketName: bucket.bucketName,
  },
});
