import {
  AuthorizationType,
  CognitoUserPoolsAuthorizer,
  LambdaIntegration,
  ResponseType,
  RestApi,
} from "aws-cdk-lib/aws-apigateway";
import type { IUserPool } from "aws-cdk-lib/aws-cognito";
import type { IFunction } from "aws-cdk-lib/aws-lambda";
import type { Construct } from "constructs";
import { endpoints, type Endpoint } from "./functions/v2/routes";
import { allowHeaders, allowMethods } from "./functions/shared/routes";

// Hosting supplies AWS_BRANCH at synthesis. Local sandbox builds have no hosting branch.
export function apiEnvironment(branch: string | undefined) {
  const devOrigin = process.env.QUEUE_DEV_ORIGIN || "http://localhost:5173";
  if (
    branch !== "main" &&
    devOrigin !== "http://localhost:5173" &&
    (!devOrigin.startsWith("https://") ||
      new URL(devOrigin).origin !== devOrigin)
  )
    throw Error("Invalid sandbox origin");
  return branch === "main"
    ? ({
        stageName: "prod",
        allowedOrigin: "https://queueflow.happycloud.work",
      } as const)
    : ({ stageName: "dev", allowedOrigin: devOrigin } as const);
}

export function defineApi(
  scope: Construct,
  userPool: IUserPool,
  handlers: Record<Endpoint[4], IFunction>,
  { stageName, allowedOrigin }: ReturnType<typeof apiEnvironment>,
) {
  const api = new RestApi(scope, "QueueFlowRestApi", {
    restApiName:
      stageName === "prod" ? "QueueFlow API (production)" : "QueueFlow API",
    deployOptions: {
      stageName,
      throttlingRateLimit: 25,
      throttlingBurstLimit: 50,
      dataTraceEnabled: false,
    },
    // The API Gateway logging role is shared across the account and region.
    cloudWatchRole: stageName === "prod" ? false : undefined,
    defaultCorsPreflightOptions: {
      allowOrigins: [allowedOrigin],
      allowMethods,
      allowHeaders,
    },
  });

  const authorizer = new CognitoUserPoolsAuthorizer(
    scope,
    "QueueFlowAuthorizer",
    {
      cognitoUserPools: [userPool],
    },
  );

  for (const [method, path, , , target] of endpoints) {
    api.root.resourceForPath(path).addMethod(
      method,
      new LambdaIntegration(handlers[target], { allowTestInvoke: false }),
      target === "guest"
        ? { authorizationType: AuthorizationType.NONE }
        : {
            authorizationType: AuthorizationType.COGNITO,
            authorizer,
          },
    );
  }

  // Authorizer failures and other gateway errors can bypass Lambda entirely.
  for (const type of [ResponseType.DEFAULT_4XX, ResponseType.DEFAULT_5XX]) {
    api.addGatewayResponse(type.responseType, {
      type,
      responseHeaders: {
        "Access-Control-Allow-Origin": `'${allowedOrigin}'`,
        "Access-Control-Allow-Methods": `'${allowMethods.join(",")}'`,
        "Access-Control-Allow-Headers": `'${allowHeaders.join(",")}'`,
      },
    });
  }
  return api;
}
