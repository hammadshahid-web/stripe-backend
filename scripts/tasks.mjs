import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const frontend = path.resolve(root, '..', 'frontend');
const command = process.argv[2];
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npmCli = process.env.npm_execpath;

function spawnNpm(args, cwd = root) {
  return spawn(
    npmCli ? process.execPath : npm,
    npmCli ? [npmCli, ...args] : args,
    {
      cwd,
      stdio: 'inherit',
      shell: !npmCli && process.platform === 'win32',
    },
  );
}

function run(args, cwd = root) {
  const child = spawnNpm(args, cwd);
  return new Promise((resolve, reject) => {
    child.on('exit', (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`npm ${args.join(' ')} exited ${code}`)),
    );
    child.on('error', reject);
  });
}

try {
  if (command === 'setup') {
    await run(['ci'], root);
    await run(['ci'], frontend);
  } else if (command === 'dev') {
    const children = [
      spawnNpm(['run', 'start:dev'], root),
      spawnNpm(['run', 'dev'], frontend),
    ];
    const stop = () => children.forEach((child) => child.kill());
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    await Promise.all(
      children.map(
        (child) => new Promise((resolve) => child.on('exit', resolve)),
      ),
    );
  } else if (command === 'test') {
    await run(['test'], root);
    await run(['test', '--', '--coverage'], frontend);
  } else if (command === 'lint') {
    await run(['run', 'lint'], root);
    await run(['run', 'format:check'], root);
    await run(['run', 'lint'], frontend);
    await run(['run', 'format:check'], frontend);
  } else if (command === 'e2e') {
    try {
      process.loadEnvFile(path.join(root, '.env'));
    } catch {
      /* Local secrets and E2E database settings are optional when provided by the shell. */
    }
    try {
      process.loadEnvFile(path.join(frontend, '.env'));
    } catch {
      /* CI passes dedicated database variables directly. */
    }
    process.env.NODE_ENV = 'test';
    process.env.E2E_MODE = 'true';
    process.env.STRIPE_WEBHOOK_SECRET ??= 'whsec_e2e_test_secret';
    const databaseUrl =
      process.env.DATABASE_URL_TEST ?? process.env.DATABASE_URL;
    const databaseName = databaseUrl
      ? new URL(databaseUrl).pathname.replace(/^\//, '')
      : '';
    if (!/(?:e2e|test)$/i.test(databaseName)) {
      throw new Error(
        'Refusing to run browser E2E: set DATABASE_URL_TEST to a disposable database ending in "test" or "e2e".',
      );
    }
    await run(['run', 'db:deploy'], root);
    await run(['run', 'test:e2e'], root);
    await run(['run', 'db:seed:e2e'], root);
    await run(['exec', 'playwright', 'test'], root);
  } else if (command === 'db:reset') {
    await run(['run', 'db:reset'], root);
  } else {
    throw new Error('Use setup, dev, test, lint, e2e, or db:reset.');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
