import { createNeonDb } from '../src/lib/db.js';
import { migrate } from '../src/lib/schema.js';

// Neon recommends the direct (unpooled) connection for migrations.
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;

if (!url) {
    console.error('Set DATABASE_URL in .env first. (npm run dev sets up the local database itself.)');
    process.exit(1);
}

const files = await migrate(createNeonDb(url));
console.log(`Applied: ${files.join(', ')}`);
