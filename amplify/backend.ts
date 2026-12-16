import { defineBackend } from "@aws-amplify/backend";
import { auth } from "./auth/resource";
import { getQueues } from "./functions/get-queues/resource";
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

import {
  RestApi,
  LambdaIntegration,
  CognitoUserPoolsAuthorizer,
  AuthorizationType,
  Cors,
} from "aws-cdk-lib/aws-apigateway";

const backend = defineBackend({
  auth,
  getQueues,
});

// Database and storage
const storageStack = backend.createStack("QueueFlowStorage");

const queueTable = new Table(storageStack, "QueuesTable", {
  partitionKey: {
    name: "queueId",
    type: AttributeType.STRING,
  },
  billingMode: BillingMode.PAY_PER_REQUEST,
});

defineTicketTables(storageStack);

const bucket = new Bucket(storageStack, "QueueFlowFiles", {
  blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
  enforceSSL: true,
});

// Lambda permissions
const lambda = backend.getQueues.resources.lambda;

queueTable.grantReadData(lambda);

backend.getQueues.addEnvironment(
  "QUEUE_TABLE",
  queueTable.tableName
);

// REST API
const apiStack = backend.createStack("QueueFlowApi");

const api = new RestApi(apiStack, "QueueFlowRestApi", {
  restApiName: "QueueFlow API",

  deployOptions: {
    stageName: "dev",
  },

  defaultCorsPreflightOptions: {
    allowOrigins: ["http://localhost:5173"],
    allowMethods: ["GET", "OPTIONS"],
    allowHeaders: Cors.DEFAULT_HEADERS,
  },
});

// Cognito authorization
const authorizer = new CognitoUserPoolsAuthorizer(
  apiStack,
  "QueueFlowAuthorizer",
  {
    cognitoUserPools: [
      backend.auth.resources.userPool,
    ],
  }
);

// GET /queues
const queues = api.root.addResource("queues");

queues.addMethod(
  "GET",
  new LambdaIntegration(lambda),
  {
    authorizationType: AuthorizationType.COGNITO,
    authorizer,
  }
);

// Export configuration for frontend
backend.addOutput({
  custom: {
    apiUrl: api.url,
    bucketName: bucket.bucketName,
  },
});
