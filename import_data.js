// Import CRM data from JSON files into local SQLite database
require('dotenv').config();
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'crmtk.db');

// First, run database.js to ensure schema exists
require('./server/database');

// Re-open the database
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = OFF'); // Temporarily disable for import

const tags = JSON.parse(fs.readFileSync('/tmp/crm_tags.json', 'utf8'));
const products = JSON.parse(fs.readFileSync('/tmp/crm_products.json', 'utf8'));
const customers = JSON.parse(fs.readFileSync('/tmp/crm_customers.json', 'utf8'));
const partners = JSON.parse(fs.readFileSync('/tmp/crm_partners.json', 'utf8'));
const orders = JSON.parse(fs.readFileSync('/tmp/crm_orders.json', 'utf8'));
const inventory = JSON.parse(fs.readFileSync('/tmp/crm_inventory.json', 'utf8'));
const settings = JSON.parse(fs.readFileSync('/tmp/crm_settings.json', 'utf8'));

const importAll = db.transaction(() => {
  // Clear existing data
  db.exec('DELETE FROM inventory');
  db.exec('DELETE FROM product_tags');
  db.exec('DELETE FROM orders');
  db.exec('DELETE FROM customers');
  db.exec('DELETE FROM partners');
  db.exec('DELETE FROM products');
  db.exec('DELETE FROM tags');
  db.exec('DELETE FROM settings');

  // 1. Tags
  const insertTag = db.prepare('INSERT INTO tags (id, name, color) VALUES (?, ?, ?)');
  for (const t of tags) {
    insertTag.run(t.id, t.name, t.color);
  }
  console.log(`✅ Tags: ${tags.length} imported`);

  // 2. Products
  const insertProduct = db.prepare('INSERT INTO products (id, name, default_duration_days, default_cost_price, default_sell_price, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const insertProductTag = db.prepare('INSERT OR IGNORE INTO product_tags (product_id, tag_id) VALUES (?, ?)');
  for (const p of products) {
    insertProduct.run(p.id, p.name, p.default_duration_days, p.default_cost_price, p.default_sell_price, p.created_at, p.updated_at);
    if (p.tags && p.tags.length) {
      for (const t of p.tags) {
        insertProductTag.run(p.id, t.id);
      }
    }
  }
  console.log(`✅ Products: ${products.length} imported`);

  // 3. Customers
  const insertCustomer = db.prepare('INSERT INTO customers (id, name, phone_email, contact_link, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const c of customers) {
    insertCustomer.run(c.id, c.name, c.phone_email || '', c.contact_link || '', c.notes || '', c.created_at, c.updated_at);
  }
  console.log(`✅ Customers: ${customers.length} imported`);

  // 4. Partners
  const insertPartner = db.prepare('INSERT INTO partners (id, name, type, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
  for (const p of partners) {
    insertPartner.run(p.id, p.name, p.type, p.notes || '', p.created_at, p.updated_at);
  }
  console.log(`✅ Partners: ${partners.length} imported`);

  // 5. Orders
  const insertOrder = db.prepare(`INSERT INTO orders (id, customer_id, product_id, closer_id, ctv_id, ncc_id,
    created_date, duration_days, expiry_date, fulfillment_status, customer_pay_status, supplier_pay_status,
    actual_sell_price, ncc_cost, ctv_fee_type, ctv_fee_value, ctv_fee_calculated, profit,
    credentials, short_note, internal_notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const o of orders) {
    insertOrder.run(
      o.id, o.customer_id, o.product_id, o.closer_id || null, o.ctv_id || null, o.ncc_id || null,
      o.created_date, o.duration_days, o.expiry_date, o.fulfillment_status, o.customer_pay_status, o.supplier_pay_status,
      o.actual_sell_price, o.ncc_cost, o.ctv_fee_type || 'fixed', o.ctv_fee_value || 0, o.ctv_fee_calculated || 0, o.profit || 0,
      o.credentials || '', o.short_note || '', o.internal_notes || '', o.created_at, o.updated_at
    );
  }
  console.log(`✅ Orders: ${orders.length} imported`);

  // 6. Inventory
  const insertInventory = db.prepare('INSERT INTO inventory (id, tag_id, account_data, status, order_id, imported_at) VALUES (?, ?, ?, ?, ?, ?)');
  for (const i of inventory) {
    insertInventory.run(i.id, i.tag_id, i.account_data || '', i.status, i.order_id || null, i.imported_at);
  }
  console.log(`✅ Inventory: ${inventory.length} imported`);

  // 7. Settings
  const insertSetting = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
  for (const [key, value] of Object.entries(settings)) {
    insertSetting.run(key, String(value));
  }
  console.log(`✅ Settings: ${Object.keys(settings).length} imported`);

  // Reset autoincrement sequences
  db.exec("DELETE FROM sqlite_sequence");
  const maxTag = db.prepare("SELECT MAX(id) as m FROM tags").get();
  const maxProduct = db.prepare("SELECT MAX(id) as m FROM products").get();
  const maxCustomer = db.prepare("SELECT MAX(id) as m FROM customers").get();
  const maxPartner = db.prepare("SELECT MAX(id) as m FROM partners").get();
  const maxOrder = db.prepare("SELECT MAX(id) as m FROM orders").get();
  const maxInv = db.prepare("SELECT MAX(id) as m FROM inventory").get();
  db.exec(`INSERT INTO sqlite_sequence (name, seq) VALUES ('tags', ${maxTag.m || 0})`);
  db.exec(`INSERT INTO sqlite_sequence (name, seq) VALUES ('products', ${maxProduct.m || 0})`);
  db.exec(`INSERT INTO sqlite_sequence (name, seq) VALUES ('customers', ${maxCustomer.m || 0})`);
  db.exec(`INSERT INTO sqlite_sequence (name, seq) VALUES ('partners', ${maxPartner.m || 0})`);
  db.exec(`INSERT INTO sqlite_sequence (name, seq) VALUES ('orders', ${maxOrder.m || 0})`);
  db.exec(`INSERT INTO sqlite_sequence (name, seq) VALUES ('inventory', ${maxInv.m || 0})`);
});

try {
  importAll();
  console.log('\n🎉 Import complete!');
} catch (e) {
  console.error('❌ Import failed:', e.message);
  process.exit(1);
}

db.close();
