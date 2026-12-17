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
import { allowHeaders, allowMethods, routes, type Route } from "./functions/shared/routes";

// Hosting supplies AWS_BRANCH at synthesis. Local sandbox builds have no hosting branch.
export function apiEnvironment(branch: string | undefined) {
  return branch === "main"
    ? { stageName: "prod", allowedOrigin: "https://queueflow.happycloud.work" } as const
    : { stageName: "dev", allowedOrigin: "http://localhost:5173" } as const;
}

export function defineApi(
  scope: Construct,
  userPool: IUserPool,
  handlers: Record<Route["target"], IFunction>,
  { stageName, allowedOrigin }: ReturnType<typeof apiEnvironment>,
) {
  const api = new RestApi(scope, "QueueFlowRestApi", {
    restApiName: stageName === "prod" ? "QueueFlow API (production)" : "QueueFlow API",
    deployOptions: { stageName },
    // The API Gateway logging role is shared across the account and region.
    cloudWatchRole: stageName === "prod" ? false : undefined,
    defaultCorsPreflightOptions: {
      allowOrigins: [allowedOrigin],
      allowMethods,
      allowHeaders,
    },
  });

  const authorizer = new CognitoUserPoolsAuthorizer(scope, "QueueFlowAuthorizer", {
    cognitoUserPools: [userPool],
  });

  for (const { method, path, target } of routes) {
    api.root.resourceForPath(path).addMethod(method, new LambdaIntegration(handlers[target]), {
      authorizationType: AuthorizationType.COGNITO,
      authorizer,
    });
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
