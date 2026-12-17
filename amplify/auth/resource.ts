import { defineAuth, defineFunction } from '@aws-amplify/backend';

export const auth = defineAuth({
  loginWith: { email: true },
  userAttributes: {
    'custom:city': { dataType: 'String', mutable: true },
    'custom:country': { dataType: 'String', mutable: true },
  },
  triggers: {
    preSignUp: defineFunction({
      name: 'winter-santa-validate-registration',
      entry: './pre-sign-up.ts',
      runtime: 22,
      resourceGroupName: 'auth',
    }),
  },
});
