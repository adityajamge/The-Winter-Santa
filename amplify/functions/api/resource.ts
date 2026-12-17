import { defineFunction } from '@aws-amplify/backend';

export const apiFunction = defineFunction({
  name: 'winter-santa-api',
  entry: '../../../backend/src/lambda.ts',
  runtime: 22,
  timeoutSeconds: 15,
});
