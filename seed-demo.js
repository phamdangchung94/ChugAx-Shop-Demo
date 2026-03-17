#!/usr/bin/env node
/**
 * seed-demo.js — Tạo full dữ liệu demo cho ChugAx Shop
 * Sản phẩm số: ChatGPT, Google AI Ultra, Freepik, Claude
 * Tất cả dữ liệu là giả, không chứa thông tin thật.
 */

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'crmtk.db');

// Delete old DB
if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);
if (fs.existsSync(DB_PATH + '-shm')) fs.unlinkSync(DB_PATH + '-shm');
if (fs.existsSync(DB_PATH + '-wal')) fs.unlinkSync(DB_PATH + '-wal');
if (fs.existsSync(DB_PATH + '.backup')) fs.unlinkSync(DB_PATH + '.backup');

console.log('🗑️  Đã xóa database cũ');

// Init DB (require database.js to create schema)
const db = require('./server/database.js');

console.log('✅ Schema đã tạo xong');

// ==================== HELPERS ====================
function randomInt(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }
function randomItem(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function randomDate(start, end) {
  const d = new Date(start.getTime() + Math.random() * (end.getTime() - start.getTime()));
  return d.toISOString().slice(0, 10);
}
function datetime(dateStr) {
  return dateStr + ' ' + String(randomInt(8, 22)).padStart(2, '0') + ':' + String(randomInt(0, 59)).padStart(2, '0') + ':' + String(randomInt(0, 59)).padStart(2, '0');
}
function addDays(dateStr, days) {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

// ==================== TAGS ====================
const tags = [
  { name: 'ChatGPT Plus', color: '#10a37f' },
  { name: 'ChatGPT Team', color: '#0d8a6a' },
  { name: 'Google AI Ultra', color: '#4285f4' },
  { name: 'Google AI Premium', color: '#34a853' },
  { name: 'Freepik Premium', color: '#0b63e5' },
  { name: 'Freepik Annual', color: '#00c4b4' },
  { name: 'Claude Pro', color: '#d97706' },
  { name: 'Claude Team', color: '#b45309' },
  { name: 'AI Bundle', color: '#8b5cf6' },
  { name: 'Hot Deal', color: '#ef4444' },
  { name: 'VIP', color: '#f59e0b' },
  { name: 'Best Seller', color: '#22c55e' },
];

const insTag = db.prepare('INSERT INTO tags (name, color) VALUES (?, ?)');
for (const t of tags) insTag.run(t.name, t.color);
console.log(`✅ ${tags.length} tags`);

// ==================== PRODUCTS ====================
const products = [
  { name: 'ChatGPT Plus - 1 tháng', duration: 30, cost: 310000, sell: 350000, tagIds: [1, 12] },
  { name: 'ChatGPT Plus - 3 tháng', duration: 90, cost: 870000, sell: 950000, tagIds: [1, 11] },
  { name: 'ChatGPT Plus - 1 năm', duration: 365, cost: 3200000, sell: 3500000, tagIds: [1, 11, 12] },
  { name: 'ChatGPT Team - 1 tháng', duration: 30, cost: 630000, sell: 700000, tagIds: [2] },
  { name: 'Google AI Ultra - 1 tháng', duration: 30, cost: 400000, sell: 450000, tagIds: [3, 12] },
  { name: 'Google AI Ultra - 6 tháng', duration: 180, cost: 2150000, sell: 2400000, tagIds: [3, 11] },
  { name: 'Google AI Ultra - 1 năm', duration: 365, cost: 4100000, sell: 4500000, tagIds: [3, 11, 12] },
  { name: 'Google AI Premium - 1 tháng', duration: 30, cost: 210000, sell: 250000, tagIds: [4] },
  { name: 'Freepik Premium - 1 tháng', duration: 30, cost: 120000, sell: 150000, tagIds: [5, 12] },
  { name: 'Freepik Premium - 1 năm', duration: 365, cost: 1350000, sell: 1500000, tagIds: [5, 6, 11] },
  { name: 'Claude Pro - 1 tháng', duration: 30, cost: 490000, sell: 550000, tagIds: [7, 10] },
  { name: 'Claude Pro - 3 tháng', duration: 90, cost: 1380000, sell: 1500000, tagIds: [7, 11] },
  { name: 'Claude Team - 1 tháng', duration: 30, cost: 780000, sell: 850000, tagIds: [8] },
  { name: 'AI Bundle (ChatGPT + Claude) - 1 tháng', duration: 30, cost: 730000, sell: 800000, tagIds: [9, 10] },
  { name: 'AI Bundle (All 4) - 1 tháng', duration: 30, cost: 1100000, sell: 1200000, tagIds: [9, 10, 11] },
];

const insProd = db.prepare('INSERT INTO products (name, default_duration_days, default_cost_price, default_sell_price) VALUES (?, ?, ?, ?)');
const insPT = db.prepare('INSERT INTO product_tags (product_id, tag_id) VALUES (?, ?)');
for (let i = 0; i < products.length; i++) {
  const p = products[i];
  insProd.run(p.name, p.duration, p.cost, p.sell);
  const pid = i + 1;
  for (const tid of p.tagIds) insPT.run(pid, tid);
}
console.log(`✅ ${products.length} sản phẩm`);

// ==================== CUSTOMERS ====================
const firstNames = ['Minh', 'Hùng', 'Phương', 'Trang', 'Tuấn', 'Linh', 'Đức', 'Hà', 'Thảo', 'Nam', 'Quang', 'Mai', 'Bảo', 'Ngọc', 'Khoa', 'Vy', 'Sơn', 'Thanh', 'Lan', 'Hoàng', 'Duy', 'Anh', 'Hiền', 'Khánh', 'Phúc', 'Thùy', 'Long', 'Yến', 'Trung', 'Nhung', 'Hải', 'Giang', 'Kiên', 'Tâm', 'Thắng', 'Thư', 'Vinh', 'Ngân', 'Cường', 'Hoa'];
const lastNames = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Huỳnh', 'Phan', 'Vũ', 'Võ', 'Đặng', 'Bùi', 'Đỗ', 'Hồ', 'Ngô', 'Dương'];
const domains = ['gmail.com', 'outlook.com', 'yahoo.com', 'hotmail.com', 'icloud.com'];

const NUM_CUSTOMERS = 80;
const insCust = db.prepare('INSERT INTO customers (name, phone_email, contact_link, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
const customerNames = [];
for (let i = 0; i < NUM_CUSTOMERS; i++) {
  const last = randomItem(lastNames);
  const first = randomItem(firstNames);
  const name = `${last} ${first}`;
  customerNames.push(name);
  const phone = '09' + String(randomInt(10000000, 99999999));
  const email = first.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd') + randomInt(1, 999) + '@' + randomItem(domains);
  const contactLink = Math.random() > 0.3 ? `https://t.me/${first.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd')}${randomInt(1, 99)}` : '';
  const notes = Math.random() > 0.7 ? randomItem(['KH quen', 'Mua nhiều', 'Hay hỏi bảo hành', 'Khách VIP', 'Được giới thiệu từ KH cũ', 'Sinh viên', 'Designer', 'Developer', 'Content creator']) : '';
  const createdAt = datetime(randomDate(new Date('2025-06-01'), new Date('2026-03-01')));
  insCust.run(name, `${phone} | ${email}`, contactLink, notes, createdAt, createdAt);
}
console.log(`✅ ${NUM_CUSTOMERS} khách hàng`);

// ==================== PARTNERS ====================
const partners = [
  { name: 'OpenAI Store VN', type: 'NCC', notes: 'Nhà cung cấp tài khoản ChatGPT chính' },
  { name: 'Google Reseller Asia', type: 'NCC', notes: 'NCC Google AI Ultra & Premium' },
  { name: 'Freepik Global', type: 'NCC', notes: 'Đại lý Freepik Premium' },
  { name: 'Anthropic Partner VN', type: 'NCC', notes: 'NCC chính thức Claude Pro/Team' },
  { name: 'AI Keys Hub', type: 'NCC', notes: 'NCC đa sản phẩm AI, giá tốt' },
  { name: 'Trần Văn An', type: 'CTV', notes: 'CTV mảng designer, đẩy Freepik nhiều' },
  { name: 'Lê Hồng Phúc', type: 'CTV', notes: 'CTV developer, chủ yếu ChatGPT + Claude' },
  { name: 'Nguyễn Thùy Linh', type: 'CTV', notes: 'CTV content creator, khách hàng trẻ' },
  { name: 'Phạm Minh Quân', type: 'CTV', notes: 'CTV doanh nghiệp, bán bundle nhiều' },
  { name: 'Hoàng Đức Anh', type: 'Ban_than', notes: 'Bạn thân, hỗ trợ kỹ thuật' },
  { name: 'Vũ Thanh Sơn', type: 'Ban_than', notes: 'Bạn thân, giới thiệu khách' },
  { name: 'Digital VN Agency', type: 'CTV', notes: 'Agency lớn, đặt hàng theo lot' },
];

const insPart = db.prepare('INSERT INTO partners (name, type, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?)');
for (const p of partners) {
  const createdAt = datetime(randomDate(new Date('2025-05-01'), new Date('2025-09-01')));
  insPart.run(p.name, p.type, p.notes, createdAt, createdAt);
}
console.log(`✅ ${partners.length} đối tác`);

// ==================== INVENTORY ====================
// Generate inventory for each tag (account stock)
const accountTemplates = {
  1: () => `chatgpt_plus_${randomInt(10000, 99999)}@aimail.com | Pass${randomInt(100000, 999999)}!`,
  2: () => `chatgpt_team_${randomInt(10000, 99999)}@workspace.ai | Team${randomInt(100000, 999999)}#`,
  3: () => `gai_ultra_${randomInt(10000, 99999)}@google-ai.com | Ultra${randomInt(100000, 999999)}$`,
  4: () => `gai_prem_${randomInt(10000, 99999)}@google-ai.com | Prem${randomInt(100000, 999999)}!`,
  5: () => `fpik_${randomInt(10000, 99999)}@freepik-acc.com | Fpik${randomInt(100000, 999999)}@`,
  6: () => `fpik_annual_${randomInt(10000, 99999)}@freepik-acc.com | Annual${randomInt(100000, 999999)}!`,
  7: () => `claude_pro_${randomInt(10000, 99999)}@anthropic-acc.com | ClPro${randomInt(100000, 999999)}!`,
  8: () => `claude_team_${randomInt(10000, 99999)}@anthropic-acc.com | ClTeam${randomInt(100000, 999999)}#`,
};

const inventoryCounts = { 1: 40, 2: 15, 3: 35, 4: 20, 5: 50, 6: 15, 7: 30, 8: 10 };
const inventoryCost = { 1: 310000, 2: 630000, 3: 400000, 4: 210000, 5: 120000, 6: 1350000, 7: 490000, 8: 780000 };

const insInv = db.prepare('INSERT INTO inventory (tag_id, account_data, status, order_id, cost_price, imported_at) VALUES (?, ?, ?, ?, ?, ?)');
let totalInv = 0;
for (const [tagId, count] of Object.entries(inventoryCounts)) {
  const tid = parseInt(tagId);
  for (let i = 0; i < count; i++) {
    const accountData = accountTemplates[tid]();
    const importedAt = datetime(randomDate(new Date('2025-07-01'), new Date('2026-03-10')));
    const cost = inventoryCost[tid];
    // Initially all "Sẵn sàng" — will be linked to orders later
    insInv.run(tid, accountData, 'Sẵn sàng', null, cost, importedAt);
    totalInv++;
  }
}
console.log(`✅ ${totalInv} inventory items`);

// ==================== ORDERS ====================
const fulfillmentStatuses = ['Mới tạo', 'Đang xử lý', 'Đã giao', 'Đã giao', 'Đã giao', 'Đã giao', 'Bảo hành', 'Hoàn tiền'];
const customerPayStatuses = ['Chưa thanh toán', 'Đã thanh toán', 'Đã thanh toán', 'Đã thanh toán', 'Đã thanh toán', 'Còn nợ'];
const supplierPayStatuses = ['Chưa đối soát', 'Đã đối soát', 'Đã đối soát', 'Đã đối soát', 'Đã đối soát'];

const NUM_ORDERS = 120;
const nccIds = [1, 2, 3, 4, 5]; // NCC partner IDs
const ctvIds = [6, 7, 8, 9, 12]; // CTV partner IDs
const closerIds = [6, 7, 8, 9, 10, 11]; // All non-NCC

const insOrder = db.prepare(`INSERT INTO orders (customer_id, product_id, closer_id, ctv_id, ncc_id,
  created_date, duration_days, expiry_date, fulfillment_status, customer_pay_status, supplier_pay_status,
  actual_sell_price, ncc_cost, ctv_fee_type, ctv_fee_value, ctv_fee_calculated, profit,
  credentials, short_note, internal_notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);

// Map product -> tag for inventory picking
const productToTag = { 1: 1, 2: 1, 3: 1, 4: 2, 5: 3, 6: 3, 7: 3, 8: 4, 9: 5, 10: 6, 11: 7, 12: 7, 13: 8, 14: 1, 15: 1 };
// Map product -> NCC
const productToNcc = { 1: 1, 2: 1, 3: 1, 4: 1, 5: 2, 6: 2, 7: 2, 8: 2, 9: 3, 10: 3, 11: 4, 12: 4, 13: 4, 14: 5, 15: 5 };

// Track available inventory per tag
const availableInv = {};
const allInv = db.prepare('SELECT id, tag_id FROM inventory WHERE status = ?').all('Sẵn sàng');
for (const inv of allInv) {
  if (!availableInv[inv.tag_id]) availableInv[inv.tag_id] = [];
  availableInv[inv.tag_id].push(inv.id);
}

const updateInvStatus = db.prepare('UPDATE inventory SET status = ?, order_id = ? WHERE id = ?');
const shortNotes = ['', '', '', 'Khách quen', 'Ưu đãi 10%', 'Giảm giá nhóm', 'Thanh toán trước', 'Mua lại lần 2', 'Đổi từ gói cũ', 'Nâng cấp gói', 'Mua thêm cho team', ''];
const internalNotes = ['', '', '', '', 'Cần follow up tuần sau', 'Khách hỏi về bảo hành', 'Đã gửi hướng dẫn sử dụng', 'Khách muốn mua thêm Freepik', 'Cần báo NCC nếu lỗi', ''];

const seedOrders = db.transaction(() => {
  for (let i = 0; i < NUM_ORDERS; i++) {
    const customerId = randomInt(1, NUM_CUSTOMERS);
    const productIdx = randomInt(0, products.length - 1);
    const product = products[productIdx];
    const productId = productIdx + 1;
    const nccId = productToNcc[productId];
    const closerId = Math.random() > 0.3 ? randomItem(closerIds) : null;
    const ctvId = Math.random() > 0.4 ? randomItem(ctvIds) : null;

    const createdDate = randomDate(new Date('2025-08-01'), new Date('2026-03-15'));
    const duration = product.duration;
    const expiryDate = addDays(createdDate, duration);
    const createdAt = datetime(createdDate);

    // Realistic pricing with small variance
    const variance = (Math.random() - 0.5) * 0.06; // ±3%
    const sellPrice = Math.round(product.sell * (1 + variance) / 1000) * 1000;
    const costPrice = product.cost;

    // CTV fee
    const feeType = Math.random() > 0.5 ? 'fixed' : 'percent';
    let feeValue, feeCalc;
    if (feeType === 'fixed') {
      feeValue = randomItem([10000, 20000, 30000, 50000, 0, 0]);
      feeCalc = feeValue;
    } else {
      feeValue = randomItem([5, 8, 10, 15, 0]);
      feeCalc = Math.round(sellPrice * feeValue / 100);
    }

    const profit = sellPrice - costPrice - feeCalc;
    const fulfillment = randomItem(fulfillmentStatuses);
    const customerPay = randomItem(customerPayStatuses);
    const supplierPay = randomItem(supplierPayStatuses);

    // Credentials placeholder — will link inventory after insert
    let credentials = '';
    let pickInvTagId = null;
    const tagId = productToTag[productId];
    if (['Đã giao', 'Bảo hành'].includes(fulfillment) && availableInv[tagId] && availableInv[tagId].length > 0) {
      pickInvTagId = tagId;
      const invId = availableInv[tagId][0]; // peek, don't pop yet
      const invData = db.prepare('SELECT account_data FROM inventory WHERE id = ?').get(invId);
      credentials = invData ? invData.account_data : '';
    }

    insOrder.run(
      customerId, productId, closerId, ctvId, nccId,
      createdDate, duration, expiryDate,
      fulfillment, customerPay, supplierPay,
      sellPrice, costPrice, feeType, feeValue, feeCalc, profit,
      credentials, randomItem(shortNotes), randomItem(internalNotes),
      createdAt, createdAt
    );

    // Now link inventory to the just-inserted order
    if (pickInvTagId) {
      const orderId = i + 1;
      const invId = availableInv[pickInvTagId].shift();
      updateInvStatus.run('Đã bán', orderId, invId);
    }
  }
});

seedOrders();
console.log(`✅ ${NUM_ORDERS} đơn hàng`);

// Mark some remaining inventory as "Lỗi"
const remainingReady = db.prepare("SELECT id FROM inventory WHERE status = 'Sẵn sàng'").all();
const errorCount = Math.min(8, Math.floor(remainingReady.length * 0.05));
for (let i = 0; i < errorCount; i++) {
  updateInvStatus.run('Lỗi', null, remainingReady[i].id);
}
console.log(`✅ ${errorCount} inventory marked as Lỗi`);

// ==================== SUMMARY ====================
const stats = {
  tags: db.prepare('SELECT COUNT(*) as c FROM tags').get().c,
  products: db.prepare('SELECT COUNT(*) as c FROM products').get().c,
  customers: db.prepare('SELECT COUNT(*) as c FROM customers').get().c,
  partners: db.prepare('SELECT COUNT(*) as c FROM partners').get().c,
  orders: db.prepare('SELECT COUNT(*) as c FROM orders').get().c,
  inventory: db.prepare('SELECT COUNT(*) as c FROM inventory').get().c,
  inv_ready: db.prepare("SELECT COUNT(*) as c FROM inventory WHERE status = 'Sẵn sàng'").get().c,
  inv_sold: db.prepare("SELECT COUNT(*) as c FROM inventory WHERE status = 'Đã bán'").get().c,
  inv_error: db.prepare("SELECT COUNT(*) as c FROM inventory WHERE status = 'Lỗi'").get().c,
  revenue: db.prepare('SELECT SUM(actual_sell_price) as s FROM orders').get().s,
  profit: db.prepare('SELECT SUM(profit) as s FROM orders').get().s,
};

console.log('\n📊 === DEMO DATA SUMMARY ===');
console.log(`   Tags:        ${stats.tags}`);
console.log(`   Sản phẩm:    ${stats.products}`);
console.log(`   Khách hàng:  ${stats.customers}`);
console.log(`   Đối tác:     ${stats.partners}`);
console.log(`   Đơn hàng:    ${stats.orders}`);
console.log(`   Kho hàng:    ${stats.inventory} (Sẵn sàng: ${stats.inv_ready}, Đã bán: ${stats.inv_sold}, Lỗi: ${stats.inv_error})`);
console.log(`   Doanh thu:   ${(stats.revenue / 1000000).toFixed(1)}M VNĐ`);
console.log(`   Lợi nhuận:   ${(stats.profit / 1000000).toFixed(1)}M VNĐ`);
console.log('\n🎉 Demo data created successfully!');

db.close();
