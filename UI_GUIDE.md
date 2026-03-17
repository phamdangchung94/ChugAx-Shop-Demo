# ChugAx Order — UI Guide
> Tài liệu cấu trúc, luồng điều hướng và quy cách giao diện  
> **Cập nhật:** 2026-03-10 | **Phiên bản:** v2.0

---

## 1. Kiến trúc tổng thể

```
ChugAx-Order-Railway/
├── dist/                   ← Frontend (static files)
│   ├── index.html          ← Shell HTML duy nhất (SPA)
│   ├── app.js              ← Toàn bộ logic UI & API calls
│   └── style.css           ← Design system + component styles
├── server/
│   ├── index.js            ← Express API server
│   └── database.js         ← SQLite schema + migrations
└── data/
    └── chugax.db           ← SQLite database file
```

**Mô hình:** Single-Page Application (SPA) thuần JS — không có framework.  
**Luồng:** `index.html` load `app.js` → `navigateTo(page)` → `renderPage()` → render từng page vào `#mainContent`.

---

## 2. Cấu trúc HTML Shell (`index.html`)

```
<body>
  <div class="app">
    ├── <aside class="sidebar">          ← Desktop sidebar navigation
    │   ├── .sidebar-logo-wrap           ← Logo
    │   └── <nav class="sidebar-nav">   ← Nav links (data-page attribute)
    │
    └── <main class="main-content" id="mainContent"> ← Page content injected here
  </div>

  <nav class="bottom-nav">              ← Mobile bottom navigation (5 tabs)
  <div class="mobile-menu-overlay">    ← Mobile drawer cho các page ẩn
  <div class="modal-overlay">          ← Global modal (dùng chung cho mọi form)
  <div class="toast-container">        ← Toast notification container
  <button class="fab">                 ← FAB button (mobile, tạo đơn nhanh)
  <div class="action-sheet-backdrop">  ← Bottom Action Sheet (mobile status picker)
  <div class="action-sheet">
```

---

## 3. Hệ thống Pages

### 3.1 Danh sách Pages

| Page key | Route | Mô tả | Nav |
|----------|-------|-------|-----|
| `dashboard` | default | Tổng quan, doanh thu, đơn sắp hết hạn | Sidebar + Bottom |
| `orders` | — | Danh sách & quản lý đơn hàng | Sidebar + Bottom |
| `inventory` | — | Kho tài khoản (nhập/xuất) | Sidebar + Bottom |
| `products` | — | Quản lý sản phẩm & tag | Sidebar |
| `customers` | — | Danh sách khách hàng | Sidebar + Bottom |
| `partners` | — | NCC / CTV / Bản thân | Sidebar |
| `settings` | — | Cài đặt chung | Sidebar |
| `history` | — | Lịch sử hành động + Hoàn tác | Sidebar |
| `customer-stats` | — | Thống kê theo khách hàng | Sidebar |

### 3.2 Luồng điều hướng

```
User click nav item
    → navigateTo(page)
        → cập nhật currentPage
        → highlight .nav-item.active / .bottom-nav-item.active
        → updateFab(page)           ← show/hide FAB
        → renderPage()
            → switch(currentPage)
                → renderOrders(main)
                → renderDashboard(main)
                → ...
```

### 3.3 FAB (Floating Action Button)

- **Hiển thị:** tất cả pages trừ `settings`, `history`, `customer-stats`
- **Hành động:** điều hướng về `orders` và mở modal tạo đơn mới

---

## 4. Luồng CRUD

### 4.1 Tạo / Sửa (Modal)

```
openOrderModal(id?)           ← id=undefined → tạo mới; id=number → sửa
    → openModal(title, bodyHTML, footerHTML)
        → inject vào #modalBody
        → on mobile: initModalSelectSheets()   ← wrap selects → Action Sheet

User submit
    → saveOrder()
        → gom data từ form fields
        → api('/orders', POST|PUT)
        → recordAction(...)       ← ghi vào lịch sử
        → closeModal()
        → toast()
        → renderPage()
```

### 4.2 Xóa (Confirm + Undo)

```
deleteOrder(id)
    → fetch bản ghi hiện tại (để hoàn tác)
    → confirm()
    → api('/orders/id', DELETE)
    → recordAction(...)          ← lưu snapshot để restore
    → renderPage()
    → undoToast(msg, undoFn)    ← snackbar 8 giây
        → Nếu user nhấn Hoàn tác: gọi undoFn() → re-POST
```

### 4.3 Cập nhật Status (không dùng modal)

```
openStatusSheet(orderId, field, currentValue)
    → mở Action Sheet bottom (mobile) với danh sách status
    → user chọn → selectStatusOption(orderId, field, value)
        → updateStatus() → api('/orders/id', PUT patch)
        → renderPage()
```

---

## 5. Hệ thống Components

### 5.1 Global Modal

Một modal duy nhất dùng cho tất cả forms:

```javascript
openModal(title, bodyHTML, footerHTML)
closeModal()
```

**Cấu trúc DOM:**
```html
<div class="modal-overlay">
  <div class="modal">
    <div class="modal-header">
      <h3 id="modalTitle"></h3>
      <button class="modal-close">×</button>
    </div>
    <div class="modal-body" id="modalBody">  ← inject bodyHTML </div>
    <div class="modal-footer" id="modalFooter"> ← inject footerHTML </div>
  </div>
</div>
```

### 5.2 Toast Notifications

```javascript
toast(message, type = 'success')
// type: 'success' | 'error' | 'info' | 'warning'
```

Tự động biến mất sau 3 giây. Stack nhiều toasts được.

### 5.3 Undo Snackbar

```javascript
undoToast(message, undoFn, duration = 8000)
```

Hiển thị snackbar dưới màn hình với nút "Hoàn tác". Biến mất sau `duration` ms.

### 5.4 Action Sheet (Mobile Status Picker)

```javascript
openStatusSheet(orderId, field, currentValue)
closeStatusSheet()
```

Bottom sheet slide-up với danh sách lựa chọn. Dùng cho thay đổi status trên mobile.

### 5.5 Customer Autocomplete

HTML:
```html
<div class="customer-autocomplete-wrap">
  <input id="customerSearchInput" class="form-control" placeholder="Tìm khách hàng...">
  <div class="ac-dropdown" id="customerDropdown"></div>
</div>
```

Behavior:
- Tìm kiếm **không phân biệt dấu** (normalizeVN)
- Score: tên bắt đầu bằng → tên chứa → SĐT chứa
- Kết quả highlight phần match

### 5.6 Tag Manager (Product Modal)

```html
<div class="tag-manager">
  <div class="tag-assigned">  ← Chips của tags đã chọn, có nút × để gỡ
  <details class="tag-picker">  ← Expandable, list all tags với checkbox
    <div class="tag-picker-list">
      <div class="tag-pick-row">  ← checkbox + tên tag + nút 🗑 xóa tag
```

### 5.7 Stock Pick Box (Order Modal)

```html
<div class="stock-pick-box">
  <div class="stock-pick-header">
    <span class="stock-pick-label">Bạn muốn lấy bao nhiêu TK?</span>
    <div class="stock-qty-control">
      <button class="qty-btn" onclick="adjustPickQty(-1)">−</button>
      <input class="qty-input" id="oPickQty">
      <button class="qty-btn" onclick="adjustPickQty(1)">+</button>
    </div>
    <button id="btnPickStock" onclick="pickFromStock()">Lấy hàng</button>
  </div>
  <div class="picked-preview" id="pickedItemsPreview">
    ← Preview: X TK | Giá bán | Giá vốn kho | Lợi nhuận dự kiến
```

---

## 6. Design System (CSS Variables)

Định nghĩa trong `:root` của `style.css`:

```css
/* Colors */
--bg-primary      /* #0f0f1a — Background chính */
--bg-card         /* #1a1a2e — Card background */
--bg-input        /* #252540 — Input background */
--bg-hover        /* rgba(99,102,241,0.08) */

--accent          /* #6366f1 — Indigo, màu chủ đạo */
--accent-hover    /* #4f46e5 */
--green           /* #22c55e — Thành công, doanh thu */
--red             /* #ef4444 — Lỗi, xóa */
--orange          /* #f97316 — Cảnh báo */

--text-primary    /* #f1f5f9 */
--text-secondary  /* #94a3b8 */
--text-muted      /* #64748b */

--border          /* rgba(255,255,255,0.08) */
--border-subtle   /* rgba(255,255,255,0.04) */

/* Spacing */
--radius          /* 12px — Card radius */
--radius-sm       /* 8px  — Small elements */
--radius-xs       /* 6px  — Mini elements */
```

---

## 7. Quy cách CSS

### 7.1 Naming Convention

| Pattern | Dùng cho |
|---------|----------|
| `.card` | Container với shadow, border-radius |
| `.form-group` | Wrapper của mỗi label + input |
| `.form-label` | Label cho form field |
| `.form-control` | Input, textarea, select |
| `.form-hint` | Mô tả nhỏ dưới field |
| `.btn` | Base button |
| `.btn-primary` | Nút chính (accent color) |
| `.btn-secondary` | Nút phụ |
| `.btn-ghost` | Nút không viền, hover nhẹ |
| `.btn-sm` | Nút nhỏ |
| `.status-badge` | Badge hiển thị trạng thái |
| `.status-done` | Màu xanh lá |
| `.status-error` | Màu đỏ |
| `.status-waiting` | Màu vàng |
| `.data-table` | Bảng dữ liệu |
| `.page-header` | Header của mỗi page |
| `.page-subtitle` | Subtitle xám nhỏ |
| `.stat-card` | Card thống kê |
| `.skeleton-*` | Loading placeholder |

### 7.2 Responsive Breakpoint

```css
@media (max-width: 768px) { /* Mobile styles */ }
```

- **Desktop (≥768px):** Sidebar layout, data table
- **Mobile (<768px):** Bottom nav, card view, action sheets, FAB

### 7.3 Component Classes mới (v2.0)

| Class | Component |
|-------|-----------|
| `.customer-autocomplete-wrap` | Wrapper autocomplete |
| `.ac-dropdown` | Dropdown list kết quả |
| `.ac-item` | Mỗi kết quả tìm kiếm |
| `.ac-name`, `.ac-sub` | Tên và subtitle của kết quả |
| `.tag-manager` | Wrapper tag management |
| `.tag-chip` | Tag đã chọn (pill shape) |
| `.tag-chip-remove` | Nút × gỡ tag |
| `.tag-picker` | `<details>` picker |
| `.tag-pick-row` | Dòng mỗi tag trong picker |
| `.stock-pick-box` | Khu vực lấy hàng kho |
| `.stock-qty-control` | Stepper +/− số lượng |
| `.qty-btn`, `.qty-input` | Nút và input của stepper |
| `.picked-preview` | Preview thông tin đã pick |
| `.cust-order-detail` | Expandable row orders của KH |
| `.history-type-badge` | Badge loại hành động lịch sử |

---

## 8. JavaScript Patterns

### 8.1 API calls

```javascript
// Hàm api() là wrapper chung
await api('/orders')                                    // GET
await api('/orders', { method: 'POST', body: {...} })   // POST
await api('/orders/1', { method: 'PUT', body: {...} })  // PUT
await api('/orders/1', { method: 'DELETE' })            // DELETE
```

Tự động thêm `Content-Type: application/json` và parse response.

### 8.2 Page Rendering Pattern

```javascript
async function renderOrders(main) {
  // 1. Set HTML
  main.innerHTML = `<div class="page-fade-in">
    <div class="page-header">...</div>
    <div class="card">...</div>
  </div>`;
  
  // 2. Fetch data
  const orders = await api('/orders');
  
  // 3. Inject rendered rows
  document.getElementById('ordersTbody').innerHTML = orders.map(renderRow).join('');
}
```

### 8.3 Form Fields Convention

Tất cả form fields trong modal dùng ID có prefix theo entity:
- **Order:** `oProduct`, `oSell`, `oNccCost`, `oCDate`, `oPickQty`, ...
- **Product:** `pName`, `pDur`, `pCost`, `pSell`, ...
- **Customer:** `cName`, `cPhone`, `cLink`, `cNotes`

### 8.4 Search/Filter — Vietnamese Normalization

```javascript
// Luôn dùng normalizeVN() trước khi so sánh
const query = normalizeVN(inputValue);
const match = normalizeVN(item.name).includes(query);
// → 'Manh' tìm được 'Mạnh', 'nguyen' tìm được 'Nguyễn'
```

### 8.5 Status Colors Map

```javascript
const _statusColors = {
  'Mới tạo':         '#818cf8',
  'Đang chờ NCC':    '#f59e0b',
  'Đang lấy từ Kho': '#06b6d4',
  'Đã giao khách':   '#22c55e',
  'Lỗi/Bảo hành':    '#ef4444',
  'Hoàn thành':      '#10b981',
  'Chưa thanh toán': '#f59e0b',
  'Đã thanh toán đủ':'#22c55e',
  'Kho có sẵn':      '#10b981',
  ...
}
```

### 8.6 Action History System

```javascript
recordAction(label, type, undoData)
// type: 'create_order' | 'update_order' | 'delete_order'
// Lưu vào localStorage, tối đa 10 entries
// Xem tại page 'history'
```

---

## 9. Server API Reference

### Base URL: `/api`

| Method | Endpoint | Mô tả |
|--------|----------|-------|
| GET | `/orders` | Danh sách đơn (query: search, fulfillment_status, ...) |
| POST | `/orders` | Tạo đơn mới |
| GET | `/orders/:id` | Chi tiết đơn |
| PUT | `/orders/:id` | Cập nhật đơn |
| DELETE | `/orders/:id` | Xóa đơn |
| GET | `/products` | Danh sách sản phẩm (kèm tags) |
| POST | `/products` | Tạo sản phẩm |
| GET | `/customers` | Danh sách khách hàng |
| GET | `/tags` | Danh sách tags (kèm available_stock) |
| GET | `/inventory` | Danh sách kho (query: tag_id, status, search) |
| POST | `/inventory/bulk` | Nhập kho hàng loạt (fields: tag_id, data_text, cost_price) |
| POST | `/inventory/pick-preview` | Preview pick N items (trả về cost_price từng item) |
| POST | `/inventory/pick` | Thực hiện pick (đánh dấu Đã bán) |
| GET | `/inventory/available/:tagId` | Đếm TK sẵn sàng theo tag |
| GET | `/dashboard` | Thống kê tổng hợp |
| GET | `/partners` | Danh sách đối tác |

---

## 10. Luồng nghiệp vụ chính

### 10.1 Tạo đơn từ kho

```
Mở modal tạo đơn
→ Chọn khách hàng (autocomplete)
→ Chọn sản phẩm → onProductChange()
    → Kiểm tra kho → hiển thị stock count
    → Auto-fill giá bán, giá nhập, thời hạn
→ [Nếu có kho] Chọn số lượng → "Lấy hàng"
    → pickFromStock() → pick-preview API
    → Điền tài khoản vào ô Credentials
    → oSell = đơn_giá × số_TK
    → oNccCost = tổng cost_price thực từ kho
    → Hiển thị preview: Giá bán | Giá vốn kho | Lợi nhuận dự kiến
→ Nhấn Lưu → saveOrder()
    → Lưu đơn + link inventory_ids
    → supplier_pay_status tự động = "Kho có sẵn"
```

### 10.2 Lợi nhuận (Profit Calculation)

```
Profit = Sell Price - NCC Cost - CTV Fee

CTV Fee:
  - type = 'percent' → ctv_fee = sell × (fee_value / 100)
  - type = 'fixed'   → ctv_fee = fee_value

Khi lấy từ kho:
  - NCC Cost = sum(cost_price của từng TK thực tế đã pick)
  - Không phải 0, không phải default_cost_price
```

### 10.3 Warranty Flow

```
Order có Inventory linked → Nút "Bảo hành" trên đơn
→ warrantyOrder(orderId)
    → chọn tag để pick TK thay thế
    → /inventory/pick (purpose='warranty') → status = 'Đã đền bù'
    → Credentials cũ → credentials mới
    → fulfillment_status → 'Lỗi/Bảo hành'
```

---

## 11. Quy cách bổ sung tính năng mới

### Thêm Page mới

1. Thêm nav item vào `index.html` (sidebar + mobile drawer)
2. Thêm `case 'page-name'` vào switch trong `renderPage()`
3. Viết `async function renderPageName(main)` theo pattern mục 8.2
4. Nếu page có FAB → cập nhật `hiddenPages` trong `updateFab()`

### Thêm Form Field

1. Thêm HTML field với ID có prefix entity (`o`, `p`, `c`, ...)
2. Gom trong `saveEntity()`: đọc `.value` và đưa vào body
3. Nếu mobile → đảm bảo `initModalSelectSheets()` hoặc `initMobileSelectSheets()` bao phủ

### Thêm Status mới

1. Thêm vào `_statusColors` map
2. Thêm vào `optionsMap` trong `openStatusSheet()`
3. Thêm vào `statusClass()` nếu cần màu
4. Cập nhật `CHECK()` constraint trong SQLite (cần migration)

---

*Tài liệu này được tự động tạo từ codebase hiện tại. Cập nhật khi có thay đổi lớn.*
