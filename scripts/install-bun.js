const { spawnSync } = require('node:child_process');
const path = require('node:path');

// .npmrc turns install scripts off, so npm leaves a placeholder instead of the Bun binary.
// Bun's installer moves the binary, so a second run would download it again. Run it only once.
const bunDir = path.dirname(require.resolve('bun/package.json'));
const bunBinary = path.join(bunDir, 'bin', 'bun.exe');

if (spawnSync(bunBinary, ['--version'], { stdio: 'ignore' }).status !== 0) {
  const { status } = spawnSync(process.execPath, [path.join(bunDir, 'install.js')], {
    stdio: 'inherit',
  });
  process.exit(status ?? 1);
}
