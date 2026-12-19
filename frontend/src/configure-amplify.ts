import { Amplify, type ResourcesConfig } from 'aws-amplify';
import { parseAmplifyConfig } from 'aws-amplify/utils';

type ProjectOutputs = Parameters<typeof parseAmplifyConfig>[0] & {
  custom?: { API?: NonNullable<ResourcesConfig['API']>['REST'] };
};

const [outputs] = Object.values(import.meta.glob<ProjectOutputs>('../../amplify_outputs.json', {
  eager: true,
  import: 'default',
}));

if (outputs && (import.meta.env.PROD || import.meta.env.MODE === 'aws')) {
  const config = parseAmplifyConfig(outputs);
  const rest = outputs.custom?.API;

  Amplify.configure(rest ? { ...config, API: { ...config.API, REST: rest } } : config);
}

const cognito = Amplify.getConfig().Auth?.Cognito;
export const hasCognitoConfiguration = Boolean(cognito?.userPoolId && cognito.userPoolClientId);
