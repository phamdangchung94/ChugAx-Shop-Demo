const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

// DATA_DIR can be set to a Railway persistent volume mount, e.g. /data
// Falls back to local ./data directory for development
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'crmtk.db');

// Ensure data directory exists
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const db = new Database(DB_PATH);

// Enable WAL mode for better performance
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Create tables
db.exec(`
  -- Tags with auto-generated hex colors
  CREATE TABLE IF NOT EXISTS tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    color TEXT NOT NULL DEFAULT '#6366f1'
  );

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    default_duration_days INTEGER DEFAULT 30,
    default_cost_price REAL DEFAULT 0,
    default_sell_price REAL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT DEFAULT (datetime('now', 'localtime'))
  );

  -- Many-to-many: products <-> tags
  CREATE TABLE IF NOT EXISTS product_tags (
    product_id INTEGER NOT NULL,
    tag_id INTEGER NOT NULL,
    PRIMARY KEY (product_id, tag_id),
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
    FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
  );

  -- Inventory (stock of accounts)
  CREATE TABLE IF NOT EXISTS inventory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tag_id INTEGER NOT NULL,
    account_data TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Sẵn sàng' CHECK(status IN ('Sẵn sàng', 'Đã bán', 'Đã đền bù', 'Lỗi')),
    order_id INTEGER,
    imported_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (tag_id) REFERENCES tags(id),
    FOREIGN KEY (order_id) REFERENCES orders(id)
  );

  CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone_email TEXT DEFAULT '',
    contact_link TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS partners (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('CTV', 'NCC', 'Ban_than')),
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    closer_id INTEGER,
    ctv_id INTEGER,
    ncc_id INTEGER,
    created_date TEXT NOT NULL DEFAULT (date('now', 'localtime')),
    duration_days INTEGER DEFAULT 30,
    expiry_date TEXT,
    fulfillment_status TEXT DEFAULT 'Mới tạo',
    customer_pay_status TEXT DEFAULT 'Chưa thanh toán',
    supplier_pay_status TEXT DEFAULT 'Chưa đối soát',
    actual_sell_price REAL DEFAULT 0,
    ncc_cost REAL DEFAULT 0,
    ctv_fee_type TEXT DEFAULT 'fixed' CHECK(ctv_fee_type IN ('fixed', 'percent')),
    ctv_fee_value REAL DEFAULT 0,
    ctv_fee_calculated REAL DEFAULT 0,
    profit REAL DEFAULT 0,
    credentials TEXT DEFAULT '',
    short_note TEXT DEFAULT '',
    internal_notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (customer_id) REFERENCES customers(id),
    FOREIGN KEY (product_id) REFERENCES products(id),
    FOREIGN KEY (closer_id) REFERENCES partners(id),
    FOREIGN KEY (ctv_id) REFERENCES partners(id),
    FOREIGN KEY (ncc_id) REFERENCES partners(id)
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  -- Message templates for quick sending
  CREATE TABLE IF NOT EXISTS message_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'general',
    sort_order INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now', 'localtime'))
  );

  -- Default settings
  INSERT OR IGNORE INTO settings (key, value) VALUES ('expiry_warning_days', '7');
`);

// --- Default message templates ---
try {
  const tplCount = db.prepare('SELECT COUNT(*) as cnt FROM message_templates').get();
  if (tplCount.cnt === 0) {
    const ins = db.prepare('INSERT INTO message_templates (name, content, category, sort_order) VALUES (?, ?, ?, ?)');
    ins.run('Gia hạn tài khoản', 'Dạ em chào anh/chị {customer_name},\nTài khoản {product_name} anh/chị mua bên em ngày {created_date} với chi phí {sell_price} sẽ hết hạn vào ngày {expiry_date}.\nKhông biết anh/chị trải nghiệm có tốt không và có muốn tiếp tục gia hạn để sử dụng không ạ? Cần hỗ trợ gì anh/chị cứ nhắn em nhé!', 'renewal', 1);
    ins.run('Bảo hành tài khoản', 'Dạ em chào anh/chị {customer_name},\nEm đã xử lý bảo hành cho tài khoản {product_name} của anh/chị. Thông tin tài khoản mới đã được cập nhật.\nAnh/chị kiểm tra lại giúp em nhé. Nếu cần hỗ trợ thêm cứ nhắn em ạ!', 'warranty', 2);
    ins.run('Chào hàng sản phẩm', 'Dạ em chào anh/chị {customer_name},\nBên em đang có chương trình ưu đãi cho sản phẩm {product_name}.\nAnh/chị có quan tâm không ạ? Em gửi chi tiết để anh/chị tham khảo nhé!', 'promotion', 3);
    ins.run('Xác nhận đơn hàng', 'Dạ em chào anh/chị {customer_name},\nĐơn hàng #{order_id} — {product_name} đã được tạo thành công.\nThông tin bàn giao sẽ được gửi sau khi thanh toán hoàn tất. Cảm ơn anh/chị ạ!', 'confirmation', 4);
    ins.run('Nhắc thanh toán', 'Dạ em chào anh/chị {customer_name},\nĐơn hàng #{order_id} — {product_name} hiện chưa được thanh toán đầy đủ.\nAnh/chị vui lòng thanh toán để em có thể tiếp tục xử lý giúp ạ. Cảm ơn anh/chị!', 'payment', 5);
    console.log('✅ Inserted default message templates');
  }
} catch (e) {
  // Templates table might not exist yet in older schemas, ignore
}

// --- Migration: upgrade inventory table to support 'Lỗi' status ---
try {
  const tableInfo = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='inventory'").get();
  if (tableInfo && tableInfo.sql && !tableInfo.sql.includes("'Lỗi'")) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS inventory_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tag_id INTEGER NOT NULL,
        account_data TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'Sẵn sàng' CHECK(status IN ('Sẵn sàng', 'Đã bán', 'Đã đền bù', 'Lỗi')),
        order_id INTEGER,
        imported_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (tag_id) REFERENCES tags(id),
        FOREIGN KEY (order_id) REFERENCES orders(id)
      );
      INSERT INTO inventory_new (id, tag_id, account_data, status, order_id, imported_at)
        SELECT id, tag_id, account_data, status, order_id, imported_at FROM inventory;
      DROP TABLE inventory;
      ALTER TABLE inventory_new RENAME TO inventory;
    `);
    console.log('✅ Migrated inventory table to support Lỗi status');
  }
} catch (e) {
  // Migration already done or not needed
}

// --- Migration: add cost_price to inventory ---
try {
  db.exec(`ALTER TABLE inventory ADD COLUMN cost_price REAL DEFAULT 0`);
  console.log('\u2705 Migrated inventory: added cost_price column');
} catch (e) {
  // Column already exists, ignore
}

// --- Performance indexes ---
try {
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_inventory_status ON inventory(status);
    CREATE INDEX IF NOT EXISTS idx_inventory_tag_id ON inventory(tag_id);
    CREATE INDEX IF NOT EXISTS idx_inventory_tag_status ON inventory(tag_id, status);
    CREATE INDEX IF NOT EXISTS idx_orders_created_date ON orders(created_date);
    CREATE INDEX IF NOT EXISTS idx_orders_customer_id ON orders(customer_id);
    CREATE INDEX IF NOT EXISTS idx_orders_product_id ON orders(product_id);
    CREATE INDEX IF NOT EXISTS idx_orders_expiry_date ON orders(expiry_date);
    CREATE INDEX IF NOT EXISTS idx_orders_ctv_id ON orders(ctv_id);
    CREATE INDEX IF NOT EXISTS idx_orders_ncc_id ON orders(ncc_id);
    CREATE INDEX IF NOT EXISTS idx_orders_closer_id ON orders(closer_id);
    CREATE INDEX IF NOT EXISTS idx_inventory_order_id ON inventory(order_id);
  `);
} catch (e) {
  // Indexes already exist, ignore
}

module.exports = db;
