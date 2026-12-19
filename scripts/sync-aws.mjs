import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ampx = require.resolve('@aws-amplify/backend-cli/lib/ampx.js');
const extraArgs = process.argv.slice(2);
const hasProfile = extraArgs.some((argument) => argument === '--profile' || argument.startsWith('--profile='));
const awsEnvironment = {
  ...process.env,
  AWS_REGION: 'ap-south-1',
  AWS_EC2_METADATA_DISABLED: 'true',
  AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'true',
};

// Use the selected named profile even if another AWS session was exported in the shell.
for (const name of ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_SECURITY_TOKEN', 'AWS_WEB_IDENTITY_TOKEN_FILE', 'AWS_ROLE_ARN', 'AWS_CONTAINER_CREDENTIALS_FULL_URI', 'AWS_CONTAINER_CREDENTIALS_RELATIVE_URI', 'AWS_DEFAULT_PROFILE', 'AWS_DEFAULT_REGION']) {
  delete awsEnvironment[name];
}

const result = spawnSync(process.execPath, [
  ampx, 'generate', 'outputs', '--app-id', 'd2aw0g9b5aad0f', '--branch', 'main',
  ...(hasProfile ? [] : ['--profile', 'winter-santa-new']),
  ...extraArgs,
], {
  stdio: 'inherit',
  env: awsEnvironment,
});

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
