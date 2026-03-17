// ChugAx Shop — CRM & Inventory Management
require('dotenv').config();
const express = require('express');
const session = require('express-session');
const compression = require('compression');
const crypto = require('crypto');
const path = require('path');
const rateLimit = require('express-rate-limit');
const db = require('./database');

const app = express();
const PORT = process.env.PORT || 3001;
const IS_PROD = process.env.NODE_ENV === 'production';

// ---- Credentials from .env (or Railway env vars) ----
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'changeme';
const SESSION_SECRET = process.env.SESSION_SECRET || 'chugax-shop-change-in-prod-2026';

if (IS_PROD && (
    !process.env.ADMIN_USERNAME ||
    !process.env.ADMIN_PASSWORD ||
    !process.env.SESSION_SECRET
)) {
    throw new Error('Missing required environment variables in production');
}
if (ADMIN_USERNAME === 'admin' || ADMIN_PASSWORD === 'changeme') {
    console.warn('⚠️ Using default admin credentials. Set ADMIN_USERNAME / ADMIN_PASSWORD in .env');
}

app.disable('x-powered-by');
app.use(compression());
app.use((req, res, next) => {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    next();
});
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

// ---- Health check (for Railway) ----
app.get('/health', (req, res) => res.json({ status: 'ok', app: 'ChugAx Shop' }));

// ---- Session middleware ----
if (IS_PROD) app.set('trust proxy', 1);
app.use(session({
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 ngày
        httpOnly: true,
        sameSite: 'lax',
        secure: IS_PROD
    }
}));

// ---- Login routes (before static / auth guard) ----
app.get('/login', (req, res) => {
    if (req.session.authenticated) return res.redirect('/');
    res.sendFile(path.join(__dirname, '..', 'dist', 'login.html'));
});

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 phút
    max: 10,
    handler: (req, res) => res.redirect('/login?locked=1'),
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.method !== 'POST',
});

app.post('/login', loginLimiter, (req, res) => {
    const { username, password } = req.body;
    const u = String(username || '');
    const p = String(password || '');
    // Timing-safe comparison to prevent timing attacks
    const usernameMatch = u.length === ADMIN_USERNAME.length &&
        crypto.timingSafeEqual(Buffer.from(u), Buffer.from(ADMIN_USERNAME));
    const passwordMatch = p.length === ADMIN_PASSWORD.length &&
        crypto.timingSafeEqual(Buffer.from(p), Buffer.from(ADMIN_PASSWORD));
    if (usernameMatch && passwordMatch) {
        req.session.authenticated = true;
        req.session.save(() => res.redirect('/'));
    } else {
        res.redirect('/login?error=1');
    }
});

app.get('/logout', (req, res) => {
    req.session.destroy(() => res.redirect('/login'));
});

// ---- Auth guard: protect everything except /login ----
function requireAuth(req, res, next) {
    if (req.session.authenticated) return next();
    // For API calls, return 401 JSON; for page requests redirect to login
    const isApiCall = req.originalUrl.startsWith('/api/');
    if (isApiCall) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    res.redirect('/login');
}

app.get('/index.html', requireAuth, (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'dist', 'index.html'));
});

// Serve static files: HTML no-cache, JS/CSS cached 1 day
app.use(express.static(path.join(__dirname, '..', 'dist'), {
    index: false,
    maxAge: IS_PROD ? '1d' : 0,
    etag: IS_PROD,
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
    }
}));

// Apply auth guard to all API routes
app.use('/api', requireAuth);

function formatLocalDate(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function todayLocalDate() {
    return formatLocalDate(new Date());
}

function addDaysToYmd(ymd, daysToAdd) {
    const [y, m, d] = String(ymd).split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + Number(daysToAdd || 0));
    return formatLocalDate(dt);
}

function normalizeHttpUrl(value) {
    if (!value) return '';
    const text = String(value).trim();
    if (!text) return '';
    try {
        const u = new URL(text);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
        return u.toString();
    } catch {
        return '';
    }
}

// Shared CSV escape — prevents formula injection
function escapeCsv(v) {
    if (v == null) return '""';
    const str = String(v);
    const safe = str.replace(/"/g, '""');
    if (/^[=+\-@\t\r]/.test(str)) return `"'${safe}"`;
    return `"${safe}"`;
}

// ==================== HELPER: Generate unique tag color ====================
function generateTagColor() {
    const existingColors = db.prepare('SELECT color FROM tags').all().map(r => r.color);
    const palette = [
        '#6366f1', '#8b5cf6', '#a855f7', '#d946ef', '#ec4899', '#f43f5e',
        '#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#22c55e',
        '#10b981', '#14b8a6', '#06b6d4', '#0ea5e9', '#3b82f6', '#2563eb',
        '#7c3aed', '#c026d3', '#e11d48', '#db2777', '#9333ea', '#4f46e5',
        '#0891b2', '#0d9488', '#059669', '#16a34a', '#ca8a04', '#d97706',
        '#ea580c', '#dc2626', '#9f1239', '#be185d', '#7e22ce', '#6d28d9',
        '#4338ca', '#1d4ed8', '#1e40af', '#0369a1', '#0e7490', '#047857'
    ];
    for (const c of palette) {
        if (!existingColors.includes(c)) return c;
    }
    // Fallback: generate random
    const r = () => Math.floor(Math.random() * 200 + 55).toString(16).padStart(2, '0');
    let color;
    do { color = `#${r()}${r()}${r()}`; } while (existingColors.includes(color));
    return color;
}

// ==================== TAGS ====================
app.get('/api/tags', (req, res) => {
    // Single query with aggregation — avoids N+1
    const rows = db.prepare(`
        SELECT t.*, COUNT(CASE WHEN i.status='Sẵn sàng' THEN 1 END) as available_stock
        FROM tags t
        LEFT JOIN inventory i ON i.tag_id = t.id
        GROUP BY t.id
        ORDER BY t.name
    `).all();
    res.json(rows);
});

app.post('/api/tags', (req, res) => {
    const { name } = req.body;
    if (!name) return res.status(400).json({ error: 'Name required' });
    const existing = db.prepare('SELECT id FROM tags WHERE name=?').get(name.trim());
    if (existing) return res.json({ id: existing.id });
    const color = generateTagColor();
    const result = db.prepare('INSERT INTO tags (name, color) VALUES (?, ?)').run(name.trim(), color);
    res.json({ id: result.lastInsertRowid, color });
});

app.delete('/api/tags/:id', (req, res) => {
    try {
        db.prepare('DELETE FROM tags WHERE id=?').run(req.params.id);
        res.json({ success: true });
    } catch (e) {
        if (String(e.code).includes('SQLITE_CONSTRAINT')) {
            return res.status(409).json({ error: 'Tag đang được sử dụng trong sản phẩm hoặc kho hàng' });
        }
        return res.status(500).json({ error: 'Lỗi hệ thống, vui lòng thử lại' });
    }
});

// ==================== PRODUCTS ====================
app.get('/api/products', (req, res) => {
    const { search, tag_id } = req.query;
    let query = 'SELECT p.* FROM products p';
    const conditions = [];
    const params = [];

    if (tag_id) {
        query += ' INNER JOIN product_tags pt ON p.id = pt.product_id';
        conditions.push('pt.tag_id = ?');
        params.push(tag_id);
    }
    if (search) {
        conditions.push('p.name LIKE ?');
        params.push(`%${search}%`);
    }
    if (conditions.length) query += ' WHERE ' + conditions.join(' AND ');
    query += ' ORDER BY p.created_at DESC';

    const rows = db.prepare(query).all(...params);
    // Attach tags for all products in a single query (avoid N+1)
    if (rows.length) {
        const productIds = rows.map(r => r.id);
        const placeholders = productIds.map(() => '?').join(',');
        const allTags = db.prepare(`SELECT pt.product_id, t.id, t.name, t.color FROM tags t
        INNER JOIN product_tags pt ON t.id = pt.tag_id WHERE pt.product_id IN (${placeholders})`).all(...productIds);
        const tagsByProduct = {};
        for (const t of allTags) {
            if (!tagsByProduct[t.product_id]) tagsByProduct[t.product_id] = [];
            tagsByProduct[t.product_id].push({ id: t.id, name: t.name, color: t.color });
        }
        res.json(rows.map(r => ({ ...r, tags: tagsByProduct[r.id] || [] })));
    } else {
        res.json([]);
    }
});

app.post('/api/products', (req, res) => {
    const { name, tag_ids, default_duration_days, default_cost_price, default_sell_price } = req.body;
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'Tên sản phẩm không được để trống' });
    const result = db.prepare(`INSERT INTO products (name, default_duration_days, default_cost_price, default_sell_price)
    VALUES (?, ?, ?, ?)`).run(String(name).trim(), default_duration_days || 30, default_cost_price || 0, default_sell_price || 0);
    const pid = result.lastInsertRowid;
    if (tag_ids && tag_ids.length) {
        const ins = db.prepare('INSERT OR IGNORE INTO product_tags (product_id, tag_id) VALUES (?, ?)');
        for (const tid of tag_ids) ins.run(pid, tid);
    }
    res.json({ id: pid });
});

app.put('/api/products/:id', (req, res) => {
    const { name, tag_ids, default_duration_days, default_cost_price, default_sell_price } = req.body;
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'Tên sản phẩm không được trống' });
    db.prepare(`UPDATE products SET name=?, default_duration_days=?, default_cost_price=?, default_sell_price=?,
    updated_at=datetime('now','localtime') WHERE id=?`)
        .run(String(name).trim(), default_duration_days, default_cost_price, default_sell_price, req.params.id);
    // Rebuild tags
    db.prepare('DELETE FROM product_tags WHERE product_id=?').run(req.params.id);
    if (tag_ids && tag_ids.length) {
        const ins = db.prepare('INSERT OR IGNORE INTO product_tags (product_id, tag_id) VALUES (?, ?)');
        for (const tid of tag_ids) ins.run(req.params.id, tid);
    }
    res.json({ success: true });
});

app.delete('/api/products/:id', (req, res) => {
    try {
        db.prepare('DELETE FROM products WHERE id=?').run(req.params.id);
        res.json({ success: true });
    } catch (e) {
        if (String(e.code).includes('SQLITE_CONSTRAINT')) {
            return res.status(409).json({ error: 'Không thể xóa sản phẩm đã có đơn hàng liên quan' });
        }
        return res.status(500).json({ error: 'Lỗi hệ thống, vui lòng thử lại' });
    }
});

// ==================== INVENTORY ====================
app.get('/api/inventory', (req, res) => {
    const { tag_id, status, search } = req.query;
    let query = `SELECT i.*, t.name as tag_name, t.color as tag_color, o.id as linked_order_id
    FROM inventory i LEFT JOIN tags t ON i.tag_id = t.id LEFT JOIN orders o ON i.order_id = o.id`;
    const conditions = [];
    const params = [];
    if (tag_id) { conditions.push('i.tag_id = ?'); params.push(tag_id); }
    if (status) { conditions.push('i.status = ?'); params.push(status); }
    if (search) { conditions.push('i.account_data LIKE ?'); params.push(`%${search}%`); }
    const whereClause = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
    query += whereClause;
    query += ' ORDER BY i.imported_at DESC';

    // Pagination support with total count
    const limit = Math.min(parseInt(req.query.limit, 10) || 200, 1000);
    const offset = parseInt(req.query.offset, 10) || 0;
    const countQuery = `SELECT COUNT(*) as total FROM inventory i` + whereClause;
    const total = db.prepare(countQuery).get(...params.slice()).total;
    query += ' LIMIT ? OFFSET ?';
    params.push(limit, offset);

    const data = db.prepare(query).all(...params);
    if (req.query.paginated === '1') {
        res.json({ data, total, limit, offset });
    } else {
        res.json(data);
    }
});

app.post('/api/inventory/bulk', (req, res) => {
    const { tag_id, data_text, cost_price } = req.body;
    if (!tag_id || !data_text) return res.status(400).json({ error: 'tag_id and data_text required' });
    const lines = data_text.split('\n').map(l => l.trim()).filter(Boolean);
    // Resolve cost: use provided cost or fall back to product's default_cost_price for this tag
    let resolvedCost = parseFloat(cost_price) || 0;
    if (!resolvedCost) {
        const product = db.prepare(`
            SELECT p.default_cost_price 
            FROM products p 
            INNER JOIN product_tags pt ON pt.product_id = p.id 
            WHERE pt.tag_id = ? 
            LIMIT 1
        `).get(tag_id);
        resolvedCost = product?.default_cost_price || 0;
    }
    const stmt = db.prepare('INSERT INTO inventory (tag_id, account_data, cost_price) VALUES (?, ?, ?)');
    let count = 0;
    const insertMany = db.transaction(() => {
        for (const line of lines) {
            stmt.run(tag_id, line, resolvedCost);
            count++;
        }
    });
    insertMany();
    res.json({ imported: count, cost_per_item: resolvedCost });
});

app.get('/api/inventory/available/:tagId', (req, res) => {
    const count = db.prepare("SELECT COUNT(*) as cnt FROM inventory WHERE tag_id=? AND status='Sẵn sàng'")
        .get(req.params.tagId);
    res.json({ count: count.cnt });
});

app.post('/api/inventory/pick-preview', (req, res) => {
    const { tag_ids, exclude_ids, count } = req.body;
    const ids = Array.isArray(tag_ids) ? tag_ids.map(Number).filter(Boolean) : [];
    const excludeIds = Array.isArray(exclude_ids) ? exclude_ids.map(Number).filter(Boolean) : [];
    const n = Math.max(1, Number(count) || 1);
    if (!ids.length) return res.status(400).json({ error: 'tag_ids required' });
    const placeholders = ids.map(() => '?').join(',');
    const excludeSql = excludeIds.length ? ` AND id NOT IN (${excludeIds.map(() => '?').join(',')})` : '';
    const stmt = db.prepare(`
      SELECT id, tag_id, account_data, COALESCE(cost_price, 0) as cost_price
      FROM inventory
      WHERE tag_id IN (${placeholders}) AND status='Sẵn sàng'${excludeSql}
      ORDER BY imported_at ASC
      LIMIT ?
    `);
    const picked = stmt.all(...ids, ...excludeIds, n);
    const total_cost = picked.reduce((s, i) => s + (i.cost_price || 0), 0);
    res.json({ picked, total_cost });
});

app.post('/api/inventory/pick', (req, res) => {
    const { tag_id, tag_ids, order_id, count, purpose } = req.body;
    // purpose: 'sold' or 'warranty'
    const status = purpose === 'warranty' ? 'Đã đền bù' : 'Đã bán';
    if (status === 'Đã bán' && !order_id) {
        return res.status(400).json({ error: 'order_id required when picking for sold status' });
    }
    const n = Math.max(1, Number(count) || 1);
    const ids = Array.isArray(tag_ids) ? tag_ids.map(Number).filter(Boolean) : (tag_id ? [Number(tag_id)] : []);
    if (!ids.length) return res.status(400).json({ error: 'tag_id or tag_ids required' });
    const placeholders = ids.map(() => '?').join(',');

    // Use transaction to prevent race condition (concurrent picks of same item)
    const pickTx = db.transaction(() => {
        const items = db.prepare(`
          SELECT id, account_data FROM inventory
          WHERE tag_id IN (${placeholders}) AND status='Sẵn sàng'
          ORDER BY imported_at ASC LIMIT ?
        `).all(...ids, n);
        if (items.length === 0) {
            const err = new Error('No stock available');
            err.code = 'NO_STOCK';
            throw err;
        }
        const updateStmt = db.prepare("UPDATE inventory SET status=?, order_id=? WHERE id=? AND status='Sẵn sàng'");
        for (const item of items) {
            const result = updateStmt.run(status, order_id, item.id);
            if (result.changes !== 1) {
                const err = new Error('Tài khoản vừa được chọn bởi session khác, vui lòng thử lại');
                err.code = 'RACE_CONDITION';
                throw err;
            }
        }
        return items;
    });

    try {
        const picked = pickTx();
        res.json({ picked });
    } catch (e) {
        if (e.code === 'NO_STOCK') return res.status(404).json({ error: 'Không còn hàng trong kho' });
        if (e.code === 'RACE_CONDITION') return res.status(409).json({ error: e.message });
        return res.status(500).json({ error: 'Lỗi hệ thống, vui lòng thử lại' });
    }
});

app.put('/api/inventory/:id', (req, res) => {
    const { status, order_id, account_data } = req.body;
    const sets = [];
    const params = [];
    if (status !== undefined) { sets.push('status=?'); params.push(status); }
    if (order_id !== undefined) { sets.push('order_id=?'); params.push(order_id); }
    if (account_data !== undefined) {
        const sanitized = String(account_data).substring(0, 5000).replace(/<[^>]*>/g, '');
        sets.push('account_data=?');
        params.push(sanitized);
    }
    if (sets.length) {
        params.push(req.params.id);
        db.prepare(`UPDATE inventory SET ${sets.join(',')} WHERE id=?`).run(...params);
    }
    res.json({ success: true });
});

app.delete('/api/inventory/:id', (req, res) => {
    try {
        db.prepare('DELETE FROM inventory WHERE id=?').run(req.params.id);
        res.json({ success: true });
    } catch (e) {
        if (String(e.code).includes('SQLITE_CONSTRAINT')) {
            return res.status(409).json({ error: 'Không thể xóa tài khoản kho đã gắn với đơn hàng' });
        }
        return res.status(500).json({ error: 'Lỗi hệ thống, vui lòng thử lại' });
    }
});

// ==================== CUSTOMERS ====================
app.get('/api/customers', (req, res) => {
    const { search } = req.query;
    let query = 'SELECT * FROM customers';
    const params = [];
    if (search) {
        query += ' WHERE name LIKE ? OR phone_email LIKE ?';
        params.push(`%${search}%`, `%${search}%`);
    }
    query += ' ORDER BY created_at DESC';
    res.json(db.prepare(query).all(...params));
});

app.post('/api/customers', (req, res) => {
    const { name, phone_email, contact_link, notes } = req.body;
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'Tên khách hàng không được để trống' });
    const safeContactLink = normalizeHttpUrl(contact_link);
    const result = db.prepare(`INSERT INTO customers (name, phone_email, contact_link, notes) VALUES (?, ?, ?, ?)`)
        .run(String(name).trim(), phone_email || '', safeContactLink, notes || '');
    res.json({ id: result.lastInsertRowid, name });
});

app.put('/api/customers/:id', (req, res) => {
    const { name, phone_email, contact_link, notes } = req.body;
    const safeContactLink = normalizeHttpUrl(contact_link);
    db.prepare(`UPDATE customers SET name=?, phone_email=?, contact_link=?, notes=?, updated_at=datetime('now','localtime') WHERE id=?`)
        .run(name, phone_email || '', safeContactLink, notes || '', req.params.id);
    res.json({ success: true });
});

app.delete('/api/customers/:id', (req, res) => {
    try {
        db.prepare('DELETE FROM customers WHERE id=?').run(req.params.id);
        res.json({ success: true });
    } catch (e) {
        if (String(e.code).includes('SQLITE_CONSTRAINT')) {
            return res.status(409).json({ error: 'Không thể xóa khách hàng đã có đơn hàng liên quan' });
        }
        return res.status(500).json({ error: 'Lỗi hệ thống, vui lòng thử lại' });
    }
});

// ==================== PARTNERS ====================
app.get('/api/partners', (req, res) => {
    const { type, search } = req.query;
    let query = 'SELECT * FROM partners';
    const conditions = [];
    const params = [];
    if (type) { conditions.push('type = ?'); params.push(type); }
    if (search) { conditions.push('name LIKE ?'); params.push(`%${search}%`); }
    if (conditions.length) query += ' WHERE ' + conditions.join(' AND ');
    query += ' ORDER BY created_at DESC';
    res.json(db.prepare(query).all(...params));
});

app.post('/api/partners', (req, res) => {
    const { name, type, notes } = req.body;
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'Tên đối tác không được để trống' });
    const VALID_TYPES = ['CTV', 'NCC', 'Ban_than'];
    if (!type || !VALID_TYPES.includes(type)) return res.status(400).json({ error: 'Loại đối tác không hợp lệ' });
    const result = db.prepare(`INSERT INTO partners (name, type, notes) VALUES (?, ?, ?)`)
        .run(String(name).trim(), type, notes || '');
    res.json({ id: result.lastInsertRowid });
});

app.put('/api/partners/:id', (req, res) => {
    const { name, type, notes } = req.body;
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'Tên đối tác không được trống' });
    const VALID_TYPES = ['CTV', 'NCC', 'Ban_than'];
    if (type && !VALID_TYPES.includes(type)) return res.status(400).json({ error: 'Loại đối tác không hợp lệ' });
    db.prepare(`UPDATE partners SET name=?, type=?, notes=?, updated_at=datetime('now','localtime') WHERE id=?`)
        .run(String(name).trim(), type, notes || '', req.params.id);
    res.json({ success: true });
});

app.delete('/api/partners/:id', (req, res) => {
    try {
        db.prepare('DELETE FROM partners WHERE id=?').run(req.params.id);
        res.json({ success: true });
    } catch (e) {
        if (String(e.code).includes('SQLITE_CONSTRAINT')) {
            return res.status(409).json({ error: 'Không thể xóa đối tác đã có đơn hàng liên quan' });
        }
        return res.status(500).json({ error: 'Lỗi hệ thống, vui lòng thử lại' });
    }
});

// ==================== ORDERS ====================
const ORDER_LIST_QUERY = `
  SELECT o.*,
    c.name as customer_name, c.phone_email as customer_phone, c.contact_link as customer_contact,
    p.name as product_name,
    cl.name as closer_name, cl.type as closer_type,
    ctv.name as ctv_name,
    ncc.name as ncc_name
  FROM orders o
  LEFT JOIN customers c ON o.customer_id = c.id
  LEFT JOIN products p ON o.product_id = p.id
  LEFT JOIN partners cl ON o.closer_id = cl.id
  LEFT JOIN partners ctv ON o.ctv_id = ctv.id
  LEFT JOIN partners ncc ON o.ncc_id = ncc.id
`;

function attachOrderTags(orders) {
    if (!orders.length) return orders;
    // Batch query — avoids N+1
    const productIds = [...new Set(orders.map(o => o.product_id).filter(Boolean))];
    if (!productIds.length) return orders.map(o => ({ ...o, product_tags: [] }));
    const placeholders = productIds.map(() => '?').join(',');
    const tags = db.prepare(`SELECT pt.product_id, t.id, t.name, t.color FROM tags t
        INNER JOIN product_tags pt ON t.id = pt.tag_id WHERE pt.product_id IN (${placeholders})`)
        .all(...productIds);
    const tagsByProduct = {};
    tags.forEach(t => {
        if (!tagsByProduct[t.product_id]) tagsByProduct[t.product_id] = [];
        tagsByProduct[t.product_id].push({ id: t.id, name: t.name, color: t.color });
    });
    return orders.map(o => ({ ...o, product_tags: tagsByProduct[o.product_id] || [] }));
}

function toUniqueIntIds(values) {
    if (!Array.isArray(values)) return [];
    return [...new Set(values.map(v => Number(v)).filter(Boolean))];
}

function linkInventoryToOrder(orderId, inventoryIds) {
    const ids = toUniqueIntIds(inventoryIds);
    if (!ids.length) return;
    const updateInv = db.prepare("UPDATE inventory SET status='Đã bán', order_id=? WHERE id=? AND status='Sẵn sàng'");
    for (const invId of ids) {
        const result = updateInv.run(orderId, invId);
        if (result.changes !== 1) {
            throw new Error(`Tài khoản kho #${invId} không còn sẵn sàng`);
        }
    }
    // Auto-set NCC status to 'Kho có sẵn' only when still in initial state
    db.prepare("UPDATE orders SET supplier_pay_status='Kho có sẵn' WHERE id=? AND supplier_pay_status='Chưa đối soát'").run(orderId);
}

app.get('/api/orders', (req, res) => {
    const { tag_id, fulfillment_status, customer_pay_status, supplier_pay_status, ctv_id, ncc_id, search } = req.query;
    let query = ORDER_LIST_QUERY;
    const conditions = [];
    const params = [];

    if (tag_id) {
        conditions.push('o.product_id IN (SELECT product_id FROM product_tags WHERE tag_id = ?)');
        params.push(tag_id);
    }
    if (fulfillment_status) { conditions.push('o.fulfillment_status = ?'); params.push(fulfillment_status); }
    if (customer_pay_status) { conditions.push('o.customer_pay_status = ?'); params.push(customer_pay_status); }
    if (supplier_pay_status) { conditions.push('o.supplier_pay_status = ?'); params.push(supplier_pay_status); }
    if (ctv_id) { conditions.push('o.ctv_id = ?'); params.push(ctv_id); }
    if (ncc_id) { conditions.push('o.ncc_id = ?'); params.push(ncc_id); }
    if (search) {
        const searchId = parseInt(search, 10);
        if (searchId > 0 && String(searchId) === search.trim()) {
            conditions.push('(c.name LIKE ? OR p.name LIKE ? OR o.short_note LIKE ? OR o.id = ?)');
            params.push(`%${search}%`, `%${search}%`, `%${search}%`, searchId);
        } else {
            conditions.push('(c.name LIKE ? OR p.name LIKE ? OR o.short_note LIKE ?)');
            params.push(`%${search}%`, `%${search}%`, `%${search}%`);
        }
    }

    const whereClause = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
    query += whereClause;
    query += ' ORDER BY o.created_at DESC';

    // Pagination support with total count
    const limit = Math.min(parseInt(req.query.limit, 10) || 200, 1000);
    const offset = parseInt(req.query.offset, 10) || 0;
    const countQuery = `SELECT COUNT(*) as total FROM orders o
      LEFT JOIN customers c ON o.customer_id = c.id
      LEFT JOIN products p ON o.product_id = p.id
      LEFT JOIN partners ctv ON o.ctv_id = ctv.id` + whereClause;
    const total = db.prepare(countQuery).get(...params.slice()).total;
    query += ' LIMIT ? OFFSET ?';
    params.push(limit, offset);

    const rows = db.prepare(query).all(...params);
    const data = attachOrderTags(rows);
    // Return paginated response if client requests it
    if (req.query.paginated === '1') {
        res.json({ data, total, limit, offset });
    } else {
        res.json(data);
    }
});

app.get('/api/orders/:id', (req, res) => {
    const row = db.prepare(ORDER_LIST_QUERY + ' WHERE o.id = ?').get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Not found' });
    const result = attachOrderTags([row])[0];
    // Also get linked inventory items
    result.inventory_items = db.prepare(`SELECT i.*, t.name as tag_name FROM inventory i
    LEFT JOIN tags t ON i.tag_id = t.id WHERE i.order_id = ?`).all(req.params.id);
    res.json(result);
});

app.post('/api/orders', (req, res) => {
    const { customer_id, product_id, closer_id, ctv_id, ncc_id, created_date, duration_days,
        actual_sell_price, ncc_cost, ctv_fee_type, ctv_fee_value, credentials,
        short_note, internal_notes, inventory_ids } = req.body;

    // Validate required fields
    if (!customer_id) return res.status(400).json({ error: 'Thiếu thông tin khách hàng' });
    if (!product_id) return res.status(400).json({ error: 'Thiếu thông tin sản phẩm' });
    if (!db.prepare('SELECT id FROM customers WHERE id=?').get(customer_id))
        return res.status(400).json({ error: 'Khách hàng không tồn tại' });
    if (!db.prepare('SELECT id FROM products WHERE id=?').get(product_id))
        return res.status(400).json({ error: 'Sản phẩm không tồn tại' });

    const cDate = created_date || todayLocalDate();
    const dur = Number(duration_days) || 30;
    const expiry_date = addDaysToYmd(cDate, dur);

    const sellPrice = parseFloat(actual_sell_price) || 0;
    const nccCost = parseFloat(ncc_cost) || 0;
    const feeType = ctv_fee_type || 'fixed';
    const feeValue = parseFloat(ctv_fee_value) || 0;
    const ctvFeeCalc = feeType === 'percent' ? (sellPrice * feeValue / 100) : feeValue;
    const profit = sellPrice - nccCost - ctvFeeCalc;

    try {
        const createOrder = db.transaction(() => {
            const result = db.prepare(`INSERT INTO orders (customer_id, product_id, closer_id, ctv_id, ncc_id,
            created_date, duration_days, expiry_date, actual_sell_price, ncc_cost,
            ctv_fee_type, ctv_fee_value, ctv_fee_calculated, profit, credentials,
            short_note, internal_notes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
                .run(customer_id, product_id, closer_id || null, ctv_id || null, ncc_id || null,
                    cDate, dur, expiry_date, sellPrice, nccCost,
                    feeType, feeValue, ctvFeeCalc, profit, credentials || '',
                    short_note || '', internal_notes || '');
            const orderId = result.lastInsertRowid;
            linkInventoryToOrder(orderId, inventory_ids);
            return orderId;
        });
        const orderId = createOrder();
        res.json({ id: orderId });
    } catch (e) {
        if (e.message && e.message.includes('không còn sẵn sàng')) {
            return res.status(409).json({ error: e.message });
        }
        return res.status(500).json({ error: 'Lỗi hệ thống, vui lòng thử lại' });
    }
});

app.put('/api/orders/:id', (req, res) => {
    const { customer_id, product_id, closer_id, ctv_id, ncc_id, created_date, duration_days,
        fulfillment_status, customer_pay_status, supplier_pay_status,
        actual_sell_price, ncc_cost, ctv_fee_type, ctv_fee_value, credentials,
        short_note, internal_notes, inventory_ids } = req.body;

    const existing = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Not found' });

    // Validate FK references if changed
    if (customer_id && customer_id !== existing.customer_id) {
        if (!db.prepare('SELECT id FROM customers WHERE id=?').get(customer_id))
            return res.status(400).json({ error: 'Khách hàng không tồn tại' });
    }
    if (product_id && product_id !== existing.product_id) {
        if (!db.prepare('SELECT id FROM products WHERE id=?').get(product_id))
            return res.status(400).json({ error: 'Sản phẩm không tồn tại' });
    }

    const cDate = created_date || existing.created_date;
    const dur = duration_days !== undefined ? Number(duration_days) : Number(existing.duration_days);
    const expiry_date = addDaysToYmd(cDate, dur);

    const sellPrice = actual_sell_price !== undefined ? parseFloat(actual_sell_price) : existing.actual_sell_price;
    const nccCost = ncc_cost !== undefined ? parseFloat(ncc_cost) : existing.ncc_cost;
    const feeType = ctv_fee_type || existing.ctv_fee_type;
    const feeValue = ctv_fee_value !== undefined ? parseFloat(ctv_fee_value) : existing.ctv_fee_value;
    const ctvFeeCalc = feeType === 'percent' ? (sellPrice * feeValue / 100) : feeValue;
    const profit = sellPrice - nccCost - ctvFeeCalc;

    try {
        const updateOrder = db.transaction(() => {
            db.prepare(`UPDATE orders SET customer_id=?, product_id=?, closer_id=?, ctv_id=?, ncc_id=?,
            created_date=?, duration_days=?, expiry_date=?,
            fulfillment_status=?, customer_pay_status=?, supplier_pay_status=?,
            actual_sell_price=?, ncc_cost=?, ctv_fee_type=?, ctv_fee_value=?, ctv_fee_calculated=?, profit=?,
            credentials=?, short_note=?, internal_notes=?, updated_at=datetime('now','localtime') WHERE id=?`)
                .run(
                    customer_id !== undefined ? customer_id : existing.customer_id,
                    product_id !== undefined ? product_id : existing.product_id,
                    closer_id !== undefined ? (closer_id || null) : existing.closer_id,
                    ctv_id !== undefined ? (ctv_id || null) : existing.ctv_id,
                    ncc_id !== undefined ? (ncc_id || null) : existing.ncc_id,
                    cDate, dur, expiry_date,
                    fulfillment_status || existing.fulfillment_status,
                    customer_pay_status || existing.customer_pay_status,
                    supplier_pay_status || existing.supplier_pay_status,
                    sellPrice, nccCost, feeType, feeValue, ctvFeeCalc, profit,
                    credentials !== undefined ? credentials : existing.credentials,
                    short_note !== undefined ? short_note : existing.short_note,
                    internal_notes !== undefined ? internal_notes : existing.internal_notes,
                    req.params.id
                );
            linkInventoryToOrder(req.params.id, inventory_ids);
        });
        updateOrder();
        res.json({ success: true });
    } catch (e) {
        if (e.message && e.message.includes('không còn sẵn sàng')) {
            return res.status(409).json({ error: e.message });
        }
        return res.status(500).json({ error: 'Lỗi hệ thống, vui lòng thử lại' });
    }
});

// Warranty claim: pick from stock as replacement (legacy - single item)
app.post('/api/orders/:id/warranty', (req, res) => {
    const order = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const tags = db.prepare('SELECT tag_id FROM product_tags WHERE product_id=?').all(order.product_id);
    if (!tags.length) return res.status(400).json({ error: 'Product has no tags, cannot match inventory' });

    let picked = null;
    for (const { tag_id } of tags) {
        const item = db.prepare("SELECT id, account_data FROM inventory WHERE tag_id=? AND status='Sẵn sàng' ORDER BY imported_at ASC LIMIT 1")
            .get(tag_id);
        if (item) {
            db.prepare("UPDATE inventory SET status='Đã đền bù', order_id=? WHERE id=?").run(order.id, item.id);
            picked = item;
            break;
        }
    }

    if (!picked) return res.status(404).json({ error: 'No stock available for warranty' });

    const newCred = order.credentials
        ? `${order.credentials}\n[ĐỀN BÙ] ${picked.account_data}`
        : `[ĐỀN BÙ] ${picked.account_data}`;
    db.prepare("UPDATE orders SET credentials=?, fulfillment_status='Lỗi/Bảo hành', updated_at=datetime('now','localtime') WHERE id=?")
        .run(newCred, order.id);

    res.json({ picked, new_credentials: newCred });
});

// Partial warranty: mark selected as Lỗi, pick replacement, update credentials properly
app.post('/api/orders/:id/warranty-partial', (req, res) => {
    const { inventory_ids } = req.body;
    if (!inventory_ids || !inventory_ids.length) return res.status(400).json({ error: 'No items selected' });

    const order = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const tags = db.prepare('SELECT tag_id FROM product_tags WHERE product_id=?').all(order.product_id);
    let pickedReplacements = [];
    let failedItems = [];

    const doWarranty = db.transaction(() => {
        // Reset arrays inside transaction in case of retry
        pickedReplacements = [];
        failedItems = [];

        // Get all inventory items linked to this order for ID-based matching
        const orderInventory = db.prepare('SELECT id, account_data FROM inventory WHERE order_id=?').all(order.id);
        const faultyDataMap = new Map();

        // Parse existing credentials into lines (strip numbering)
        let credLines = (order.credentials || '').split('\n')
            .filter(l => l.trim())
            .map(l => l.replace(/^\d+\.\s*/, '').trim());

        for (const invId of inventory_ids) {
            // Get the faulty item's data before marking as error
            const faultyItem = db.prepare('SELECT * FROM inventory WHERE id=?').get(invId);
            if (!faultyItem) continue;

            const faultyData = (faultyItem.account_data || '').trim();
            faultyDataMap.set(invId, faultyData);
            // Extract short identifier (first email or first 30 chars)
            const shortId = faultyData.split(/[\s:;,]+/)[0].substring(0, 40);

            // Mark selected item as Lỗi
            db.prepare("UPDATE inventory SET status='Lỗi' WHERE id=?").run(invId);

            // REMOVE the faulty account line from credentials (match by exact content)
            let removed = false;
            credLines = credLines.filter(line => {
                if (removed) return true;
                const cleanLine = line.replace(/\s*\(Đền bù.*\)$/, '').trim();
                if (cleanLine === faultyData) {
                    removed = true;
                    return false;
                }
                return true;
            });

            // Try to pick a replacement from matching tags (FIFO)
            let replacement = null;
            for (const { tag_id } of tags) {
                const item = db.prepare("SELECT id, account_data FROM inventory WHERE tag_id=? AND status='Sẵn sàng' ORDER BY imported_at ASC LIMIT 1")
                    .get(tag_id);
                if (item) {
                    db.prepare("UPDATE inventory SET status='Đã đền bù', order_id=? WHERE id=?").run(order.id, item.id);
                    replacement = item;
                    break;
                }
            }

            if (replacement) {
                // ADD replacement line with annotation
                const newLine = `${replacement.account_data} (Đền bù cho TK lỗi: ${shortId})`;
                credLines.push(newLine);
                pickedReplacements.push({ ...replacement, replaced_short_id: shortId });
            } else {
                failedItems.push(invId);
            }
        }

        // Re-number all credential lines
        const numberedCreds = credLines.length > 1
            ? credLines.map((line, idx) => `${idx + 1}. ${line}`).join('\n')
            : credLines.join('\n');

        // Save updated credentials
        db.prepare("UPDATE orders SET credentials=?, fulfillment_status='Lỗi/Bảo hành', updated_at=datetime('now','localtime') WHERE id=?")
            .run(numberedCreds, order.id);
    });

    doWarranty();

    res.json({
        marked_error: inventory_ids.length,
        replacements: pickedReplacements,
        failed: failedItems,
        message: failedItems.length ? `Đã đền bù ${pickedReplacements.length}/${inventory_ids.length} TK (hết hàng cho ${failedItems.length} TK)` : `Đã đền bù ${pickedReplacements.length} TK thành công`
    });
});

app.delete('/api/orders/:id', (req, res) => {
    // Release inventory items back to stock
    db.prepare("UPDATE inventory SET status='Sẵn sàng', order_id=NULL WHERE order_id=?").run(req.params.id);
    db.prepare('DELETE FROM orders WHERE id=?').run(req.params.id);
    res.json({ success: true });
});

// ==================== DASHBOARD ====================
app.get('/api/dashboard/stats', (req, res) => {
    const now = new Date();
    const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;

    // Single query for all order stats (monthly + all-time)
    const orderStats = db.prepare(`SELECT
        COALESCE(SUM(CASE WHEN created_date >= ? THEN actual_sell_price END), 0) as monthly_revenue,
        COALESCE(SUM(CASE WHEN created_date >= ? THEN profit END), 0) as monthly_profit,
        COALESCE(SUM(CASE WHEN created_date >= ? THEN 1 END), 0) as monthly_orders,
        COALESCE(SUM(actual_sell_price), 0) as all_time_revenue,
        COALESCE(SUM(profit), 0) as all_time_profit
    FROM orders`).get(monthStart, monthStart, monthStart);

    // Inventory stats — single GROUP BY query instead of 3 separate queries
    const invStats = db.prepare('SELECT status, COUNT(*) as cnt FROM inventory GROUP BY status').all();
    const invMap = {};
    let invTotal = 0;
    for (const row of invStats) { invMap[row.status] = row.cnt; invTotal += row.cnt; }

    res.json({
        monthly_revenue: orderStats.monthly_revenue,
        monthly_profit: orderStats.monthly_profit,
        monthly_orders: orderStats.monthly_orders,
        all_time_revenue: orderStats.all_time_revenue,
        all_time_profit: orderStats.all_time_profit,
        inventory_total: invTotal,
        inventory_available: invMap['Sẵn sàng'] || 0,
        inventory_sold: invMap['Đã bán'] || 0
    });
});

app.get('/api/dashboard/daily', (req, res) => {
    const { days } = req.query;
    const d = parseInt(days) || 30;
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - d);
    const start = formatLocalDate(startDate);

    const rows = db.prepare(`
    SELECT created_date as date,
      COUNT(*) as orders,
      COALESCE(SUM(actual_sell_price), 0) as revenue,
      COALESCE(SUM(profit), 0) as profit
    FROM orders
    WHERE created_date >= ?
    GROUP BY created_date
    ORDER BY created_date DESC
  `).all(start);

    res.json(rows);
});

app.get('/api/dashboard/by-source', (req, res) => {
    const now = new Date();
    const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;

    // Self = orders where closer is Ban_than or no CTV
    const selfStats = db.prepare(`
    SELECT COUNT(*) as orders, COALESCE(SUM(actual_sell_price), 0) as revenue,
      COALESCE(SUM(profit), 0) as profit
    FROM orders o
    LEFT JOIN partners cl ON o.closer_id = cl.id
    WHERE o.created_date >= ? AND (cl.type = 'Ban_than' OR o.ctv_id IS NULL)
  `).get(monthStart);

    // CTV = orders where there's a CTV involved
    const ctvStats = db.prepare(`
    SELECT COUNT(*) as orders, COALESCE(SUM(actual_sell_price), 0) as revenue,
      COALESCE(SUM(profit), 0) as profit
    FROM orders o
    INNER JOIN partners ctv ON o.ctv_id = ctv.id
    WHERE o.created_date >= ? AND ctv.type = 'CTV'
  `).get(monthStart);

    // All-time
    const selfAll = db.prepare(`
    SELECT COUNT(*) as orders, COALESCE(SUM(actual_sell_price), 0) as revenue,
      COALESCE(SUM(profit), 0) as profit
    FROM orders o
    LEFT JOIN partners cl ON o.closer_id = cl.id
    WHERE cl.type = 'Ban_than' OR o.ctv_id IS NULL
  `).get();

    const ctvAll = db.prepare(`
    SELECT COUNT(*) as orders, COALESCE(SUM(actual_sell_price), 0) as revenue,
      COALESCE(SUM(profit), 0) as profit
    FROM orders o
    INNER JOIN partners ctv ON o.ctv_id = ctv.id
    WHERE ctv.type = 'CTV'
  `).get();

    res.json({
        monthly: { self: selfStats, ctv: ctvStats },
        all_time: { self: selfAll, ctv: ctvAll }
    });
});

// Partner performance stats
app.get('/api/dashboard/partner-performance', (req, res) => {
    const { period } = req.query; // today, week, month
    const now = new Date();
    let startDate;
    if (period === 'today') {
        startDate = formatLocalDate(now);
    } else if (period === 'week') {
        const d = new Date(now);
        d.setDate(d.getDate() - 7);
        startDate = formatLocalDate(d);
    } else {
        // month (default)
        startDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    }

    // Use subquery to avoid DISTINCT aggregation bug with multi-role JOINs
    const result = db.prepare(`
        SELECT p.id, p.name, p.type,
            COALESCE(s.total_orders, 0) as total_orders,
            COALESCE(s.total_revenue, 0) as total_revenue,
            COALESCE(s.total_commission, 0) as total_commission
        FROM partners p
        LEFT JOIN (
            SELECT partner_id, COUNT(*) as total_orders,
                SUM(actual_sell_price) as total_revenue,
                SUM(ctv_fee_calculated) as total_commission
            FROM (
                SELECT DISTINCT o.id, o.actual_sell_price, o.ctv_fee_calculated,
                    CASE WHEN o.closer_id = p2.id THEN p2.id WHEN o.ctv_id = p2.id THEN p2.id END as partner_id
                FROM orders o, partners p2
                WHERE (o.closer_id = p2.id OR o.ctv_id = p2.id)
                    AND o.created_date >= ?
                    AND p2.type IN ('Ban_than', 'CTV')
            ) sub
            GROUP BY partner_id
        ) s ON s.partner_id = p.id
        WHERE p.type IN ('Ban_than', 'CTV')
        ORDER BY p.type, p.name
    `).all(startDate);

    res.json(result);
});

app.get('/api/dashboard/expiring', (req, res) => {
    const settings = db.prepare("SELECT value FROM settings WHERE key='expiry_warning_days'").get();
    const warningDays = Math.max(1, parseInt(settings?.value, 10) || 3);

    const today = new Date();
    const todayStr = formatLocalDate(today);
    const tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1);
    const tomorrowStr = formatLocalDate(tomorrow);
    const inWarningDays = new Date(today); inWarningDays.setDate(today.getDate() + warningDays);
    const inWarningDaysStr = formatLocalDate(inWarningDays);

    const baseQuery = `SELECT o.*, c.name as customer_name, c.phone_email as customer_phone, c.contact_link as customer_contact,
      p.name as product_name
      FROM orders o LEFT JOIN customers c ON o.customer_id = c.id LEFT JOIN products p ON o.product_id = p.id
      WHERE o.fulfillment_status NOT IN ('Hoàn thành')`;

    // Tier 1: Today or overdue (expiry_date <= today)
    const today_expired = db.prepare(baseQuery + ` AND o.expiry_date <= ? ORDER BY o.expiry_date ASC`).all(todayStr);
    // Tier 2: Tomorrow (expiry_date = tomorrow)
    const tomorrowOrders = db.prepare(baseQuery + ` AND o.expiry_date = ? ORDER BY o.expiry_date ASC`).all(tomorrowStr);
    // Tier 3: Within custom warning days (between day-after-tomorrow and warningDays)
    const dayAfterTomorrow = new Date(today); dayAfterTomorrow.setDate(today.getDate() + 2);
    const within_warning_days = warningDays >= 2
        ? db.prepare(baseQuery + ` AND o.expiry_date BETWEEN ? AND ? ORDER BY o.expiry_date ASC`)
            .all(formatLocalDate(dayAfterTomorrow), inWarningDaysStr)
        : [];

    // Also return all for backward compat
    const allExpiring = [...today_expired, ...tomorrowOrders, ...within_warning_days];

    res.json({
        today_expired,
        tomorrow: tomorrowOrders,
        within_3_days: within_warning_days,
        within_warning_days,
        orders: allExpiring,
        days: warningDays
    });
});

app.get('/api/dashboard/debts', (req, res) => {
    const customerDebts = db.prepare(`
    SELECT o.id, o.actual_sell_price, o.customer_pay_status, o.short_note,
      c.name as customer_name, p.name as product_name
    FROM orders o
    LEFT JOIN customers c ON o.customer_id = c.id
    LEFT JOIN products p ON o.product_id = p.id
    WHERE o.customer_pay_status != 'Đã thanh toán đủ'
    ORDER BY o.created_at DESC
  `).all();

    const supplierDebts = db.prepare(`
    SELECT o.id, o.ncc_cost, o.supplier_pay_status, o.short_note,
      n.name as ncc_name, p.name as product_name
    FROM orders o
    LEFT JOIN partners n ON o.ncc_id = n.id
    LEFT JOIN products p ON o.product_id = p.id
    WHERE o.supplier_pay_status = 'Chưa đối soát'
    ORDER BY o.created_at DESC
  `).all();

    res.json({ customer_debts: customerDebts, supplier_debts: supplierDebts });
});

// Profit by product (for dashboard chart)
app.get('/api/dashboard/profit-by-product', (req, res) => {
    const now = new Date();
    const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    const rows = db.prepare(`
        SELECT p.name as product_name, COUNT(*) as order_count,
            COALESCE(SUM(o.actual_sell_price), 0) as revenue,
            COALESCE(SUM(o.profit), 0) as profit
        FROM orders o
        LEFT JOIN products p ON o.product_id = p.id
        WHERE o.created_date >= ?
        GROUP BY o.product_id
        ORDER BY profit DESC
    `).all(monthStart);
    res.json(rows);
});

// Top customers by revenue
app.get('/api/dashboard/top-customers', (req, res) => {
    const { limit: lim } = req.query;
    const n = Math.min(parseInt(lim, 10) || 10, 50);
    const now = new Date();
    const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    const rows = db.prepare(`
        SELECT c.id, c.name, c.phone_email,
            COUNT(*) as order_count,
            COALESCE(SUM(o.actual_sell_price), 0) as total_revenue,
            COALESCE(SUM(o.profit), 0) as total_profit
        FROM orders o
        LEFT JOIN customers c ON o.customer_id = c.id
        WHERE o.created_date >= ?
        GROUP BY o.customer_id
        ORDER BY total_revenue DESC
        LIMIT ?
    `).all(monthStart, n);
    res.json(rows);
});

// Message templates
app.get('/api/templates', (req, res) => {
    try {
        const rows = db.prepare('SELECT * FROM message_templates ORDER BY sort_order, id').all();
        res.json(rows);
    } catch {
        res.json([]);
    }
});

app.post('/api/templates', (req, res) => {
    const { name, content, category } = req.body;
    if (!name || !content) return res.status(400).json({ error: 'Tên và nội dung không được trống' });
    const result = db.prepare('INSERT INTO message_templates (name, content, category) VALUES (?, ?, ?)')
        .run(String(name).trim(), String(content), category || 'general');
    res.json({ id: result.lastInsertRowid });
});

app.put('/api/templates/:id', (req, res) => {
    const { name, content, category } = req.body;
    db.prepare('UPDATE message_templates SET name=?, content=?, category=? WHERE id=?')
        .run(name, content, category || 'general', req.params.id);
    res.json({ success: true });
});

app.delete('/api/templates/:id', (req, res) => {
    db.prepare('DELETE FROM message_templates WHERE id=?').run(req.params.id);
    res.json({ success: true });
});

// Bulk status update for orders
app.post('/api/orders/bulk-status', (req, res) => {
    const { order_ids, field, value } = req.body;
    if (!order_ids || !order_ids.length) return res.status(400).json({ error: 'Chọn ít nhất 1 đơn hàng' });
    const validFields = ['fulfillment_status', 'customer_pay_status', 'supplier_pay_status'];
    if (!validFields.includes(field)) return res.status(400).json({ error: 'Trường không hợp lệ' });
    const ids = order_ids.map(Number).filter(Boolean);
    if (!ids.length) return res.status(400).json({ error: 'ID không hợp lệ' });
    const placeholders = ids.map(() => '?').join(',');
    const stmt = db.prepare(`UPDATE orders SET ${field}=?, updated_at=datetime('now','localtime') WHERE id IN (${placeholders})`);
    const result = stmt.run(value, ...ids);
    res.json({ updated: result.changes });
});

// ==================== SETTINGS ====================
app.get('/api/settings', (req, res) => {
    const rows = db.prepare('SELECT * FROM settings').all();
    const settings = {};
    rows.forEach(r => settings[r.key] = r.value);
    res.json(settings);
});

// Whitelist of allowed settings keys — prevents mass assignment
const ALLOWED_SETTINGS_KEYS = new Set(['expiry_warning_days', 'shop_name', 'shop_currency', 'default_duration_days']);

app.put('/api/settings', (req, res) => {
    const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    for (const [key, value] of Object.entries(req.body)) {
        if (!ALLOWED_SETTINGS_KEYS.has(key)) continue; // skip unknown keys
        stmt.run(key, String(value));
    }
    res.json({ success: true });
});

// ==================== EXPORT ====================
app.get('/api/export/orders.csv', (req, res) => {
    const rows = db.prepare(`
    SELECT o.id, c.name as customer_name, p.name as product_name,
      cl.name as closer_name, ctv.name as ctv_name, ncc.name as ncc_name,
      o.created_date, o.expiry_date, o.fulfillment_status, o.customer_pay_status, o.supplier_pay_status,
      o.actual_sell_price, o.ncc_cost, o.ctv_fee_type, o.ctv_fee_value, o.ctv_fee_calculated, o.profit,
      o.credentials, o.short_note, o.internal_notes
    FROM orders o
    LEFT JOIN customers c ON o.customer_id = c.id
    LEFT JOIN products p ON o.product_id = p.id
    LEFT JOIN partners cl ON o.closer_id = cl.id
    LEFT JOIN partners ctv ON o.ctv_id = ctv.id
    LEFT JOIN partners ncc ON o.ncc_id = ncc.id
    ORDER BY o.created_at DESC
  `).all();

    const BOM = '\uFEFF';
    const headers = ['ID', 'Khách hàng', 'Sản phẩm', 'Người chốt', 'CTV', 'NCC',
        'Ngày tạo', 'Ngày hết hạn', 'TT Triển khai', 'TT Thanh toán khách', 'TT Thanh toán NCC',
        'Giá bán', 'Giá NCC', 'Loại phí CTV', 'Phí CTV', 'Phí CTV tính', 'Lợi nhuận',
        'Bàn giao', 'Ghi chú ngắn', 'Ghi chú nội bộ'];
    const csvRows = [headers.join(',')];
    rows.forEach(r => {
        csvRows.push([
            r.id, escapeCsv(r.customer_name), escapeCsv(r.product_name),
            escapeCsv(r.closer_name), escapeCsv(r.ctv_name), escapeCsv(r.ncc_name),
            r.created_date, r.expiry_date, escapeCsv(r.fulfillment_status), escapeCsv(r.customer_pay_status), escapeCsv(r.supplier_pay_status),
            r.actual_sell_price, r.ncc_cost, r.ctv_fee_type, r.ctv_fee_value, r.ctv_fee_calculated, r.profit,
            escapeCsv(r.credentials), escapeCsv(r.short_note), escapeCsv(r.internal_notes)
        ].join(','));
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename=orders.csv');
    res.send(BOM + csvRows.join('\n'));
});

app.get('/api/export/customers.csv', (req, res) => {
    const rows = db.prepare('SELECT * FROM customers ORDER BY created_at DESC').all();
    const BOM = '\uFEFF';
    const headers = ['ID', 'Tên khách', 'SĐT/Email', 'Link liên hệ', 'Ghi chú', 'Ngày tạo'];
    const csvRows = [headers.join(',')];
    rows.forEach(r => {
        csvRows.push([r.id, escapeCsv(r.name), escapeCsv(r.phone_email),
        escapeCsv(r.contact_link), escapeCsv(r.notes), r.created_at].join(','));
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename=customers.csv');
    res.send(BOM + csvRows.join('\n'));
});

app.get('/api/export/inventory.csv', (req, res) => {
    const rows = db.prepare(`SELECT i.*, t.name as tag_name FROM inventory i
    LEFT JOIN tags t ON i.tag_id = t.id ORDER BY i.imported_at DESC`).all();
    const BOM = '\uFEFF';
    const headers = ['ID', 'Tag', 'Dữ liệu TK', 'Trạng thái', 'Đơn hàng', 'Ngày nhập'];
    const csvRows = [headers.join(',')];
    rows.forEach(r => {
        csvRows.push([r.id, escapeCsv(r.tag_name), escapeCsv(r.account_data),
        escapeCsv(r.status), r.order_id || '', r.imported_at].join(','));
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename=inventory.csv');
    res.send(BOM + csvRows.join('\n'));
});

// ==================== FULL DATA EXPORT/IMPORT (JSON) ====================
app.get('/api/export/full-data.json', (req, res) => {
    const data = {
        tags: db.prepare('SELECT * FROM tags ORDER BY id').all(),
        products: db.prepare('SELECT * FROM products ORDER BY id').all(),
        product_tags: db.prepare('SELECT * FROM product_tags').all(),
        customers: db.prepare('SELECT * FROM customers ORDER BY id').all(),
        partners: db.prepare('SELECT * FROM partners ORDER BY id').all(),
        orders: db.prepare('SELECT * FROM orders ORDER BY id').all(),
        inventory: db.prepare('SELECT * FROM inventory ORDER BY id').all(),
        settings: db.prepare('SELECT * FROM settings').all(),
        message_templates: db.prepare('SELECT * FROM message_templates ORDER BY id').all(),
        exported_at: new Date().toISOString()
    };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename=chugax-full-data.json');
    res.json(data);
});

app.post('/api/import/full-data', (req, res) => {
    const data = req.body;
    if (!data || !data.tags || !data.orders) {
        return res.status(400).json({ error: 'Dữ liệu không hợp lệ' });
    }
    try {
        const importAll = db.transaction(() => {
            db.pragma('foreign_keys = OFF');
            // Clear all tables
            for (const tbl of ['inventory', 'product_tags', 'orders', 'customers', 'partners', 'products', 'tags', 'settings', 'message_templates']) {
                db.exec(`DELETE FROM ${tbl}`);
            }
            // Tags
            const insTag = db.prepare('INSERT INTO tags (id, name, color) VALUES (?, ?, ?)');
            for (const t of data.tags) insTag.run(t.id, t.name, t.color);
            // Products
            const insProd = db.prepare('INSERT INTO products (id, name, default_duration_days, default_cost_price, default_sell_price, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
            for (const p of data.products) insProd.run(p.id, p.name, p.default_duration_days, p.default_cost_price, p.default_sell_price, p.created_at, p.updated_at);
            // Product tags
            const insPT = db.prepare('INSERT OR IGNORE INTO product_tags (product_id, tag_id) VALUES (?, ?)');
            for (const pt of (data.product_tags || [])) insPT.run(pt.product_id, pt.tag_id);
            // Customers
            const insCust = db.prepare('INSERT INTO customers (id, name, phone_email, contact_link, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
            for (const c of data.customers) insCust.run(c.id, c.name, c.phone_email || '', c.contact_link || '', c.notes || '', c.created_at, c.updated_at);
            // Partners
            const insPart = db.prepare('INSERT INTO partners (id, name, type, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
            for (const p of data.partners) insPart.run(p.id, p.name, p.type, p.notes || '', p.created_at, p.updated_at);
            // Orders
            const insOrd = db.prepare(`INSERT INTO orders (id, customer_id, product_id, closer_id, ctv_id, ncc_id,
                created_date, duration_days, expiry_date, fulfillment_status, customer_pay_status, supplier_pay_status,
                actual_sell_price, ncc_cost, ctv_fee_type, ctv_fee_value, ctv_fee_calculated, profit,
                credentials, short_note, internal_notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
            for (const o of data.orders) {
                insOrd.run(o.id, o.customer_id, o.product_id, o.closer_id, o.ctv_id, o.ncc_id,
                    o.created_date, o.duration_days, o.expiry_date, o.fulfillment_status, o.customer_pay_status, o.supplier_pay_status,
                    o.actual_sell_price, o.ncc_cost, o.ctv_fee_type || 'fixed', o.ctv_fee_value || 0, o.ctv_fee_calculated || 0, o.profit || 0,
                    o.credentials || '', o.short_note || '', o.internal_notes || '', o.created_at, o.updated_at);
            }
            // Inventory
            const insInv = db.prepare('INSERT INTO inventory (id, tag_id, account_data, status, order_id, cost_price, imported_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
            for (const i of data.inventory) insInv.run(i.id, i.tag_id, i.account_data || '', i.status, i.order_id, i.cost_price || 0, i.imported_at);
            // Settings
            const insSet = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
            for (const s of (data.settings || [])) insSet.run(s.key, s.value);
            // Message templates
            const insTpl = db.prepare('INSERT INTO message_templates (id, name, content, category, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)');
            for (const t of (data.message_templates || [])) insTpl.run(t.id, t.name, t.content, t.category, t.sort_order || 0, t.created_at);
            // Reset sequences
            db.exec('DELETE FROM sqlite_sequence');
            for (const tbl of ['tags', 'products', 'customers', 'partners', 'orders', 'inventory', 'message_templates']) {
                const max = db.prepare(`SELECT MAX(id) as m FROM ${tbl}`).get();
                if (max && max.m) db.exec(`INSERT INTO sqlite_sequence (name, seq) VALUES ('${tbl}', ${max.m})`);
            }
            db.pragma('foreign_keys = ON');
        });
        importAll();
        res.json({ success: true, message: 'Import hoàn tất' });
    } catch (e) {
        console.error('Import error:', e);
        res.status(500).json({ error: 'Import thất bại: ' + e.message });
    }
});

// Dashboard: Revenue trend (last 6 months)
app.get('/api/dashboard/revenue-trend', requireAuth, (req, res) => {
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
    const startDate = sixMonthsAgo.toISOString().slice(0, 10);
    const rows = db.prepare(`
        SELECT strftime('%Y-%m', created_date) as month,
            COUNT(*) as orders,
            COALESCE(SUM(actual_sell_price), 0) as revenue,
            COALESCE(SUM(profit), 0) as profit
        FROM orders
        WHERE created_date >= ?
        GROUP BY month
        ORDER BY month ASC
    `).all(startDate);
    res.json(rows);
});

// ---- Customer Lifecycle Classification ----
function classifyCustomerLifecycle(row, todayStr, in7daysStr, ago30daysStr) {
    if (row.total_orders === 0) return 'new';
    if (row.active_orders > 0) {
        // Has at least one order with expiry > today
        if (row.expiring_orders > 0 && row.active_orders === row.expiring_orders) {
            return 'expiring'; // ALL active orders are within 7 days
        }
        return 'active';
    }
    // All orders expired
    if (row.latest_expiry < ago30daysStr) return 'churned';
    return 'inactive';
}

app.get('/api/customers/lifecycle', (req, res) => {
    try {
        const today = new Date();
        const todayStr = formatLocalDate(today);
        const in7days = new Date(today); in7days.setDate(today.getDate() + 7);
        const in7daysStr = formatLocalDate(in7days);
        const ago30days = new Date(today); ago30days.setDate(today.getDate() - 30);
        const ago30daysStr = formatLocalDate(ago30days);
        const ago7days = new Date(today); ago7days.setDate(today.getDate() - 7);
        const ago7daysStr = formatLocalDate(ago7days);

        const rows = db.prepare(`
            SELECT c.id, c.name, c.phone_email, c.contact_link,
                COUNT(o.id) as total_orders,
                COALESCE(SUM(o.actual_sell_price), 0) as total_revenue,
                MAX(o.created_date) as last_order_date,
                MIN(CASE WHEN o.expiry_date >= ? THEN o.expiry_date END) as nearest_expiry,
                MAX(o.expiry_date) as latest_expiry,
                SUM(CASE WHEN o.expiry_date > ? THEN 1 ELSE 0 END) as active_orders,
                SUM(CASE WHEN o.expiry_date BETWEEN ? AND ? THEN 1 ELSE 0 END) as expiring_orders
            FROM customers c
            LEFT JOIN orders o ON o.customer_id = c.id
            GROUP BY c.id
            ORDER BY total_revenue DESC
        `).all(todayStr, todayStr, todayStr, in7daysStr);

        const customers = rows.map(row => {
            let stage;
            if (row.total_orders === 0) {
                stage = 'new';
            } else if (row.total_orders > 0 && row.last_order_date >= ago7daysStr && row.total_orders <= 1) {
                stage = 'new';
            } else {
                stage = classifyCustomerLifecycle(row, todayStr, in7daysStr, ago30daysStr);
            }
            return {
                id: row.id,
                name: row.name,
                phone_email: row.phone_email,
                contact_link: row.contact_link,
                stage,
                total_orders: row.total_orders,
                total_revenue: row.total_revenue,
                last_order_date: row.last_order_date,
                nearest_expiry: row.nearest_expiry
            };
        });

        res.json({ customers });
    } catch (e) {
        console.error('Lifecycle error:', e);
        res.status(500).json({ error: 'Lỗi phân loại vòng đời khách hàng' });
    }
});

// ---- Customer Lifecycle Summary ----
app.get('/api/customers/lifecycle-summary', (req, res) => {
    try {
        const today = new Date();
        const todayStr = formatLocalDate(today);
        const in7days = new Date(today); in7days.setDate(today.getDate() + 7);
        const in7daysStr = formatLocalDate(in7days);
        const ago30days = new Date(today); ago30days.setDate(today.getDate() - 30);
        const ago30daysStr = formatLocalDate(ago30days);
        const ago7days = new Date(today); ago7days.setDate(today.getDate() - 7);
        const ago7daysStr = formatLocalDate(ago7days);

        const rows = db.prepare(`
            SELECT c.id, c.name,
                COUNT(o.id) as total_orders,
                COALESCE(SUM(o.actual_sell_price), 0) as total_revenue,
                MAX(o.created_date) as last_order_date,
                MAX(o.expiry_date) as latest_expiry,
                SUM(CASE WHEN o.expiry_date > ? THEN 1 ELSE 0 END) as active_orders,
                SUM(CASE WHEN o.expiry_date BETWEEN ? AND ? THEN 1 ELSE 0 END) as expiring_orders
            FROM customers c
            LEFT JOIN orders o ON o.customer_id = c.id
            GROUP BY c.id
        `).all(todayStr, todayStr, in7daysStr);

        const summary = { new: 0, active: 0, expiring: 0, inactive: 0, churned: 0 };
        for (const row of rows) {
            let stage;
            if (row.total_orders === 0) {
                stage = 'new';
            } else if (row.total_orders > 0 && row.last_order_date >= ago7daysStr && row.total_orders <= 1) {
                stage = 'new';
            } else {
                stage = classifyCustomerLifecycle(row, todayStr, in7daysStr, ago30daysStr);
            }
            summary[stage]++;
        }

        res.json(summary);
    } catch (e) {
        console.error('Lifecycle summary error:', e);
        res.status(500).json({ error: 'Lỗi thống kê vòng đời khách hàng' });
    }
});

// ---- Financial Report ----
app.get('/api/reports/financial', (req, res) => {
    try {
        const now = new Date();
        let from = req.query.from;
        let to = req.query.to;
        if (!from) {
            const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
            from = formatLocalDate(monthStart);
        }
        if (!to) {
            to = formatLocalDate(now);
        }

        // Summary
        const summaryRow = db.prepare(`
            SELECT COUNT(*) as order_count,
                COALESCE(SUM(actual_sell_price), 0) as total_revenue,
                COALESCE(SUM(ncc_cost), 0) as total_cost,
                COALESCE(SUM(profit), 0) as total_profit,
                COALESCE(SUM(ctv_fee_calculated), 0) as total_commission
            FROM orders WHERE created_date BETWEEN ? AND ?
        `).get(from, to);

        const summary = {
            total_revenue: summaryRow.total_revenue,
            total_cost: summaryRow.total_cost,
            total_profit: summaryRow.total_profit,
            total_commission: summaryRow.total_commission,
            order_count: summaryRow.order_count,
            avg_order_value: summaryRow.order_count > 0 ? Math.round(summaryRow.total_revenue / summaryRow.order_count) : 0,
            profit_margin: summaryRow.total_revenue > 0 ? Math.round((summaryRow.total_profit / summaryRow.total_revenue) * 10000) / 100 : 0
        };

        // By product
        const by_product = db.prepare(`
            SELECT p.name as product_name, COUNT(*) as orders,
                COALESCE(SUM(o.actual_sell_price), 0) as revenue,
                COALESCE(SUM(o.ncc_cost), 0) as cost,
                COALESCE(SUM(o.profit), 0) as profit
            FROM orders o LEFT JOIN products p ON o.product_id = p.id
            WHERE o.created_date BETWEEN ? AND ?
            GROUP BY o.product_id ORDER BY revenue DESC
        `).all(from, to).map(r => ({
            ...r,
            margin: r.revenue > 0 ? Math.round((r.profit / r.revenue) * 10000) / 100 : 0
        }));

        // By month
        const by_month = db.prepare(`
            SELECT strftime('%Y-%m', created_date) as month, COUNT(*) as orders,
                COALESCE(SUM(actual_sell_price), 0) as revenue,
                COALESCE(SUM(ncc_cost), 0) as cost,
                COALESCE(SUM(profit), 0) as profit
            FROM orders WHERE created_date BETWEEN ? AND ?
            GROUP BY month ORDER BY month
        `).all(from, to);

        // By partner
        const by_partner = db.prepare(`
            SELECT p.name as partner_name, p.type, COUNT(DISTINCT o.id) as orders,
                COALESCE(SUM(o.actual_sell_price), 0) as revenue,
                COALESCE(SUM(o.ctv_fee_calculated), 0) as commission
            FROM orders o
            INNER JOIN partners p ON (o.closer_id = p.id OR o.ctv_id = p.id)
            WHERE o.created_date BETWEEN ? AND ?
            GROUP BY p.id ORDER BY revenue DESC
        `).all(from, to);

        res.json({ summary, by_product, by_month, by_partner });
    } catch (e) {
        console.error('Financial report error:', e);
        res.status(500).json({ error: 'Lỗi báo cáo tài chính' });
    }
});

// Catch-all for SPA — protected by auth
app.get('/{*path}', requireAuth, (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'dist', 'index.html'));
});

app.use((err, req, res, next) => {
    console.error('Unhandled error:', err);
    if (res.headersSent) return next(err);
    const code = err && err.code ? String(err.code) : '';
    if (code.includes('SQLITE_CONSTRAINT')) {
        return res.status(409).json({ error: 'Dữ liệu đang được sử dụng, không thể thao tác' });
    }
    if (code.includes('SQLITE_BUSY')) {
        return res.status(503).json({ error: 'Database đang bận, vui lòng thử lại' });
    }
    res.status(500).json({ error: 'Internal server error' });
});

app.listen(PORT, () => {
    console.log(`🚀 ChugAx Shop server running at http://localhost:${PORT}`);
});
