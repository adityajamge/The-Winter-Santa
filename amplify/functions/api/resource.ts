import { defineFunction, secret } from '@aws-amplify/backend';

export const apiFunction = defineFunction({
  name: 'winter-santa-api',
  entry: '../../../backend/src/lambda.ts',
  runtime: 22,
  timeoutSeconds: 25,
  environment: { GROQ_API_KEY: secret('GROQ_API_KEY') },
});
