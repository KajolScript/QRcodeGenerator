// For the person who owns the keys: double-click SAVE-CLERK-KEYS.cmd.
// Reads the development keys that the Clerk CLI saved in .env.clerk.local and saves
// them in Vercel. The secret key is never printed or put on a command line.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));

if (!process.stdin.isTTY) {
    console.error('Double-click SAVE-CLERK-KEYS.cmd yourself.');
    process.exit(1);
}

const FILE = '.env.clerk.local';
const keys = existsSync(FILE) ? parseEnv(readFileSync(FILE, 'utf8')) : {};
if (!/^pk_test_/.test(keys.CLERK_PUBLISHABLE_KEY ?? '') || !/^sk_test_/.test(keys.CLERK_SECRET_KEY ?? '')) {
    console.error(`Clerk test keys were not found in ${FILE}. Ask for them to be pulled again.`);
    process.exit(1);
}

const answer = await new Promise((resolve) => {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    prompt.question('Save your Clerk test keys in Vercel? Type y and press Enter: ', (text) => {
        prompt.close();
        resolve(text.trim().toLowerCase());
    });
});
if (answer !== 'y') {
    console.log('Nothing was saved.');
    process.exit(0);
}

for (const [name, kind] of [
    ['CLERK_PUBLISHABLE_KEY', '--no-sensitive'],
    ['CLERK_SECRET_KEY', '--sensitive'],
]) {
    console.log(`\nSaving ${name}, please wait...`);
    // Only fixed text goes into the command. The value is passed as input.
    const result = spawnSync(
        `npx --yes vercel@68.0.0 env add ${name} --environment production ${kind} --force --yes`,
        { shell: true, input: keys[name], stdio: ['pipe', 'inherit', 'inherit'] },
    );
    if (result.status !== 0) {
        console.error(`\nCould not save ${name}. Copy the message above (it does not contain your key).`);
        process.exit(1);
    }
}
console.log('\nSUCCESS. Both Clerk keys are saved.');
