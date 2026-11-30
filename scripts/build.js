// There is nothing to compile. This checks that every script parses and that the
// Vercel entry point loads.
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));

const files = ['src', 'scripts', 'public'].flatMap((dir) =>
    readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => join(dir, f)),
);
for (const file of files) {
    execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}

const { default: app } = await import('../src/app.js');
if (typeof app?.fetch !== 'function') throw new Error('src/app.js does not export an app');

console.log(`Build check passed: ${files.length} scripts parsed, app entry loads.`);
