import { defineBackend } from '@aws-amplify/backend'
import { LambdaIntegration, RestApi } from 'aws-cdk-lib/aws-apigateway'
import { auth } from './auth/resource'
import { health } from './functions/health/resource'

const backend = defineBackend({ auth, health })
const stack = backend.createStack('RestApiStack')
const api = new RestApi(stack, 'QueueFlowApi')

api.root.addResource('health').addMethod(
  'GET',
  new LambdaIntegration(backend.health.resources.lambda),
)

backend.addOutput({
  custom: {
    API: {
      QueueFlowApi: {
        endpoint: api.url,
        region: stack.region,
        apiName: 'QueueFlowApi',
      },
    },
  },
})
