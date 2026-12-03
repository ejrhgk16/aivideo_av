// Runs a local development command with NODE_ENV=development unless NODE_ENV is already set.
// Cross-platform (cmd, PowerShell, sh) replacement for `NODE_ENV=development <command>` without a dependency.
import { spawn } from 'node:child_process';

const command = process.argv.slice(2).join(' ');
if (!command) {
  console.error('Usage: node scripts/developmentEnv.mjs <command> [args...]');
  process.exit(2);
}

const child = spawn(command, {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, NODE_ENV: process.env.NODE_ENV ?? 'development' },
});
child.on('error', (error) => {
  console.error(error);
  process.exit(1);
});
child.on('exit', (code) => process.exit(code ?? 1));
