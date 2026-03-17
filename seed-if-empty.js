/**
 * seed-if-empty.js — Run seed-demo.js only if the database has no orders yet.
 * Used as a pre-start hook on Railway to auto-seed on first deploy.
 */
const path = require('path');
const fs = require('fs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'crmtk.db');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const forceReseed = process.env.FORCE_RESEED === '1';

if (forceReseed || !fs.existsSync(DB_PATH)) {
  if (forceReseed && fs.existsSync(DB_PATH)) {
    fs.unlinkSync(DB_PATH);
    if (fs.existsSync(DB_PATH + '-shm')) fs.unlinkSync(DB_PATH + '-shm');
    if (fs.existsSync(DB_PATH + '-wal')) fs.unlinkSync(DB_PATH + '-wal');
  }
  console.log('🌱 Seeding database...');
  require('./seed-demo.js');
} else {
  // Check if DB has data
  const Database = require('better-sqlite3');
  const db = new Database(DB_PATH);
  try {
    const row = db.prepare('SELECT COUNT(*) as c FROM orders').get();
    if (row.c === 0) {
      console.log('🌱 Database empty — running seed-demo.js...');
      db.close();
      // Delete empty DB so seed-demo.js can recreate
      fs.unlinkSync(DB_PATH);
      require('./seed-demo.js');
    } else {
      console.log(`✅ Database already has ${row.c} orders — skipping seed.`);
      db.close();
    }
  } catch (e) {
    console.log('🌱 Database error — re-seeding...', e.message);
    db.close();
    fs.unlinkSync(DB_PATH);
    require('./seed-demo.js');
  }
}
