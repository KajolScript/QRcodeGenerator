// Run this yourself in a terminal: npm run vercel:env
// Saves the three production settings in the linked Vercel project. Values are sent
// to the Vercel CLI as input, so they are not printed or put on a command line.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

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
            resolve(answer);
        });
        muted = hidden;
    });
}

// Only fixed text goes into the command. Secret values are passed as input.
const vercel = (command, input) =>
    spawnSync(`npx --yes vercel@68.0.0 ${command}`, { shell: true, input, stdio: [input === undefined ? 'inherit' : 'pipe', 'inherit', 'inherit'] }).status === 0;

const databaseUrl = parseEnv(readFileSync('.env', 'utf8')).DATABASE_URL;
if (!databaseUrl?.startsWith('postgres')) {
    console.error('DATABASE_URL is missing from .env. Run "neon env pull" first.');
    process.exit(1);
}

console.log('This saves DATABASE_URL, ADMIN_PASSWORD and SESSION_SECRET for Production,');
console.log('replacing any existing values with those names.\n');

let password;
for (;;) {
    password = await ask('Make up a NEW admin password (12+ characters, hidden as you type): ', { hidden: true });
    if (password.length < 12) console.log('Too short. Use at least 12 characters.\n');
    else if (password === 'local-test-password') console.log('That is the public test password. Choose another.\n');
    else if ((await ask('Type it again: ', { hidden: true })) !== password) console.log('They do not match.\n');
    else break;
}

const settings = [
    ['DATABASE_URL', databaseUrl],
    ['ADMIN_PASSWORD', password],
    ['SESSION_SECRET', randomBytes(32).toString('hex')],
];
for (const [name, value] of settings) {
    console.log(`\nSaving ${name}...`);
    if (!vercel(`env add ${name} --environment production --sensitive --force --yes`, value)) {
        console.error(`Could not save ${name}. Nothing after it was saved.`);
        process.exit(1);
    }
}

const answer = await ask('\nRemove the wrongly named "neondb_owner" setting from Vercel? (y/n): ');
if (answer.trim().toLowerCase() === 'y') {
    vercel('env rm neondb_owner --environment production --confirm-name neondb_owner');
}

console.log('\nCurrent settings (names only):');
vercel('env ls production');
console.log('\nDone. Keep your admin password somewhere safe.');
