import { defineBackend } from "@aws-amplify/backend";
import { apiEnvironment, defineApi } from "./api";
import { auth } from "./auth/resource";
import { customer } from "./functions/customer/resource";
import { getQueues } from "./functions/get-queues/resource";
import { staff } from "./functions/staff/resource";
import { defineTicketTables } from "./storage/tables";

import {
  Table,
  AttributeType,
  BillingMode,
} from "aws-cdk-lib/aws-dynamodb";

import {
  Bucket,
  BlockPublicAccess,
} from "aws-cdk-lib/aws-s3";

const backend = defineBackend({
  auth,
  getQueues,
  customer,
  staff,
});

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

const queueTable = new Table(storageStack, "QueuesTable", {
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

const handlers = {
  queue: backend.getQueues.resources.lambda,
  customer: backend.customer.resources.lambda,
  staff: backend.staff.resources.lambda,
};

backend.getQueues.addEnvironment("QUEUE_TABLE", queueTable.tableName);
queueTable.grant(handlers.queue, "dynamodb:Scan", "dynamodb:PutItem", "dynamodb:UpdateItem");

// DynamoDB authorizes each transaction using its underlying item operations.
for (const fn of [backend.customer, backend.staff]) {
  fn.addEnvironment("QUEUE_TABLE", queueTable.tableName);
  fn.addEnvironment("TICKET_TABLE", ticketTable.tableName);
  fn.addEnvironment("WAITING_TABLE", waitingTable.tableName);
  const lambda = fn.resources.lambda;
  queueTable.grant(lambda, "dynamodb:GetItem", "dynamodb:UpdateItem");
  ticketTable.grant(lambda, "dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem");
  waitingTable.grant(lambda, "dynamodb:Query", "dynamodb:DeleteItem");
}
ticketTable.grant(handlers.customer, "dynamodb:PutItem");
waitingTable.grant(handlers.customer, "dynamodb:PutItem");

for (const fn of [backend.getQueues, backend.customer, backend.staff]) {
  fn.addEnvironment("QUEUE_ALLOWED_ORIGIN", environment.allowedOrigin);
}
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
    bucketName: bucket.bucketName,
  },
});
