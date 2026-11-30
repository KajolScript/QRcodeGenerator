import { createNeonDb } from '../src/lib/db.js';
import { migrate } from '../src/lib/schema.js';

if (!process.env.DATABASE_URL) {
    console.error('Set DATABASE_URL in .env first. (npm run dev sets up the local database itself.)');
    process.exit(1);
}

const files = await migrate(createNeonDb(process.env.DATABASE_URL));
console.log(`Applied: ${files.join(', ')}`);
