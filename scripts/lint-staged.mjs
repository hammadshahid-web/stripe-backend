import { spawnSync } from 'node:child_process';
import path from 'node:path';

const files = process.argv.slice(2).map((file) => path.resolve(file));
const root = process.cwd();
const prettierCli = path.join(
  root,
  'node_modules',
  'prettier',
  'bin',
  'prettier.cjs',
);
const prettier = spawnSync(
  process.execPath,
  [prettierCli, '--write', ...files],
  {
    cwd: root,
    stdio: 'inherit',
  },
);
if (prettier.status !== 0) process.exit(prettier.status ?? 1);

const codeFiles = files.filter((file) => /\.(ts|tsx|js|jsx|mjs)$/.test(file));
if (!codeFiles.length) process.exit(0);
const oxlintCli = path.join(root, 'node_modules', 'oxlint', 'bin', 'oxlint');
const lint = spawnSync(
  process.execPath,
  [oxlintCli, '--type-aware', ...codeFiles],
  {
    cwd: root,
    stdio: 'inherit',
  },
);
process.exit(lint.status ?? 1);
