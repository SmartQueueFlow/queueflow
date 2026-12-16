import {
  AuthorizationType,
  CognitoUserPoolsAuthorizer,
  Cors,
  LambdaIntegration,
  ResponseType,
  RestApi,
} from "aws-cdk-lib/aws-apigateway";
import type { IUserPool } from "aws-cdk-lib/aws-cognito";
import type { IFunction } from "aws-cdk-lib/aws-lambda";
import type { Construct } from "constructs";
import { allowedOrigin, routes, type Route } from "./functions/shared/routes";

export function defineApi(
  scope: Construct,
  userPool: IUserPool,
  handlers: Record<Route["target"], IFunction>,
) {
  const allowMethods = ["GET", "POST", "PATCH", "OPTIONS"];
  const api = new RestApi(scope, "QueueFlowRestApi", {
    restApiName: "QueueFlow API",
    deployOptions: { stageName: "dev" },
    defaultCorsPreflightOptions: {
      allowOrigins: [allowedOrigin],
      allowMethods,
      allowHeaders: Cors.DEFAULT_HEADERS,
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
        "Access-Control-Allow-Headers": `'${Cors.DEFAULT_HEADERS.join(",")}'`,
      },
    });
  }
  return api;
}
