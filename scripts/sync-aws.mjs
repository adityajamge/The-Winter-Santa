import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ampx = require.resolve('@aws-amplify/backend-cli/lib/ampx.js');
const result = spawnSync(process.execPath, [
  ampx, 'generate', 'outputs', '--app-id', 'dlb3k1x12cj84', '--branch', 'main',
  ...process.argv.slice(2),
], {
  stdio: 'inherit',
  env: { ...process.env, AWS_REGION: 'ap-southeast-2' },
});

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
