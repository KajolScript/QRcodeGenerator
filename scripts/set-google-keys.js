// Run this yourself in a terminal: npm run google:keys
// Saves the two Google sign-in settings in the linked Vercel project. Values are sent
// to the Vercel CLI as input, so they are not put on a command line.
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));

if (!process.stdin.isTTY) {
    console.error('Run this yourself in an interactive terminal.');
    process.exit(1);
}

function ask(question, { hidden = false } = {}) {
    let muted = false;
    const output = new Writable({
        write(chunk, encoding, done) {
            if (!muted) process.stdout.write(chunk, encoding);
            done();
        },
    });
    const prompt = createInterface({ input: process.stdin, output, terminal: true });
    return new Promise((resolve) => {
        prompt.question(question, (answer) => {
            prompt.close();
            if (hidden) process.stdout.write('\n');
            resolve(answer.trim());
        });
        muted = hidden;
    });
}

async function askUntil(question, isValid, advice, options) {
    for (;;) {
        const value = await ask(question, options);
        if (isValid(value)) return value;
        console.log(`${advice}\n`);
    }
}

const clientId = await askUntil(
    'Paste the Google Client ID, then press Enter: ',
    (v) => /^[\w-]+\.apps\.googleusercontent\.com$/.test(v),
    'That is not a client ID. It ends with .apps.googleusercontent.com',
);
const clientSecret = await askUntil(
    'Paste the NEW Client secret (hidden), then press Enter: ',
    (v) => v.length >= 20 && !/\s/.test(v) && !v.includes('apps.googleusercontent.com'),
    'That does not look like a client secret. Copy it again.',
    { hidden: true },
);

for (const [name, value, kind] of [
    ['GOOGLE_CLIENT_ID', clientId, '--no-sensitive'],
    ['GOOGLE_CLIENT_SECRET', clientSecret, '--sensitive'],
]) {
    console.log(`\nSaving ${name}...`);
    // Only fixed text goes into the command. The value is passed as input.
    const result = spawnSync(
        `npx --yes vercel@68.0.0 env add ${name} --environment production ${kind} --force --yes`,
        { shell: true, input: value, stdio: ['pipe', 'inherit', 'inherit'] },
    );
    if (result.status !== 0) {
        console.error(`Could not save ${name}.`);
        process.exit(1);
    }
}

console.log('\nDone. Both Google settings are saved.');
