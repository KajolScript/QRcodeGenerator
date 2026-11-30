// For the person who owns the keys: double-click SAVE-GOOGLE-SECRET.cmd.
// Uses the key file downloaded from Google (client_secret_*.json in Downloads), or a
// secret copied to the clipboard, and saves it in Vercel. The secret is never printed
// or put on a command line.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));

if (!process.stdin.isTTY) {
    console.error('Double-click SAVE-GOOGLE-SECRET.cmd yourself.');
    process.exit(1);
}

const ask = (text) => new Promise((resolve) => {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    prompt.question(text, (answer) => {
        prompt.close();
        resolve(answer.trim().toLowerCase());
    });
});
const powershell = (command) =>
    spawnSync('powershell.exe', ['-NoProfile', '-Command', command], { encoding: 'utf8' });

const SECRET = /^GOCSPX-[\w-]{20,}$/;
const CLIENT_ID = /^[\w-]+\.apps\.googleusercontent\.com$/;

// The newest Google web client file in the Downloads folder, if there is one.
function downloadedKeys() {
    const folder = join(homedir(), 'Downloads');
    if (!existsSync(folder)) return null;
    const files = readdirSync(folder)
        .filter((name) => /^client_secret.*\.json$/i.test(name))
        .map((name) => join(folder, name))
        .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    for (const file of files) {
        try {
            const web = JSON.parse(readFileSync(file, 'utf8')).web;
            if (SECRET.test(web?.client_secret) && CLIENT_ID.test(web?.client_id)) {
                return { file, id: web.client_id, secret: web.client_secret };
            }
        } catch {
            // Not a readable key file. Try the next one.
        }
    }
    return null;
}

function save(name, value, kind) {
    console.log(`\nSaving ${name}, please wait...`);
    const result = spawnSync(
        `npx --yes vercel@68.0.0 env add ${name} --environment production ${kind} --force --yes`,
        { shell: true, input: value, stdio: ['pipe', 'inherit', 'inherit'] },
    );
    if (result.status !== 0) {
        console.error('\nIt could not be saved. Copy the message above (it does not contain the secret).');
        process.exit(1);
    }
}

console.log('Download the key file from Google, or copy the new client secret.\n');

for (;;) {
    await ask('Press Enter when you have done one of these...');
    const keys = downloadedKeys();
    if (keys) {
        console.log(`\nFound a Google key file: ${keys.file}`);
        save('GOOGLE_CLIENT_ID', keys.id, '--no-sensitive');
        save('GOOGLE_CLIENT_SECRET', keys.secret, '--sensitive');
        console.log('\nSUCCESS. The Google keys are saved.');
        if ((await ask('Delete the downloaded key file, since it holds your secret? (y/n): ')) === 'y') {
            unlinkSync(keys.file);
            console.log('Key file deleted.');
        }
        break;
    }
    const copied = (powershell('Get-Clipboard -Raw').stdout ?? '').trim();
    if (SECRET.test(copied)) {
        save('GOOGLE_CLIENT_SECRET', copied, '--sensitive');
        powershell("Set-Clipboard -Value ' '");
        console.log('\nSUCCESS. The Google client secret is saved. Your clipboard was cleared.');
        break;
    }
    console.log('\nNo Google key file in Downloads, and no secret is copied. Try again.\n');
}
