// Runs every .sql file in this folder (idempotent). Add 002_xxx.sql later for changes.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const ssl =
    process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false;

(async () => {
    const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl });
    for (const f of fs
        .readdirSync(__dirname)
        .filter((f) => f.endsWith('.sql'))
        .sort()) {
        await p.query(fs.readFileSync(path.join(__dirname, f), 'utf8'));
        console.log('applied', f);
    }
    await p.end();
})().catch((e) => {
    console.error(e);
    process.exit(1);
});