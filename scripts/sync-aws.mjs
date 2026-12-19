import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ampx = require.resolve('@aws-amplify/backend-cli/lib/ampx.js');
const extraArgs = process.argv.slice(2);
const hasProfile = extraArgs.some((argument) => argument === '--profile' || argument.startsWith('--profile='));

const result = spawnSync(process.execPath, [
  ampx, 'generate', 'outputs', '--app-id', 'd2aw0g9b5aad0f', '--branch', 'main',
  ...(hasProfile ? [] : ['--profile', 'winter-santa-mumbai']),
  ...extraArgs,
], {
  stdio: 'inherit',
  env: { ...process.env, AWS_REGION: 'ap-south-1' },
});

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
