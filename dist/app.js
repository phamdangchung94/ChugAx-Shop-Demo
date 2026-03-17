// ==================== API & UTILS ====================
let currentPage = 'orders';
let tagsCache = [];
let _activeAbortController = null; // For cancelling in-flight requests on page change
let _pageCleanupFns = []; // Cleanup functions for event listeners

// Vietnamese diacritic normalization — 'Manh' matches 'Mạnh'
function normalizeVN(str) {
  if (!str) return '';
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .toLowerCase();
}

// ==================== ACTION HISTORY (last 10, persisted to localStorage) ====================
const ACTION_HISTORY_KEY = 'chugax_action_history';
const MAX_HISTORY = 10;

function getActionHistory() {
  try { return JSON.parse(localStorage.getItem(ACTION_HISTORY_KEY) || '[]'); } catch { return []; }
}

function saveActionHistory(history) {
  localStorage.setItem(ACTION_HISTORY_KEY, JSON.stringify(history.slice(-MAX_HISTORY)));
}

function recordAction(label, type, undoData) {
  const history = getActionHistory();
  history.push({
    id: Date.now(),
    label,
    type,       // 'create_order' | 'update_order' | 'delete_order' | 'create_customer' | ...
    undoData,   // data needed to undo
    time: new Date().toISOString()
  });
  saveActionHistory(history);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeHtml(value) {
  const el = document.createElement('textarea');
  el.innerHTML = String(value ?? '');
  return el.value;
}

function sanitizeResponse(value) {
  if (Array.isArray(value)) return value.map(sanitizeResponse);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = sanitizeResponse(v);
    return out;
  }
  return typeof value === 'string' ? escapeHtml(value) : value;
}

function safeExternalUrl(url) {
  if (!url) return '';
  try {
    const u = new URL(decodeHtml(String(url)), window.location.origin);
    if (['http:', 'https:', 'mailto:', 'tel:'].includes(u.protocol)) return u.href;
    return '';
  } catch {
    return '';
  }
}

async function api(path, opts = {}) {
  const o = { headers: { 'Content-Type': 'application/json' }, ...opts };
  if (o.body && typeof o.body === 'object') o.body = JSON.stringify(o.body);
  const r = await fetch(`/api${path}`, o);
  if (r.status === 401) {
    window.location.href = '/login';
    throw new Error('Phiên đăng nhập đã hết hạn');
  }
  if (!r.ok) {
    const e = await r.json().catch(() => ({}));
    throw new Error(e.error || r.statusText);
  }
  const data = await r.json();
  const method = (o.method || 'GET').toUpperCase();
  return method === 'GET' ? sanitizeResponse(data) : data;
}

function toast(msg, type = 'success') {
  const c = document.getElementById('toastContainer');
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.textContent = msg;
  c.appendChild(t);
  setTimeout(() => t.remove(), type === 'error' ? 6000 : 3000);
}

// Critical error alert — modal with red styling, requires OK click
function alertError(title, msg) {
  const safeTitle = escapeHtml(title);
  const safeMsg = escapeHtml(msg);
  openModal(`⚠️ ${title}`, `
    <div style="text-align:center;padding:16px 0">
      <div style="font-size:48px;margin-bottom:12px">🚫</div>
      <div style="font-size:16px;font-weight:600;color:#ef4444;margin-bottom:8px">${safeTitle}</div>
      <div style="color:var(--text-secondary);font-size:14px">${safeMsg}</div>
    </div>`,
    `<button class="btn btn-primary" onclick="closeModal()">OK, đã hiểu</button>`);
}

// Undo snackbar system
let undoTimer = null;
function undoToast(msg, undoFn, duration = 7000) {
  // Remove existing undo snackbar
  const existing = document.querySelector('.undo-snackbar');
  if (existing) { clearTimeout(undoTimer); existing.remove(); }
  const bar = document.createElement('div');
  bar.className = 'undo-snackbar';
  const text = document.createElement('span');
  text.textContent = msg;
  const btn = document.createElement('button');
  btn.className = 'undo-btn';
  btn.id = 'undoActionBtn';
  btn.textContent = 'Hoàn tác';
  bar.appendChild(text);
  bar.appendChild(btn);
  document.body.appendChild(bar);
  requestAnimationFrame(() => bar.classList.add('show'));
  btn.onclick = async () => {
    clearTimeout(undoTimer);
    try { await undoFn(); toast('Đã hoàn tác!'); renderPage(); } catch (e) { toast('Lỗi hoàn tác: ' + e.message, 'error'); }
    bar.remove();
  };
  undoTimer = setTimeout(() => { bar.classList.remove('show'); setTimeout(() => bar.remove(), 300); }, duration);
}

function openModal(title, bodyHTML, footerHTML = '') {
  document.getElementById('modalTitle').textContent = title;
  document.getElementById('modalBody').innerHTML = bodyHTML;
  document.getElementById('modalFooter').innerHTML = footerHTML;
  document.getElementById('modalOverlay').classList.add('active');
  // V10: auto-wrap selects in modals on mobile
  if (typeof isMobile === 'function' && isMobile()) setTimeout(() => initModalSelectSheets(), 50);
}
function closeModal() {
  document.getElementById('modalOverlay').classList.remove('active');
  if (typeof pickedInventoryIds !== 'undefined') pickedInventoryIds = [];
  if (typeof currentOrderProductId !== 'undefined') currentOrderProductId = null;
  window._pickedTotalCost = 0;
  window._pickedTemplateMsg = '';
}

// Promise-based confirm — replaces native window.confirm() to avoid Chrome blocking
function confirmModal(message, { title = 'Xác nhận', confirmText = 'Xác nhận', cancelText = 'Huỷ', danger = false } = {}) {
  return new Promise((resolve) => {
    const btnClass = danger ? 'btn btn-danger' : 'btn btn-primary';
    openModal(title, `
      <div style="text-align:center;padding:12px 0">
        <div style="font-size:36px;margin-bottom:12px">${danger ? '⚠️' : '❓'}</div>
        <div style="font-size:15px;color:var(--text-primary)">${escapeHtml(message)}</div>
      </div>`,
      `<button class="${btnClass}" id="confirmYesBtn">${confirmText}</button>
       <button class="btn btn-ghost" id="confirmNoBtn">${cancelText}</button>`
    );
    const yes = document.getElementById('confirmYesBtn');
    const no = document.getElementById('confirmNoBtn');
    const done = (val) => { closeModal(); resolve(val); };
    yes.onclick = () => done(true);
    no.onclick = () => done(false);
  });
}


// ==================== BOTTOM ACTION SHEET (Generic) ====================
const _statusColors = {
  'Mới tạo': '#818cf8', 'Đang chờ NCC': '#f59e0b', 'Đang lấy từ Kho': '#06b6d4',
  'Đã giao khách': '#22c55e', 'Lỗi/Bảo hành': '#ef4444', 'Hoàn thành': '#10b981',
  'Chưa thanh toán': '#f59e0b', 'Khách nợ một phần': '#f97316', 'Đã thanh toán đủ': '#22c55e',
  'Chưa đối soát': '#06b6d4', 'Đã trả tiền NCC': '#22c55e', 'Kho có sẵn': '#10b981',
  'Sẵn sàng': '#22c55e', 'Đã bán': '#818cf8', 'Đã đền bù': '#f59e0b', 'Lỗi': '#ef4444',
  'CTV': '#818cf8', 'NCC': '#f59e0b', 'Bản thân': '#22c55e'
};
// Order status sheet (existing)
window.openStatusSheet = (orderId, field, currentValue) => {
  const titles = { fulfillment_status: 'Trạng thái triển khai', customer_pay_status: 'TT Thanh toán khách', supplier_pay_status: 'TT Nhà cung cấp' };
  const optionsMap = {
    fulfillment_status: ['Mới tạo', 'Đang chờ NCC', 'Đang lấy từ Kho', 'Đã giao khách', 'Lỗi/Bảo hành', 'Hoàn thành'],
    customer_pay_status: ['Chưa thanh toán', 'Khách nợ một phần', 'Đã thanh toán đủ'],
    supplier_pay_status: ['Chưa đối soát', 'Đã trả tiền NCC', 'Kho có sẵn']
  };
  document.getElementById('asTitle').textContent = titles[field] || field;
  const opts = optionsMap[field] || [];
  document.getElementById('asOptions').innerHTML = opts.map(opt => {
    const color = _statusColors[opt] || '#888';
    const sel = opt === currentValue ? ' selected' : '';
    return `<div class="action-sheet-option${sel}" ontouchend="selectStatusOption(${orderId},'${field}','${opt.replace(/'/g, "\\'")}');event.preventDefault()"
      onclick="selectStatusOption(${orderId},'${field}','${opt.replace(/'/g, "\\'")}')"
    ><span class="as-dot" style="background:${color}"></span>${opt}${sel ? ' ✓' : ''}</div>`;
  }).join('');
  document.getElementById('asBackdrop').classList.add('open');
  setTimeout(() => document.getElementById('actionSheet').classList.add('open'), 10);
};
window.closeStatusSheet = () => {
  const sheet = document.getElementById('actionSheet');
  sheet.classList.remove('open');
  setTimeout(() => {
    document.getElementById('asBackdrop').classList.remove('open');
    sheet.classList.remove('search-sheet');
    const searchBar = sheet.querySelector('.action-sheet-search');
    if (searchBar) searchBar.remove();
  }, 300);
};
window.selectStatusOption = async (orderId, field, value) => {
  closeStatusSheet();
  await updateStatus(orderId, field, value);
  renderPage();
};

// Generic filter sheet: works with any <select> element
window.openFilterSheet = (selectId, title) => {
  const sel = document.getElementById(selectId);
  if (!sel) return;
  document.getElementById('asTitle').textContent = title || 'Chọn';
  const opts = [...sel.options];
  document.getElementById('asOptions').innerHTML = opts.map(opt => {
    const color = _statusColors[opt.textContent] || '#6366f1';
    const selected = opt.selected ? ' selected' : '';
    const val = opt.value.replace(/'/g, "\\'");
    return `<div class="action-sheet-option${selected}" ontouchend="selectFilterOption('${selectId}','${val}');event.preventDefault()"
      onclick="selectFilterOption('${selectId}','${val}')"
    ><span class="as-dot" style="background:${color}"></span>${opt.textContent}${selected ? ' ✓' : ''}</div>`;
  }).join('');
  document.getElementById('asBackdrop').classList.add('open');
  setTimeout(() => document.getElementById('actionSheet').classList.add('open'), 10);
};
window.selectFilterOption = (selectId, value) => {
  closeStatusSheet();
  const sel = document.getElementById(selectId);
  if (sel) {
    sel.value = value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }
};

// Auto-init: wrap all page-level selects with mobile tappable badges
window.initMobileSelectSheets = () => {
  if (!isMobile()) return;
  // Target filter bar selects and any select with data-mobile-sheet attribute
  document.querySelectorAll('.filter-bar select, .filter-advanced select, .page-header select, .page-actions select, [data-mobile-sheet]').forEach(sel => {
    if (sel.dataset.mobileWrapped) return;
    sel.dataset.mobileWrapped = '1';
    // Create a tappable badge next to the select
    const badge = document.createElement('span');
    badge.className = 'mobile-filter-badge';
    const title = sel.options[0]?.textContent || 'Chọn';
    const updateBadge = () => {
      const curOpt = sel.options[sel.selectedIndex];
      badge.textContent = curOpt ? curOpt.textContent : title;
      badge.className = 'mobile-filter-badge' + (sel.value ? ' active' : '');
    };
    updateBadge();
    badge.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      openFilterSheet(sel.id, title);
    });
    badge.addEventListener('touchend', (e) => {
      e.preventDefault(); e.stopPropagation();
      openFilterSheet(sel.id, title);
    });
    sel.addEventListener('change', updateBadge);
    sel.parentElement.insertBefore(badge, sel.nextSibling);
    sel.style.display = 'none';
  });
};

// ==================== SEARCHABLE BOTTOM SHEET (for Forms) ====================
window.openSearchSheet = (selectId, title) => {
  const sel = document.getElementById(selectId);
  if (!sel) return;
  const sheet = document.getElementById('actionSheet');
  const optContainer = document.getElementById('asOptions');
  document.getElementById('asTitle').textContent = title || 'Chọn';
  const allOpts = [...sel.options].map(o => ({ value: o.value, text: o.textContent, selected: o.selected, dataAttrs: { ...o.dataset } }));
  const isLongList = allOpts.length > 8;

  // Add/remove search class
  if (isLongList) {
    sheet.classList.add('search-sheet');
  } else {
    sheet.classList.remove('search-sheet');
  }

  const renderOpts = (filter = '') => {
    const f = filter.toLowerCase();
    const filtered = f ? allOpts.filter(o => o.text.toLowerCase().includes(f)) : allOpts;
    optContainer.innerHTML = filtered.length ? filtered.map(opt => {
      const color = _statusColors[opt.text] || '#6366f1';
      const selected = opt.value === sel.value ? ' selected' : '';
      const val = opt.value.replace(/'/g, "\\'");
      return `<div class="action-sheet-option${selected}" ontouchend="selectFormOption('${selectId}','${val}');event.preventDefault()"
        onclick="selectFormOption('${selectId}','${val}')"
      ><span class="as-dot" style="background:${color}"></span>${opt.text}${selected ? ' ✓' : ''}</div>`;
    }).join('') : '<div class="action-sheet-option" style="color:var(--text-muted);pointer-events:none">Không tìm thấy kết quả</div>';
  };
  renderOpts();

  // Add search bar for long lists
  const existingSearch = sheet.querySelector('.action-sheet-search');
  if (isLongList) {
    if (!existingSearch) {
      const searchDiv = document.createElement('div');
      searchDiv.className = 'action-sheet-search';
      searchDiv.innerHTML = '<input type="text" placeholder="🔍 Tìm kiếm..." autocomplete="off" />';
      sheet.insertBefore(searchDiv, optContainer);
    }
    const searchInput = sheet.querySelector('.action-sheet-search input');
    searchInput.value = '';
    searchInput.oninput = (e) => renderOpts(e.target.value);
    // Focus search after sheet animation
    setTimeout(() => searchInput.focus(), 350);
  } else if (existingSearch) {
    existingSearch.remove();
  }

  document.getElementById('asBackdrop').classList.add('open');
  setTimeout(() => sheet.classList.add('open'), 10);
};

window.selectFormOption = (selectId, value) => {
  closeStatusSheet();
  const sel = document.getElementById(selectId);
  if (!sel) return;
  sel.value = value;
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  // Update the mobile-form-select badge if exists
  const badge = sel.parentElement?.querySelector('.mobile-form-select');
  if (badge) {
    const curOpt = sel.options[sel.selectedIndex];
    badge.querySelector('.mfs-label').textContent = curOpt ? curOpt.textContent : '-- Chọn --';
    badge.classList.toggle('has-value', !!sel.value);
  }
};

// Auto-wrap modal form selects with tappable fields on mobile
window.initModalSelectSheets = () => {
  if (!isMobile()) return;
  document.querySelectorAll('.modal-body select.form-control').forEach(sel => {
    if (sel.dataset.mobileWrapped) return;
    sel.dataset.mobileWrapped = '1';
    // Get title from preceding label
    const label = sel.closest('.form-group')?.querySelector('.form-label');
    const title = label ? label.textContent : 'Chọn';
    // Create tappable field
    const badge = document.createElement('div');
    badge.className = 'mobile-form-select';
    const curOpt = sel.options[sel.selectedIndex];
    const displayText = (curOpt && sel.value) ? curOpt.textContent : '-- Chọn --';
    badge.innerHTML = `<span class="mfs-label">${displayText}</span><span class="mfs-arrow">▼</span>`;
    if (sel.value) badge.classList.add('has-value');
    badge.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      openSearchSheet(sel.id, title);
    });
    badge.addEventListener('touchend', (e) => {
      e.preventDefault(); e.stopPropagation();
      openSearchSheet(sel.id, title);
    });
    // Listen for programmatic changes
    sel.addEventListener('change', () => {
      const opt = sel.options[sel.selectedIndex];
      badge.querySelector('.mfs-label').textContent = (opt && sel.value) ? opt.textContent : '-- Chọn --';
      badge.classList.toggle('has-value', !!sel.value);
    });
    sel.parentElement.insertBefore(badge, sel.nextSibling);
    sel.style.display = 'none';
  });
};



function money(v) { return (v || 0).toLocaleString('vi-VN') + 'đ'; }
function fmtDate(d) { if (!d) return '-'; const p = d.split('-'); return `${p[2]}/${p[1]}/${p[0]}`; }
function fmtDateTime(dt) {
  if (!dt) return '-';
  try {
    const parts = dt.split(' ');
    const dateParts = parts[0].split('-');
    const time = parts[1] ? parts[1].substring(0, 5) : '';
    return `${dateParts[2]}/${dateParts[1]}/${dateParts[0]}${time ? ' ' + time : ''}`;
  } catch (e) { return dt; }
}

function localTodayYmd() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function tagHTML(tags) {
  if (!tags || !tags.length) return '';
  return tags.map(t => `<span class="tag" style="background:${t.color}22;color:${t.color};border:1px solid ${t.color}44">${t.name}</span>`).join('');
}

function contactLinkHTML(rawUrl, label) {
  const safeUrl = safeExternalUrl(rawUrl);
  if (!safeUrl) return '-';
  return `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color:var(--accent)">${label}</a>`;
}

function statusClass(val) {
  if (['Hoàn thành', 'Đã thanh toán đủ', 'Đã trả tiền NCC', 'Kho có sẵn'].includes(val)) return 'status-done';
  if (['Lỗi/Bảo hành'].includes(val)) return 'status-error';
  if (['Đang chờ NCC', 'Đang lấy từ Kho', 'Khách nợ một phần'].includes(val)) return 'status-waiting';
  return '';
}

function isMobile() { return window.innerWidth < 768; }

async function loadTags() { tagsCache = await api('/tags'); return tagsCache; }

// Debounce utility
function debounce(fn, delay = 300) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), delay); };
}

// FAB action: navigate to Orders and open create modal
window.fabAction = () => {
  if (currentPage !== 'orders') {
    navigateTo('orders');
    setTimeout(() => window.openOrderModal && window.openOrderModal(), 400);
  } else {
    window.openOrderModal && window.openOrderModal();
  }
};

// Update FAB visibility based on current page
function updateFab(page) {
  const fab = document.getElementById('fabBtn');
  if (!fab) return;
  const hiddenPages = ['settings'];
  fab.classList.toggle('hidden', hiddenPages.includes(page));
}

// Toggle advanced order filters
window.toggleOrderFilters = () => {
  const panel = document.getElementById('filterAdvanced');
  const btn = document.getElementById('filterToggleBtn');
  if (!panel) return;
  panel.classList.toggle('open');
  const isOpen = panel.classList.contains('open');
  if (btn) btn.textContent = isOpen ? '✕ Ẩn lọc' : '⚙ Lọc';
};

function navigateTo(page) {
  currentPage = page;
  document.querySelectorAll('.nav-item').forEach(n => {
    n.classList.toggle('active', n.dataset.page === page);
  });
  // Bottom nav active states
  document.querySelectorAll('.bottom-nav-item').forEach(n => {
    n.classList.toggle('active', n.dataset.page === page);
  });
  updateFab(page);
  renderPage();
}

window.toggleMobileMenu = () => {
  const overlay = document.getElementById('mobileMenuOverlay');
  overlay.classList.add('active');
  overlay.setAttribute('aria-hidden', 'false');
  // Focus first menu item for keyboard nav
  const firstItem = overlay.querySelector('.mobile-menu-item');
  if (firstItem) firstItem.focus();
};
window.closeMobileMenu = () => {
  const overlay = document.getElementById('mobileMenuOverlay');
  overlay.classList.remove('active');
  overlay.setAttribute('aria-hidden', 'true');
};

// Swipe handler for mobile cards
function enableSwipe(el, onSwipeLeft) {
  let startX = 0, startY = 0, currentX = 0, swiping = false, isHorizontal = null;
  el.addEventListener('touchstart', e => {
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    currentX = startX;
    swiping = true;
    isHorizontal = null;
  }, { passive: true });
  el.addEventListener('touchmove', e => {
    if (!swiping) return;
    currentX = e.touches[0].clientX;
    const dx = Math.abs(startX - currentX);
    const dy = Math.abs(startY - e.touches[0].clientY);
    // Determine swipe direction on first significant movement
    if (isHorizontal === null && (dx > 5 || dy > 5)) {
      isHorizontal = dx > dy;
    }
    if (!isHorizontal) return; // vertical scroll — don't interfere
    const deltaX = startX - currentX;
    const content = el.querySelector('.m-card-swipe-content');
    if (content && deltaX > 0 && deltaX < 120) {
      content.style.transform = `translateX(-${deltaX}px)`;
    }
  }, { passive: true });
  el.addEventListener('touchend', () => {
    const dx = startX - currentX;
    const content = el.querySelector('.m-card-swipe-content');
    if (isHorizontal && dx > 60) {
      el.classList.add('swiped');
      if (content) content.style.transform = 'translateX(-80px)';
      if (onSwipeLeft) onSwipeLeft();
    } else {
      el.classList.remove('swiped');
      if (content) content.style.transform = '';
    }
    swiping = false;
    isHorizontal = null;
  }, { passive: true });
  // Tap anywhere to reset swiped state
  el.addEventListener('click', () => {
    if (el.classList.contains('swiped')) {
      el.classList.remove('swiped');
      const content = el.querySelector('.m-card-swipe-content');
      if (content) content.style.transform = '';
    }
  });
}

function cleanupPage() {
  // Remove old event listeners to prevent memory leaks
  for (const fn of _pageCleanupFns) { try { fn(); } catch {} }
  _pageCleanupFns = [];
  // Cancel any in-flight requests
  if (_activeAbortController) { _activeAbortController.abort(); _activeAbortController = null; }
  // Clear page-scoped globals to prevent memory accumulation
  window._custStatsData = null;
  window._tplCache = null;
}
function addPageListener(el, event, handler, opts) {
  if (!el) return;
  el.addEventListener(event, handler, opts);
  _pageCleanupFns.push(() => el.removeEventListener(event, handler, opts));
}
async function renderPage() {
  cleanupPage();
  const main = document.getElementById('mainContent');
  // Show skeleton loading
  main.innerHTML = `
    <div class="page-fade-in">
      <div class="page-header"><div><div class="skeleton skeleton-line wide" style="height:24px;margin-bottom:6px"></div><div class="skeleton skeleton-line narrow"></div></div></div>
      <div class="stats-grid">${[1, 2, 3, 4].map(() => `<div class="skeleton-card"><div class="skeleton skeleton-stat"></div></div>`).join('')}</div>
      ${[1, 2, 3].map(() => `<div class="skeleton-card"><div class="skeleton skeleton-line full"></div><div class="skeleton skeleton-line wide"></div><div class="skeleton skeleton-line medium"></div></div>`).join('')}
    </div>`;
  try {
    await loadTags();
    switch (currentPage) {
      case 'dashboard': await renderDashboard(main); break;
      case 'orders': await renderOrders(main); break;
      case 'inventory': await renderInventory(main); break;
      case 'products': await renderProducts(main); break;
      case 'customers': await renderCustomers(main); break;
      case 'partners': await renderPartners(main); break;
      case 'settings': await renderSettings(main); break;
      case 'history': renderHistory(main); break;
      case 'customer-stats': await renderCustomerStats(main); break;
      case 'lifecycle': await renderLifecycle(main); break;
      case 'reports': await renderReports(main); break;
    }
    // Apply fade-in to newly rendered content
    main.firstElementChild && main.firstElementChild.classList.add('page-fade-in');
    // Auto-wrap selects with bottom sheet badges on mobile
    setTimeout(() => initMobileSelectSheets(), 50);
  } catch (e) { main.innerHTML = `<div class="card" style="color:var(--red)">Lỗi: ${escapeHtml(e.message)}</div>`; }
}

// ==================== DASHBOARD ====================
// Helper: render a single expiry tier section
function renderExpiryTier(title, orders, color) {
  if (!orders || !orders.length) return '';
  return `<div class="expiry-tier">
    <div class="expiry-tier-title" style="color:${color};border-bottom-color:${color}">${title} (${orders.length})</div>
    ${orders.map(o => {
    const jsonData = JSON.stringify({ customer_name: o.customer_name || '', product_name: o.product_name || '', created_date: o.created_date || '', expiry_date: o.expiry_date || '', actual_sell_price: o.actual_sell_price || 0 }).replace(/"/g, '&quot;');
    return `<div class="expiry-item">
        <div class="expiry-item-info"><strong>${o.customer_name || 'N/A'}</strong> - ${o.product_name || ''} <span class="expiry-date" style="color:${color}">(${fmtDate(o.expiry_date)})</span></div>
        <div class="expiry-item-actions">
          <button class="btn btn-sm btn-secondary" onclick='copyRenewalMsg(${jsonData})'>📝 Gia hạn</button>
          <button class="btn btn-sm btn-ghost" onclick="viewOrder(${o.id})">👁️</button>
        </div>
      </div>`;
  }).join('')}
  </div>`;
}
async function renderDashboard(main) {
  const [stats, expiring, debts, source, daily] = await Promise.all([
    api('/dashboard/stats'), api('/dashboard/expiring'), api('/dashboard/debts'),
    api('/dashboard/by-source'), api('/dashboard/daily?days=30')
  ]);
  main.innerHTML = `
    <div class="page-header"><div><div class="page-title">Dashboard</div><div class="page-subtitle">Tổng quan hệ thống</div></div></div>
    <div class="stats-grid">
      <div class="stat-card"><div class="stat-label">Doanh thu tháng</div><div class="stat-value green">${money(stats.monthly_revenue)}</div></div>
      <div class="stat-card green"><div class="stat-label">Lợi nhuận tháng</div><div class="stat-value green">${money(stats.monthly_profit)}</div></div>
      <div class="stat-card orange"><div class="stat-label">Đơn hàng tháng</div><div class="stat-value orange">${stats.monthly_orders}</div></div>
      <div class="stat-card cyan"><div class="stat-label">Kho sẵn sàng</div><div class="stat-value cyan">${stats.inventory_available} / ${stats.inventory_total}</div></div>
      <div class="stat-card"><div class="stat-label">Tổng DT tất cả</div><div class="stat-value">${money(stats.all_time_revenue)}</div></div>
      <div class="stat-card green"><div class="stat-label">Tổng LN tất cả</div><div class="stat-value green">${money(stats.all_time_profit)}</div></div>
    </div>
    <div class="section-title">📊 Doanh thu theo nguồn (Tháng này)</div>
    <div class="source-cards">
      <div class="source-card"><h4>🧑 Bản thân bán</h4>
        <div style="display:flex;gap:20px"><div><div class="stat-label">Doanh thu</div><div style="font-size:20px;font-weight:700;color:var(--green)">${money(source.monthly.self.revenue)}</div></div>
        <div><div class="stat-label">Lợi nhuận</div><div style="font-size:20px;font-weight:700;color:var(--cyan)">${money(source.monthly.self.profit)}</div></div>
        <div><div class="stat-label">Đơn</div><div style="font-size:20px;font-weight:700">${source.monthly.self.orders}</div></div></div>
      </div>
      <div class="source-card"><h4>👥 CTV mang lại</h4>
        <div style="display:flex;gap:20px"><div><div class="stat-label">Doanh thu</div><div style="font-size:20px;font-weight:700;color:var(--green)">${money(source.monthly.ctv.revenue)}</div></div>
        <div><div class="stat-label">Lợi nhuận</div><div style="font-size:20px;font-weight:700;color:var(--cyan)">${money(source.monthly.ctv.profit)}</div></div>
        <div><div class="stat-label">Đơn</div><div style="font-size:20px;font-weight:700">${source.monthly.ctv.orders}</div></div></div>
      </div>
    </div>
    <div class="dashboard-grid">
      <div class="card"><div class="section-title">📅 Doanh thu theo ngày</div>
        <div class="table-container"><table class="daily-table"><thead><tr><th>Ngày</th><th>Đơn</th><th>Doanh thu</th><th>Lợi nhuận</th></tr></thead>
        <tbody>${daily.length ? daily.map(d => `<tr><td>${fmtDate(d.date)}</td><td>${d.orders}</td><td style="color:var(--green)">${money(d.revenue)}</td><td style="color:var(--cyan)">${money(d.profit)}</td></tr>`).join('') : '<tr><td colspan="4" class="table-empty">Chưa có dữ liệu</td></tr>'}</tbody></table></div>
        <div class="mobile-card-list">${daily.length ? daily.map(d => `<div class="m-card" style="margin-bottom:0"><div class="m-card-body" style="padding:10px 14px"><div class="m-card-grid"><div class="m-card-field"><label>Ngày</label><p>${fmtDate(d.date)}</p></div><div class="m-card-field"><label>Đơn</label><p>${d.orders}</p></div><div class="m-card-field"><label>Doanh thu</label><p style="color:var(--green)">${money(d.revenue)}</p></div><div class="m-card-field"><label>Lợi nhuận</label><p style="color:var(--cyan)">${money(d.profit)}</p></div></div></div></div>`).join('') : '<div class="table-empty" style="padding:20px;text-align:center">Chưa có dữ liệu</div>'}</div>
      </div>
      <div class="card"><div class="section-title">⚠️ Cảnh báo gia hạn</div>
        ${renderExpiryTier('🔴 Hôm nay hết hạn / Quá hạn', expiring.today_expired, '#ef4444')}
        ${renderExpiryTier('🟠 Ngày mai hết hạn', expiring.tomorrow, '#f59e0b')}
        ${renderExpiryTier(`🟡 Sắp hết hạn (${expiring.days} ngày)`, expiring.within_warning_days || expiring.within_3_days, '#eab308')}
        ${!expiring.today_expired?.length && !expiring.tomorrow?.length && !expiring.within_3_days?.length ? '<div class="table-empty">Không có đơn sắp hết hạn 🎉</div>' : ''}
      </div>
    </div>
    <div class="card" style="margin-top:16px"><div class="section-title" style="display:flex;align-items:center;justify-content:space-between">🏆 Hiệu suất Đối tác
      <div class="perf-filter-group">
        <button class="perf-filter-btn" onclick="loadPartnerPerf('today')" id="pfToday">Hôm nay</button>
        <button class="perf-filter-btn" onclick="loadPartnerPerf('week')" id="pfWeek">Tuần</button>
        <button class="perf-filter-btn active" onclick="loadPartnerPerf('month')" id="pfMonth">Tháng</button>
      </div>
    </div>
    <div class="table-container"><table><thead><tr><th>Đối tác</th><th>Loại</th><th>Tổng đơn</th><th>Doanh thu</th><th>Hoa hồng</th></tr></thead>
    <tbody id="perfTbody"><tr><td colspan="5" class="table-empty">Đang tải...</td></tr></tbody></table></div>
    <div class="mobile-card-list" id="perfCards"></div></div>
    <div class="dashboard-grid">
      <div class="card"><div class="section-title">💰 Khách nợ</div>
        ${debts.customer_debts.length ? debts.customer_debts.slice(0, 10).map(d => `<div class="debt-row">
          <div class="debt-info"><span class="debt-id">#${d.id}</span> ${d.customer_name} <span class="debt-product">• ${d.product_name}</span></div><div class="debt-amount" style="color:var(--orange)">${money(d.actual_sell_price)}</div></div>`).join('') : '<div class="table-empty">Không có</div>'}
      </div>
      <div class="card"><div class="section-title">🏭 Chưa trả NCC</div>
        ${debts.supplier_debts.length ? debts.supplier_debts.slice(0, 10).map(d => `<div class="debt-row">
          <div class="debt-info"><span class="debt-id">#${d.id}</span> ${d.ncc_name || 'N/A'} <span class="debt-product">• ${d.product_name}</span></div><div class="debt-amount" style="color:var(--red)">${money(d.ncc_cost)}</div></div>`).join('') : '<div class="table-empty">Không có</div>'}
      </div>
    </div>
    <div class="dashboard-grid" id="dashboardExtraCharts">
      <div class="card"><div class="section-title">📦 Lợi nhuận theo sản phẩm (Tháng)</div>
        <div id="profitByProductChart"><div class="table-empty">Đang tải...</div></div>
      </div>
      <div class="card"><div class="section-title">📈 Xu hướng doanh thu (6 tháng)</div>
        <div id="revenueTrendChart"><div class="table-empty">Đang tải...</div></div>
      </div>
    </div>`;
  // Auto-load partner performance + extra charts
  loadPartnerPerf('month');
  loadDashboardExtras();
}

window.loadPartnerPerf = async (period) => {
  document.querySelectorAll('.perf-filter-btn').forEach(b => b.classList.remove('active'));
  const btnId = period === 'today' ? 'pfToday' : period === 'week' ? 'pfWeek' : 'pfMonth';
  document.getElementById(btnId)?.classList.add('active');
  try {
    const data = await api(`/dashboard/partner-performance?period=${period}`);
    const tbody = document.getElementById('perfTbody');
    const perfCards = document.getElementById('perfCards');
    if (!data.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="table-empty">Chưa có dữ liệu đối tác</td></tr>';
      if (perfCards) perfCards.innerHTML = '<div class="table-empty" style="padding:20px;text-align:center">Chưa có dữ liệu đối tác</div>';
      return;
    }
    tbody.innerHTML = data.map(p => {
      const typeTag = p.type === 'CTV' ? '<span class="partner-tag ctv">CTV</span>' : '<span class="partner-tag self">Bản thân</span>';
      return `<tr><td><strong>${p.name}</strong></td><td>${typeTag}</td><td>${p.total_orders}</td><td style="color:var(--green)">${money(p.total_revenue)}</td><td style="color:var(--orange)">${money(p.total_commission)}</td></tr>`;
    }).join('');
    // FIX: populate mobile cards for partner performance
    if (perfCards) perfCards.innerHTML = data.map(p => {
      const typeColor = p.type === 'CTV' ? 'var(--accent)' : 'var(--green)';
      return `<div class="m-card"><div class="m-card-header"><div class="m-card-title">${p.name}</div><span class="tag" style="background:${typeColor}22;color:${typeColor}">${p.type === 'CTV' ? 'CTV' : 'Bản thân'}</span></div><div class="m-card-body"><div class="m-card-grid"><div class="m-card-field"><label>Tổng đơn</label><p>${p.total_orders}</p></div><div class="m-card-field"><label>Doanh thu</label><p style="color:var(--green)">${money(p.total_revenue)}</p></div><div class="m-card-field"><label>Hoa hồng</label><p style="color:var(--orange)">${money(p.total_commission)}</p></div></div></div></div>`;
    }).join('');
  } catch (e) {
    document.getElementById('perfTbody').innerHTML = '<tr><td colspan="5" class="table-empty">Lỗi tải dữ liệu</td></tr>';
  }
};

async function loadDashboardExtras() {
  // Destroy previous chart instances
  window._chartInstances = window._chartInstances || [];
  window._chartInstances.forEach(c => c.destroy());
  window._chartInstances = [];

  if (typeof Chart === 'undefined') return;

  try {
    const [profitByProduct, trendData] = await Promise.all([
      api('/dashboard/profit-by-product'),
      api('/dashboard/revenue-trend')
    ]);
    // Profit by product — Chart.js Doughnut
    const pbpEl = document.getElementById('profitByProductChart');
    if (pbpEl) {
      if (!profitByProduct.length) {
        pbpEl.innerHTML = '<div class="table-empty">Chưa có dữ liệu tháng này</div>';
      } else {
        pbpEl.innerHTML = '<div style="height:250px"><canvas id="profitByProductCanvas"></canvas></div>';
        const canvas = document.getElementById('profitByProductCanvas');
        const chart1 = new Chart(canvas, {
          type: 'doughnut',
          data: {
            labels: profitByProduct.map(p => p.product_name || 'N/A'),
            datasets: [{
              data: profitByProduct.map(p => Math.abs(p.profit)),
              backgroundColor: ['#6366f1','#8b5cf6','#22c55e','#f59e0b','#06b6d4','#f43f5e','#ec4899','#14b8a6','#f97316','#84cc16'],
              borderWidth: 0
            }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { position: 'bottom', labels: { color: '#94a3b8', font: { size: 11 }, padding: 12, usePointStyle: true } },
              tooltip: { callbacks: { label: (ctx) => `${ctx.label}: ${ctx.raw.toLocaleString('vi-VN')}đ` } }
            }
          }
        });
        window._chartInstances.push(chart1);
      }
    }
    // Revenue trend — Chart.js Line
    const tcEl = document.getElementById('revenueTrendChart');
    if (tcEl) {
      if (!trendData.length) {
        tcEl.innerHTML = '<div class="table-empty">Chưa có dữ liệu</div>';
      } else {
        tcEl.innerHTML = '<div style="height:250px"><canvas id="revenueTrendCanvas"></canvas></div>';
        const canvas = document.getElementById('revenueTrendCanvas');
        const chart2 = new Chart(canvas, {
          type: 'line',
          data: {
            labels: trendData.map(d => d.month),
            datasets: [
              { label: 'Doanh thu', data: trendData.map(d => d.revenue), borderColor: '#22c55e', backgroundColor: 'rgba(34,197,94,0.1)', fill: true, tension: 0.4 },
              { label: 'Lợi nhuận', data: trendData.map(d => d.profit), borderColor: '#6366f1', backgroundColor: 'rgba(99,102,241,0.1)', fill: true, tension: 0.4 }
            ]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
              x: { ticks: { color: '#64748b' }, grid: { color: 'rgba(148,163,184,0.1)' } },
              y: { ticks: { color: '#64748b', callback: v => (v/1000000).toFixed(1) + 'M' }, grid: { color: 'rgba(148,163,184,0.1)' } }
            },
            plugins: {
              legend: { labels: { color: '#94a3b8', usePointStyle: true } },
              tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${ctx.raw.toLocaleString('vi-VN')}đ` } }
            }
          }
        });
        window._chartInstances.push(chart2);
      }
    }
  } catch (e) {
    const pbpEl = document.getElementById('profitByProductChart');
    if (pbpEl) pbpEl.innerHTML = '<div class="table-empty" style="color:var(--red)">Lỗi tải dữ liệu</div>';
  }
}

// ==================== PRODUCTS ====================
async function renderProducts(main) {
  const products = await api('/products');
  const tagOpts = tagsCache.map(t => `<option value="${t.id}">${t.name}</option>`).join('');
  main.innerHTML = `
    <div class="page-header"><div><div class="page-title">Sản phẩm</div><div class="page-subtitle">${products.length} sản phẩm</div></div>
      <div class="page-actions"><button class="btn btn-primary" onclick="openProductModal()">+ Thêm Sản phẩm</button></div></div>
    <div class="filter-bar">
      <input class="form-control search-input" placeholder="🔍 Tìm sản phẩm..." id="productSearch">
      <select class="form-control" style="width:160px" id="productTagFilter"><option value="">Tất cả Tags</option>${tagOpts}</select>
    </div>
    <div class="table-container"><table><thead><tr><th>ID</th><th>Tên sản phẩm</th><th>Tags</th><th>Thời hạn</th><th>Giá vốn</th><th>Giá bán</th><th>Kho</th><th></th></tr></thead>
    <tbody id="productTableBody">${renderProductRows(products)}</tbody></table></div>
    <div class="mobile-card-list">${products.length ? products.map(p => {
    const stockCount = (p.tags || []).reduce((s, t) => s + (tagsCache.find(x => x.id === t.id)?.available_stock || 0), 0);
    return `<div class="m-card"><div class="m-card-header"><div class="m-card-title">${p.name}</div><span class="m-card-id">#${p.id}</span></div>
      <div class="m-card-tags">${tagHTML(p.tags)}</div>
      <div class="m-card-body"><div class="m-card-grid">
        <div class="m-card-field"><label>Giá vốn</label><p>${money(p.default_cost_price)}</p></div>
        <div class="m-card-field"><label>Giá bán</label><p style="color:var(--green)">${money(p.default_sell_price)}</p></div>
        <div class="m-card-field"><label>Thời hạn</label><p>${p.default_duration_days} ngày</p></div>
        <div class="m-card-field"><label>Kho</label><p><span class="stock-badge ${stockCount > 0 ? 'in-stock' : 'out-of-stock'}">${stockCount} sẵn</span></p></div>
      </div></div>
      <div class="m-card-actions"><button onclick="openProductModal(${p.id})">✏️ Sửa</button><button class="danger" onclick="deleteProduct(${p.id})">🗑️ Xóa</button></div></div>`;
  }).join('') : '<div class="table-empty" style="padding:40px;text-align:center">Chưa có sản phẩm</div>'}</div>`;
  // Debounced product search
  const productSearch = document.getElementById('productSearch');
  if (productSearch) {
    const debouncedProductFilter = debounce(() => window.filterProducts(productSearch.value), 300);
    addPageListener(productSearch, 'input', debouncedProductFilter);
  }
  const productTagFilter = document.getElementById('productTagFilter');
  if (productTagFilter) addPageListener(productTagFilter, 'change', () => window.filterProductsByTag(productTagFilter.value));
}
function renderProductRows(products) {
  if (!products.length) return '<tr><td colspan="8" class="table-empty">Chưa có sản phẩm</td></tr>';
  return products.map(p => {
    const tagIds = (p.tags || []).map(t => t.id);
    const stockCount = tagIds.reduce((sum, tid) => sum + (tagsCache.find(t => t.id === tid)?.available_stock || 0), 0);
    return `<tr><td>#${p.id}</td><td><strong>${p.name}</strong></td><td>${tagHTML(p.tags)}</td>
    <td>${p.default_duration_days} ngày</td><td>${money(p.default_cost_price)}</td><td>${money(p.default_sell_price)}</td>
    <td><span class="stock-badge ${stockCount > 0 ? 'in-stock' : 'out-of-stock'}">${stockCount} có sẵn</span></td>
    <td><button class="btn-ghost" onclick="openProductModal(${p.id})">✏️</button><button class="btn-ghost" onclick="deleteProduct(${p.id})">🗑️</button></td></tr>`;
  }).join('');
}

function renderProductCards(products, emptyText) {
  if (!products.length) return `<div class="table-empty" style="padding:40px;text-align:center">${emptyText}</div>`;
  return products.map(prod => {
    const stockCount = (prod.tags || []).reduce((sum, t) => sum + (tagsCache.find(x => x.id === t.id)?.available_stock || 0), 0);
    return `<div class="m-card"><div class="m-card-header"><div class="m-card-title">${prod.name}</div><span class="m-card-id">#${prod.id}</span></div><div class="m-card-tags">${tagHTML(prod.tags)}</div><div class="m-card-body"><div class="m-card-grid"><div class="m-card-field"><label>Giá vốn</label><p>${money(prod.default_cost_price)}</p></div><div class="m-card-field"><label>Giá bán</label><p style="color:var(--green)">${money(prod.default_sell_price)}</p></div><div class="m-card-field"><label>Thời hạn</label><p>${prod.default_duration_days} ngày</p></div><div class="m-card-field"><label>Kho</label><p><span class="stock-badge ${stockCount > 0 ? 'in-stock' : 'out-of-stock'}">${stockCount} sẵn</span></p></div></div></div><div class="m-card-actions"><button onclick="openProductModal(${prod.id})">✏️ Sửa</button><button class="danger" onclick="deleteProduct(${prod.id})">🗑️ Xóa</button></div></div>`;
  }).join('');
}

window.filterProducts = async (s) => {
  const p = await api(`/products?search=${encodeURIComponent(s)}`);
  document.getElementById('productTableBody').innerHTML = renderProductRows(p);
  const mList = document.querySelector('#mainContent .mobile-card-list');
  if (mList) mList.innerHTML = renderProductCards(p, 'Không có kết quả');
};
window.filterProductsByTag = async (tid) => {
  const p = await api(`/products${tid ? '?tag_id=' + tid : ''}`);
  document.getElementById('productTableBody').innerHTML = renderProductRows(p);
  const mList = document.querySelector('#mainContent .mobile-card-list');
  if (mList) mList.innerHTML = renderProductCards(p, 'Không có kết quả');
};
window.openProductModal = async (id) => {
  const p = id ? (await api('/products')).find(x => x.id === id) : null;
  const selectedTagIds = (p?.tags || []).map(t => t.id);
  openModal(p ? 'Sửa sản phẩm' : 'Thêm sản phẩm', `
    <div class="form-group"><label class="form-label">Tên sản phẩm</label><input class="form-control" id="fName" value="${p?.name || ''}"></div>
    <div class="form-group"><label class="form-label">Tags</label>
      ${renderTagManagement(selectedTagIds)}
    </div>
    <div class="form-row-3">
      <div class="form-group"><label class="form-label">Thời hạn (ngày)</label><input type="number" class="form-control" id="fDur" value="${p?.default_duration_days || 30}"></div>
      <div class="form-group"><label class="form-label">Giá vốn</label><input type="number" class="form-control" id="fCost" value="${p?.default_cost_price || 0}"></div>
      <div class="form-group"><label class="form-label">Giá bán</label><input type="number" class="form-control" id="fSell" value="${p?.default_sell_price || 0}"></div>
    </div>`,
    `<button class="btn btn-primary" onclick="saveProduct(${id || 0})">${p ? 'Cập nhật' : 'Tạo mới'}</button>`);
};
window.addNewTag = async () => {
  const name = document.getElementById('newTagName').value.trim();
  if (!name) return;
  const r = await api('/tags', { method: 'POST', body: { name } });
  await loadTags();
  toast(`Tag "${name}" đã tạo`);
  document.getElementById('newTagName').value = '';
  // Re-render tag checkboxes
  openProductModal(null);
};
window.deleteTag = async (id, name) => {
  if (!await confirmModal(`Xóa tag "${name}"?
Tag sẽ bị gỡ khỏi tất cả sản phẩm.`, { title: 'Xác nhận xóa tag', confirmText: 'Xóa', danger: true })) return;
  try {
    await api(`/tags/${id}`, { method: 'DELETE' });
    await loadTags();
    toast(`Đã xóa tag "${name}"`);
    renderPage();
  } catch (e) { toast(e.message, 'error'); }
};
// ==================== CUSTOMER AUTOCOMPLETE ====================
// All customers loaded once for fast local fuzzy search
let _customerAutocompleteList = [];
let _customerAutocompleteActive = false;

window.initCustomerAutocomplete = (customers, selectedId) => {
  _customerAutocompleteList = customers;
  const input = document.getElementById('oCustomerSearch');
  const dropdown = document.getElementById('custDropdown');
  const hiddenSel = document.getElementById('oCustomer');
  if (!input || !dropdown) return;

  // Set initial display value
  if (selectedId) {
    const c = customers.find(x => x.id === selectedId);
    if (c) { input.value = c.name; hiddenSel.value = selectedId; }
  }

  const renderDropdown = (list) => {
    if (!list.length) {
      dropdown.innerHTML = '<div class="ac-item ac-empty">Không tìm thấy khách hàng</div>';
    } else {
      dropdown.innerHTML = list.slice(0, 20).map(c => {
        const highlight = (str, q) => {
          if (!q) return escapeHtml(str || '');
          const idx = (str || '').toLowerCase().indexOf(q.toLowerCase());
          if (idx < 0) return escapeHtml(str || '');
          return escapeHtml(str.slice(0, idx)) + `<mark>${escapeHtml(str.slice(idx, idx + q.length))}</mark>` + escapeHtml(str.slice(idx + q.length));
        };
        const q = input.value.trim();
        return `<div class="ac-item" data-id="${c.id}" data-name="${escapeHtml(c.name)}">
          <div class="ac-name">${highlight(c.name, q)}</div>
          ${c.phone_email ? `<div class="ac-sub">${highlight(c.phone_email, q)}</div>` : ''}
        </div>`;
      }).join('');
    }
    dropdown.classList.add('open');
  };

  const search = (q) => {
    if (!q) { renderDropdown(customers); return; }
    const ql = normalizeVN(q);
    const results = customers
      .map(c => {
        const nameLow = normalizeVN(c.name);
        const phoneLow = normalizeVN(c.phone_email);
        const nameIdx = nameLow.indexOf(ql);
        const phoneIdx = phoneLow.indexOf(ql);
        const score = nameIdx >= 0 ? (nameIdx === 0 ? 0 : 1) : (phoneIdx >= 0 ? 2 : 99);
        return { ...c, score };
      })
      .filter(c => c.score < 99)
      .sort((a, b) => a.score - b.score);
    renderDropdown(results);
  };

  const debouncedSearch = debounce(() => search(input.value.trim()), 150);

  input.addEventListener('focus', () => {
    search(input.value.trim());
  });

  input.addEventListener('input', () => {
    hiddenSel.value = ''; // clear selection when typing
    debouncedSearch();
  });

  // Delegate click on dropdown items
  dropdown.addEventListener('mousedown', (e) => {
    const item = e.target.closest('.ac-item[data-id]');
    if (!item) return;
    e.preventDefault();
    const id = item.dataset.id;
    const name = item.dataset.name;
    input.value = name;
    hiddenSel.value = id;
    dropdown.classList.remove('open');
  });

  // Close on blur
  input.addEventListener('blur', () => {
    setTimeout(() => dropdown.classList.remove('open'), 200);
    // If typed name matches exactly, keep it; otherwise clear selection
    const match = customers.find(c => c.name.toLowerCase() === input.value.trim().toLowerCase());
    if (match) hiddenSel.value = match.id;
  });
};

// ==================== TAG MANAGEMENT ====================
window.renderTagManagement = (selectedTagIds) => {
  const all = tagsCache;
  const selected = all.filter(t => selectedTagIds.includes(t.id));
  const unselected = all.filter(t => !selectedTagIds.includes(t.id));

  return `
    <div class="tag-manager">
      <div class="tag-assigned" id="tagAssigned">
        ${selected.length ? selected.map(t => `
          <span class="tag-chip" style="background:${t.color}22;color:${t.color};border:1px solid ${t.color}44">
            ${escapeHtml(t.name)}
            <button class="tag-chip-remove" onclick="toggleTagSelection(${t.id})" title="Gỡ tag">×</button>
          </span>`).join('') : '<span style="color:var(--text-muted);font-size:13px">Chưa chọn tag nào</span>'}
      </div>
      <details class="tag-picker" ${selected.length ? '' : 'open'}>
        <summary>+ Thêm / quản lý Tags</summary>
        <div class="tag-picker-list">
          ${all.map(t => `
            <label class="tag-pick-row">
              <input type="checkbox" name="ptag" value="${t.id}" ${selectedTagIds.includes(t.id) ? 'checked' : ''} onchange="toggleTagSelection(${t.id})">
              <span class="tag" style="background:${t.color}22;color:${t.color};border:1px solid ${t.color}44">${escapeHtml(t.name)}</span>
              <button class="btn-delete-tag" onclick="deleteTag(${t.id},'${escapeHtml(t.name).replace(/'/g, "\\'")}')"
                title="Xóa tag này">🗑️</button>
            </label>`).join('')}
          <div style="margin-top:10px;display:flex;gap:6px">
            <input class="form-control" id="newTagName" placeholder="Tên tag mới..." style="flex:1">
            <button class="btn btn-sm btn-secondary" onclick="addNewTag()">+ Tạo Tag</button>
          </div>
        </div>
      </details>
    </div>`;
};

window.toggleTagSelection = (tagId) => {
  const cb = document.querySelector(`input[name="ptag"][value="${tagId}"]`);
  if (!cb) return;
  // Sync the checkbox state
  const checked = cb.checked;
  // Re-read all checked
  const selectedIds = [...document.querySelectorAll('input[name="ptag"]:checked')].map(c => parseInt(c.value));
  // Re-render the assigned chips
  const assigned = document.getElementById('tagAssigned');
  if (assigned) {
    const selected = tagsCache.filter(t => selectedIds.includes(t.id));
    assigned.innerHTML = selected.length ? selected.map(t =>
      `<span class="tag-chip" style="background:${t.color}22;color:${t.color};border:1px solid ${t.color}44">
        ${escapeHtml(t.name)}
        <button class="tag-chip-remove" onclick="toggleTagSelection(${t.id})" title="Gỡ tag">×</button>
      </span>`).join('') : '<span style="color:var(--text-muted);font-size:13px">Chưa chọn tag nào</span>';
  }
};

window.saveProduct = async (id) => {
  const tag_ids = [...document.querySelectorAll('input[name="ptag"]:checked')].map(c => parseInt(c.value));
  const body = {
    name: document.getElementById('fName').value, tag_ids,
    default_duration_days: parseInt(document.getElementById('fDur').value) || 30,
    default_cost_price: parseFloat(document.getElementById('fCost').value) || 0,
    default_sell_price: parseFloat(document.getElementById('fSell').value) || 0
  };
  await api(`/products${id ? '/' + id : ''}`, { method: id ? 'PUT' : 'POST', body });
  closeModal(); toast(id ? 'Đã cập nhật' : 'Đã tạo sản phẩm'); renderPage();
};
window.deleteProduct = async (id) => {
  if (!await confirmModal('Xóa sản phẩm này?', { title: 'Xác nhận xóa', confirmText: 'Xóa', danger: true })) return;
  const p = (await api('/products')).find(x => x.id === id);
  await api(`/products/${id}`, { method: 'DELETE' });
  renderPage();
  undoToast('Đã xóa sản phẩm', async () => {
    await api('/products', {
      method: 'POST',
      body: {
        name: decodeHtml(p.name),
        tag_ids: p.tags?.map(t => t.id) || [],
        default_duration_days: p.default_duration_days,
        default_cost_price: p.default_cost_price,
        default_sell_price: p.default_sell_price
      }
    });
  });
};

// ==================== CUSTOMERS ====================
async function renderCustomers(main) {
  const customers = await api('/customers');
  main.innerHTML = `
    <div class="page-header"><div><div class="page-title">Khách hàng</div><div class="page-subtitle">${customers.length} khách hàng</div></div>
      <div class="page-actions"><a href="/api/export/customers.csv" class="btn btn-secondary">📋 Export CSV</a><button class="btn btn-primary" onclick="openCustomerModal()">+ Thêm Khách hàng</button></div></div>
    <div class="filter-bar"><input class="form-control search-input" placeholder="🔍 Tìm khách hàng..." id="custSearch"></div>
    <div class="table-container"><table><thead><tr><th>ID</th><th>Tên khách</th><th>SĐT/Email</th><th>Liên hệ</th><th>Ghi chú</th><th></th></tr></thead>
    <tbody id="custTbody">${renderCustRows(customers)}</tbody></table></div>
    <div class="mobile-card-list">${customers.length ? customers.map(c => `<div class="m-card">
      <div class="m-card-header"><div class="m-card-title">${c.name}</div><span class="m-card-id">#${c.id}</span></div>
      <div class="m-card-body"><div class="m-card-grid">
        <div class="m-card-field"><label>SĐT/Email</label><p>${c.phone_email || '-'}</p></div>
        <div class="m-card-field"><label>Liên hệ</label><p>${contactLinkHTML(c.contact_link, 'Mở ↗')}</p></div>
      </div></div>
      ${c.notes ? `<div style="padding:0 14px 10px;font-size:12px;color:var(--text-muted)">${c.notes}</div>` : ''}
      <div class="m-card-actions"><button onclick="openCustomerModal(${c.id})">✏️ Sửa</button><button class="danger" onclick="deleteCust(${c.id})">🗑️ Xóa</button></div>
    </div>`).join('') : '<div class="table-empty" style="padding:40px;text-align:center">Chưa có khách hàng</div>'}</div>`;
  // Debounced customer search
  const custSearch = document.getElementById('custSearch');
  if (custSearch) {
    const debouncedCustFilter = debounce(() => window.filterCustomers(custSearch.value), 300);
    addPageListener(custSearch, 'input', debouncedCustFilter);
  }
}
function renderCustRows(rows) {
  if (!rows.length) return '<tr><td colspan="6" class="table-empty">Chưa có khách hàng</td></tr>';
  return rows.map(c => `<tr><td>#${c.id}</td><td><strong>${c.name}</strong></td><td>${c.phone_email || '-'}</td>
    <td>${contactLinkHTML(c.contact_link, 'Liên hệ ↗')}</td>
    <td style="color:var(--text-secondary);max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${c.notes || '-'}</td>
    <td><button class="btn-ghost" onclick="openCustomerModal(${c.id})">✏️</button><button class="btn-ghost" onclick="deleteCust(${c.id})">🗑️</button></td></tr>`).join('');
}
window.filterCustomers = async (s) => {
  const c = await api(`/customers?search=${encodeURIComponent(s)}`);
  document.getElementById('custTbody').innerHTML = renderCustRows(c);
  // FIX: sync mobile cards
  const mList = document.querySelector('#mainContent .mobile-card-list');
  if (mList) mList.innerHTML = c.length ? c.map(cust => `<div class="m-card"><div class="m-card-header"><div class="m-card-title">${cust.name}</div><span class="m-card-id">#${cust.id}</span></div><div class="m-card-body"><div class="m-card-grid"><div class="m-card-field"><label>SĐT/Email</label><p>${cust.phone_email || '-'}</p></div><div class="m-card-field"><label>Liên hệ</label><p>${contactLinkHTML(cust.contact_link, 'Mở ↗')}</p></div></div></div>${cust.notes ? `<div style="padding:0 14px 10px;font-size:12px;color:var(--text-muted)">${cust.notes}</div>` : ''}<div class="m-card-actions"><button onclick="openCustomerModal(${cust.id})">✏️ Sửa</button><button class="danger" onclick="deleteCust(${cust.id})">🗑️ Xóa</button></div></div>`).join('') : '<div class="table-empty" style="padding:40px;text-align:center">Không có kết quả</div>';
};
window.openCustomerModal = async (id) => {
  const c = id ? (await api('/customers')).find(x => x.id === id) : null;
  openModal(c ? 'Sửa khách hàng' : 'Thêm khách hàng', `
    <div class="form-group"><label class="form-label">Tên khách hàng</label><input class="form-control" id="cName" value="${c?.name || ''}"></div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">SĐT / Email</label><input class="form-control" id="cPhone" value="${c?.phone_email || ''}"></div>
      <div class="form-group"><label class="form-label">Link liên hệ</label><input class="form-control" id="cLink" value="${c?.contact_link || ''}" placeholder="https://zalo.me/..."></div>
    </div>
    <div class="form-group"><label class="form-label">Ghi chú</label><textarea class="form-control" id="cNotes">${c?.notes || ''}</textarea></div>`,
    `<button class="btn btn-primary" onclick="saveCust(${id || 0})">${c ? 'Cập nhật' : 'Tạo mới'}</button>`);
};
window.saveCust = async (id) => {
  const body = {
    name: document.getElementById('cName').value, phone_email: document.getElementById('cPhone').value,
    contact_link: document.getElementById('cLink').value, notes: document.getElementById('cNotes').value
  };
  await api(`/customers${id ? '/' + id : ''}`, { method: id ? 'PUT' : 'POST', body }); closeModal(); toast(id ? 'Đã cập nhật' : 'Đã tạo'); renderPage();
};
window.deleteCust = async (id) => {
  if (!await confirmModal('Xóa khách hàng này?', { title: 'Xác nhận xóa', confirmText: 'Xóa', danger: true })) return;
  const c = (await api('/customers')).find(x => x.id === id);
  await api(`/customers/${id}`, { method: 'DELETE' });
  renderPage();
  undoToast('Đã xóa khách hàng', async () => {
    await api('/customers', {
      method: 'POST',
      body: {
        name: decodeHtml(c.name),
        phone_email: decodeHtml(c.phone_email),
        contact_link: decodeHtml(c.contact_link),
        notes: decodeHtml(c.notes)
      }
    });
  });
};

// ==================== PARTNERS ====================
async function renderPartners(main) {
  const partners = await api('/partners');
  main.innerHTML = `
    <div class="page-header"><div><div class="page-title">Đối tác</div><div class="page-subtitle">${partners.length} đối tác</div></div>
      <div class="page-actions"><button class="btn btn-primary" onclick="openPartnerModal()">+ Thêm Đối tác</button></div></div>
    <div class="filter-bar"><input class="form-control search-input" placeholder="🔍 Tìm đối tác..." id="partnerSearch">
      <select class="form-control" style="width:150px" id="partnerTypeFilter"><option value="">Tất cả</option><option value="CTV">CTV</option><option value="NCC">NCC</option><option value="Ban_than">Bản thân</option></select></div>
    <div class="table-container"><table><thead><tr><th>ID</th><th>Tên</th><th>Loại</th><th>Ghi chú</th><th></th></tr></thead>
    <tbody id="partTbody">${renderPartRows(partners)}</tbody></table></div>
    <div class="mobile-card-list">${partners.length ? partners.map(p => {
    const typeColor = p.type === 'CTV' ? 'var(--accent)' : p.type === 'NCC' ? 'var(--orange)' : 'var(--green)';
    return `<div class="m-card"><div class="m-card-header"><div class="m-card-title">${p.name}</div><span class="m-card-id">#${p.id}</span></div>
      <div class="m-card-tags"><span class="tag" style="background:${typeColor}22;color:${typeColor}">${partnerTypeLabel(p.type)}</span></div>
      ${p.notes ? `<div style="padding:0 14px 10px;font-size:12px;color:var(--text-muted)">${p.notes}</div>` : ''}
      <div class="m-card-actions"><button onclick="openPartnerModal(${p.id})">✏️ Sửa</button><button class="danger" onclick="deletePart(${p.id})">🗑️ Xóa</button></div></div>`;
  }).join('') : '<div class="table-empty" style="padding:40px;text-align:center">Chưa có đối tác</div>'}</div>`;
  // Debounced partner search
  const partnerSearch = document.getElementById('partnerSearch');
  if (partnerSearch) {
    const debouncedPartnerFilter = debounce(() => window.filterPartners(partnerSearch.value), 300);
    addPageListener(partnerSearch, 'input', debouncedPartnerFilter);
  }
  const partnerTypeFilter = document.getElementById('partnerTypeFilter');
  if (partnerTypeFilter) addPageListener(partnerTypeFilter, 'change', () => window.filterPartnersByType(partnerTypeFilter.value));
}
const partnerTypeLabel = t => ({ CTV: 'CTV', NCC: 'NCC', Ban_than: 'Bản thân' }[t] || t);
function renderPartRows(rows) {
  if (!rows.length) return '<tr><td colspan="5" class="table-empty">Chưa có đối tác</td></tr>';
  return rows.map(p => `<tr><td>#${p.id}</td><td><strong>${p.name}</strong></td><td><span class="tag" style="background:${p.type === 'CTV' ? 'var(--accent)' : p.type === 'NCC' ? 'var(--orange)' : 'var(--green)'}22;color:${p.type === 'CTV' ? 'var(--accent)' : p.type === 'NCC' ? 'var(--orange)' : 'var(--green)'}">${partnerTypeLabel(p.type)}</span></td>
    <td style="color:var(--text-secondary)">${p.notes || '-'}</td>
    <td><button class="btn-ghost" onclick="openPartnerModal(${p.id})">✏️</button><button class="btn-ghost" onclick="deletePart(${p.id})">🗑️</button></td></tr>`).join('');
}

function renderPartnerCards(rows, emptyText) {
  if (!rows.length) return `<div class="table-empty" style="padding:40px;text-align:center">${emptyText}</div>`;
  return rows.map(part => {
    const typeColor = part.type === 'CTV' ? 'var(--accent)' : part.type === 'NCC' ? 'var(--orange)' : 'var(--green)';
    return `<div class="m-card"><div class="m-card-header"><div class="m-card-title">${part.name}</div><span class="m-card-id">#${part.id}</span></div><div class="m-card-tags"><span class="tag" style="background:${typeColor}22;color:${typeColor}">${partnerTypeLabel(part.type)}</span></div>${part.notes ? `<div style="padding:0 14px 10px;font-size:12px;color:var(--text-muted)">${part.notes}</div>` : ''}<div class="m-card-actions"><button onclick="openPartnerModal(${part.id})">✏️ Sửa</button><button class="danger" onclick="deletePart(${part.id})">🗑️ Xóa</button></div></div>`;
  }).join('');
}

window.filterPartners = async (s) => {
  const p = await api(`/partners?search=${encodeURIComponent(s)}`);
  document.getElementById('partTbody').innerHTML = renderPartRows(p);
  const mList = document.querySelector('#mainContent .mobile-card-list');
  if (mList) mList.innerHTML = renderPartnerCards(p, 'Không có kết quả');
};
window.filterPartnersByType = async (t) => {
  const p = await api(`/partners${t ? '?type=' + t : ''}`);
  document.getElementById('partTbody').innerHTML = renderPartRows(p);
  const mList = document.querySelector('#mainContent .mobile-card-list');
  if (mList) mList.innerHTML = renderPartnerCards(p, 'Không có kết quả');
};
window.openPartnerModal = async (id) => {
  const p = id ? (await api('/partners')).find(x => x.id === id) : null;
  openModal(p ? 'Sửa đối tác' : 'Thêm đối tác', `
    <div class="form-group"><label class="form-label">Tên đối tác</label><input class="form-control" id="pName" value="${p?.name || ''}"></div>
    <div class="form-group"><label class="form-label">Loại</label><select class="form-control" id="pType">
      <option value="CTV" ${p?.type === 'CTV' ? 'selected' : ''}>CTV</option><option value="NCC" ${p?.type === 'NCC' ? 'selected' : ''}>NCC</option>
      <option value="Ban_than" ${p?.type === 'Ban_than' ? 'selected' : ''}>Bản thân</option></select></div>
    <div class="form-group"><label class="form-label">Ghi chú</label><textarea class="form-control" id="pNotes">${p?.notes || ''}</textarea></div>`,
    `<button class="btn btn-primary" onclick="savePart(${id || 0})">${p ? 'Cập nhật' : 'Tạo mới'}</button>`);
};
window.savePart = async (id) => {
  const body = { name: document.getElementById('pName').value, type: document.getElementById('pType').value, notes: document.getElementById('pNotes').value };
  await api(`/partners${id ? '/' + id : ''}`, { method: id ? 'PUT' : 'POST', body }); closeModal(); toast(id ? 'Đã cập nhật' : 'Đã tạo'); renderPage();
};
window.deletePart = async (id) => {
  if (!await confirmModal('Xóa đối tác này?', { title: 'Xác nhận xóa', confirmText: 'Xóa', danger: true })) return;
  const p = (await api('/partners')).find(x => x.id === id);
  await api(`/partners/${id}`, { method: 'DELETE' });
  renderPage();
  undoToast('Đã xóa đối tác', async () => {
    await api('/partners', { method: 'POST', body: { name: decodeHtml(p.name), type: p.type, notes: decodeHtml(p.notes) } });
  });
};

// ==================== SETTINGS ====================
async function renderSettings(main) {
  const [s, templates] = await Promise.all([api('/settings'), api('/templates')]);
  const tplRows = templates.map(t => `<tr>
    <td><strong>${t.name}</strong></td>
    <td><span class="tag" style="font-size:11px">${t.category}</span></td>
    <td style="max-width:300px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:12px;color:var(--text-secondary)">${t.content.substring(0, 80)}...</td>
    <td>
      <button class="btn-ghost" onclick="editTemplate(${t.id})">✏️</button>
      <button class="btn-ghost" onclick="deleteTemplate(${t.id})">🗑️</button>
    </td>
  </tr>`).join('');
  main.innerHTML = `
    <div class="page-header"><div><div class="page-title">Cài đặt</div></div></div>
    <div class="card" style="max-width:500px">
      <div class="form-group"><label class="form-label">Cảnh báo hết hạn (ngày)</label>
        <input type="number" class="form-control" id="sExpiry" value="${s.expiry_warning_days || 7}">
        <div class="form-hint">Đơn hàng hết hạn trong X ngày sẽ hiển thị cảnh báo trên Dashboard</div></div>
      <button class="btn btn-primary" onclick="saveSettings()">💾 Lưu cài đặt</button>
    </div>
    <div style="margin-top:24px">
      <div class="page-header"><div><div class="page-title" style="font-size:18px">📝 Tin nhắn mẫu</div><div class="page-subtitle">Dùng cho gửi tin gia hạn, bảo hành, chào hàng...</div></div>
        <div class="page-actions"><button class="btn btn-primary" onclick="openTemplateModal()">+ Thêm mẫu</button></div></div>
      <div class="table-container"><table><thead><tr><th>Tên</th><th>Loại</th><th>Nội dung</th><th></th></tr></thead>
        <tbody>${tplRows || '<tr><td colspan="4" class="table-empty">Chưa có tin nhắn mẫu</td></tr>'}</tbody></table></div>
    </div>`;
}
window.saveSettings = async () => {
  await api('/settings', { method: 'PUT', body: { expiry_warning_days: document.getElementById('sExpiry').value } });
  toast('Đã lưu cài đặt');
};
window.openTemplateModal = async (id) => {
  let tpl = { name: '', content: '', category: 'general' };
  if (id) {
    const all = await api('/templates');
    tpl = all.find(t => t.id === id) || tpl;
  }
  const catOpts = ['general', 'renewal', 'warranty', 'promotion', 'confirmation', 'payment']
    .map(c => `<option value="${c}" ${c === tpl.category ? 'selected' : ''}>${c}</option>`).join('');
  openModal(id ? 'Sửa tin nhắn mẫu' : 'Thêm tin nhắn mẫu', `
    <div class="form-group"><label class="form-label">Tên mẫu</label>
      <input class="form-control" id="tplName" value="${tpl.name}"></div>
    <div class="form-group"><label class="form-label">Loại</label>
      <select class="form-control" id="tplCategory">${catOpts}</select></div>
    <div class="form-group"><label class="form-label">Nội dung</label>
      <textarea class="form-control" id="tplContent" rows="6" style="resize:vertical">${tpl.content}</textarea>
      <div class="form-hint">Biến: {customer_name}, {product_name}, {created_date}, {expiry_date}, {sell_price}, {order_id}</div></div>`,
    `<button class="btn btn-secondary" onclick="closeModal()">Hủy</button>
     <button class="btn btn-primary" onclick="saveTemplate(${id || 'null'})">💾 Lưu</button>`);
};
window.editTemplate = (id) => openTemplateModal(id);
window.saveTemplate = async (id) => {
  const name = document.getElementById('tplName').value.trim();
  const content = document.getElementById('tplContent').value;
  const category = document.getElementById('tplCategory').value;
  if (!name || !content) return toast('Vui lòng nhập tên và nội dung', 'warning');
  if (id) {
    await api(`/templates/${id}`, { method: 'PUT', body: { name, content, category } });
    toast('Đã cập nhật tin nhắn mẫu');
  } else {
    await api('/templates', { method: 'POST', body: { name, content, category } });
    toast('Đã thêm tin nhắn mẫu');
  }
  closeModal();
  renderPage();
};
window.deleteTemplate = async (id) => {
  if (!await confirmModal('Xóa tin nhắn mẫu này?', { title: 'Xác nhận xóa', confirmText: 'Xóa', danger: true })) return;
  await api(`/templates/${id}`, { method: 'DELETE' });
  toast('Đã xóa');
  renderPage();
};

document.addEventListener('DOMContentLoaded', () => navigateTo(currentPage));
// Debounced resize handler — only re-render when WIDTH changes (not height from mobile keyboard)
let _resizeDebounce;
let _lastWidth = window.innerWidth;
window.addEventListener('resize', () => {
  clearTimeout(_resizeDebounce);
  _resizeDebounce = setTimeout(() => {
    if (window.innerWidth !== _lastWidth && !_deleteGuard) {
      _lastWidth = window.innerWidth;
      renderPage();
    }
  }, 300);
});
// ==================== ORDERS ====================
async function renderOrders(main) {
  const orders = await api('/orders');
  const tagOpts = tagsCache.map(t => `<option value="${t.id}">${t.name}</option>`).join('');
  const fStatuses = ['Mới tạo', 'Đang chờ NCC', 'Đang lấy từ Kho', 'Đã giao khách', 'Lỗi/Bảo hành', 'Hoàn thành'];
  const cStatuses = ['Chưa thanh toán', 'Khách nợ một phần', 'Đã thanh toán đủ'];
  const sStatuses = ['Chưa đối soát', 'Đã trả tiền NCC', 'Kho có sẵn'];
  main.innerHTML = `
    <div class="page-header"><div><div class="page-title">Đơn hàng</div><div class="page-subtitle">${orders.length} đơn hàng</div></div>
      <div class="page-actions"><a href="/api/export/orders.csv" class="btn btn-secondary">📋 Export</a>
      <button class="btn btn-primary" onclick="openOrderModal()">+ Tạo Đơn</button></div></div>
    <div class="filter-bar">
      <input class="form-control search-input" placeholder="🔍 Tìm đơn hàng..." id="orderSearch">
      <button class="btn btn-sm btn-secondary filter-toggle-btn" id="filterToggleBtn" onclick="toggleOrderFilters()">⚙ Lọc</button>
    </div>
    <div class="filter-advanced" id="filterAdvanced">
      <select class="form-control" id="fTag"><option value="">Tất cả Tags</option>${tagOpts}</select>
      <select class="form-control" id="fFulfill"><option value="">TT Triển khai</option>${fStatuses.map(s => `<option>${s}</option>`).join('')}</select>
      <select class="form-control" id="fCustPay"><option value="">TT Thanh toán</option>${cStatuses.map(s => `<option>${s}</option>`).join('')}</select>
      <select class="form-control" id="fSuppPay"><option value="">TT NCC</option>${sStatuses.map(s => `<option>${s}</option>`).join('')}</select>
      <button class="btn btn-sm btn-secondary" onclick="clearOrderFilters()">🗑 Xóa lọc</button>
    </div>
    <div class="bulk-action-bar" id="bulkActionBar" style="display:none">
      <span id="bulkSelectedCount">0 đã chọn</span>
      <select class="form-control" id="bulkField" style="width:auto;min-width:150px">
        <option value="">-- Chọn trường --</option>
        <option value="fulfillment_status">TT Triển khai</option>
        <option value="customer_pay_status">TT Thanh toán</option>
        <option value="supplier_pay_status">TT NCC</option>
      </select>
      <select class="form-control" id="bulkValue" style="width:auto;min-width:150px"><option value="">-- Chọn giá trị --</option></select>
      <button class="btn btn-sm btn-primary" onclick="applyBulkStatus()">Áp dụng</button>
      <button class="btn btn-sm btn-ghost" onclick="clearBulkSelection()">Bỏ chọn</button>
    </div>
    <div class="table-container orders-table"><table><thead><tr><th style="width:32px"><input type="checkbox" id="selectAllOrders" onchange="toggleSelectAllOrders(this.checked)"></th><th>ID</th><th>Khách hàng</th><th>Sản phẩm</th><th>Đối tác</th><th>Ghi chú</th><th>Triển khai</th><th>TT Khách</th><th>TT NCC</th><th>Giá bán</th><th>Lợi nhuận</th><th>Ngày tạo</th><th>Cập nhật</th><th></th></tr></thead>
    <tbody id="orderTbody">${renderOrderRows(orders)}</tbody></table></div>
    <div class="mobile-card-list" id="orderCards">${renderOrderCards(orders)}</div>`;
  // Debounced order search (using addPageListener to prevent memory leaks)
  const searchInput = document.getElementById('orderSearch');
  if (searchInput) {
    const debouncedFilter = debounce(() => window.applyOrderFilters(), 400);
    addPageListener(searchInput, 'input', debouncedFilter);
    // Also auto-filter on select change
    ['fTag', 'fFulfill', 'fCustPay', 'fSuppPay'].forEach(id => {
      const el = document.getElementById(id);
      if (el) addPageListener(el, 'change', () => window.applyOrderFilters());
    });
  }
  // Bulk field change → populate value options
  const bulkFieldEl = document.getElementById('bulkField');
  if (bulkFieldEl) {
    addPageListener(bulkFieldEl, 'change', () => {
      const valEl = document.getElementById('bulkValue');
      const opts = _bulkStatusOptions[bulkFieldEl.value] || [];
      valEl.innerHTML = '<option value="">-- Chọn giá trị --</option>' + opts.map(s => `<option value="${s}">${s}</option>`).join('');
    });
  }
  if (isMobile()) {
    setTimeout(() => {
      document.querySelectorAll('#orderCards .m-card-swipe-wrapper').forEach(el => {
        enableSwipe(el, () => { });
      });
    }, 100);
  }
}
function renderOrderCards(orders) {
  if (!orders.length) return '<div class="table-empty" style="padding:40px;text-align:center">Chưa có đơn hàng</div>';
  const fStatuses = ['Mới tạo', 'Đang chờ NCC', 'Đang lấy từ Kho', 'Đã giao khách', 'Lỗi/Bảo hành', 'Hoàn thành'];
  const cStatuses = ['Chưa thanh toán', 'Khách nợ một phần', 'Đã thanh toán đủ'];
  const sStatuses = ['Chưa đối soát', 'Đã trả tiền NCC', 'Kho có sẵn'];
  return orders.map(o => {
    let partnerTags = '';
    if (o.ctv_name) partnerTags += `<span class="partner-tag ctv">${o.ctv_name}</span>`;
    if (o.ncc_name) partnerTags += `<span class="partner-tag ncc">${o.ncc_name}</span>`;
    if (!partnerTags && o.closer_name) partnerTags = `<span class="partner-tag self">${o.closer_name}</span>`;
    return `<div class="m-card-swipe-wrapper" data-order-id="${o.id}" data-credentials="${(o.credentials || '').replace(/"/g, '&quot;').replace(/'/g, '&#39;')}">
      <div class="m-card-swipe-actions" onclick="const creds=this.parentElement.dataset.credentials;navigator.clipboard.writeText(creds).then(()=>toast('Đã copy!'))">📋 Copy</div>
      <div class="m-card-swipe-content"><div class="m-card">
        <div class="m-card-header">
          <div class="m-card-title">${o.customer_name || 'N/A'}${o.short_note ? ` <span style="font-weight:400;font-size:12px;color:var(--text-muted)">• ${o.short_note}</span>` : ''}</div>
          <span class="m-card-id">#${o.id}</span>
        </div>
        <div class="m-card-tags">${o.product_name ? `<span class="tag" style="background:var(--accent-glow);color:var(--accent);border:1px solid var(--accent)">${o.product_name}</span>` : ''} ${partnerTags}</div>
        <div class="m-card-body"><div class="m-card-grid">
          <div class="m-card-field"><label>Giá bán</label><p style="color:var(--green)">${money(o.actual_sell_price)}</p></div>
          <div class="m-card-field"><label>Lợi nhuận</label><p style="color:${o.profit >= 0 ? 'var(--green)' : 'var(--red)'}">${money(o.profit)}</p></div>
          <div class="m-card-field"><label>Ngày tạo</label><p>${fmtDate(o.created_date)}</p></div>
          <div class="m-card-field"><label>Hết hạn</label><p>${fmtDate(o.expiry_date)}</p></div>
        </div></div>
        <div class="m-card-statuses">
          <span class="status-tap-badge fulfillment ${statusClass(o.fulfillment_status)}" ontouchend="openStatusSheet(${o.id},'fulfillment_status','${o.fulfillment_status}');event.preventDefault()" onclick="openStatusSheet(${o.id},'fulfillment_status','${o.fulfillment_status}')">${o.fulfillment_status}</span>
          <span class="status-tap-badge customer-pay ${statusClass(o.customer_pay_status)}" ontouchend="openStatusSheet(${o.id},'customer_pay_status','${o.customer_pay_status}');event.preventDefault()" onclick="openStatusSheet(${o.id},'customer_pay_status','${o.customer_pay_status}')">${o.customer_pay_status}</span>
        </div>
        <div class="m-card-actions">
          <button onclick="viewOrder(${o.id})">👁️ Xem</button>
          <button onclick="openOrderModal(${o.id})">✏️ Sửa</button>
          <button class="danger" onclick="deleteOrder(${o.id})">🗑️ Xóa</button>
        </div>
      </div></div>
    </div>`;
  }).join('');
}
function renderOrderRows(orders) {
  if (!orders.length) return '<tr><td colspan="15" class="table-empty">Chưa có đơn hàng</td></tr>';
  const fStatuses = ['Mới tạo', 'Đang chờ NCC', 'Đang lấy từ Kho', 'Đã giao khách', 'Lỗi/Bảo hành', 'Hoàn thành'];
  const cStatuses = ['Chưa thanh toán', 'Khách nợ một phần', 'Đã thanh toán đủ'];
  const sStatuses = ['Chưa đối soát', 'Đã trả tiền NCC', 'Kho có sẵn'];
  return orders.map(o => {
    // Partner tags
    let partnerTags = '';
    if (o.ctv_name) partnerTags += `<span class="partner-tag ctv">${o.ctv_name}</span>`;
    if (o.ncc_name) partnerTags += `<span class="partner-tag ncc">${o.ncc_name}</span>`;
    if (!partnerTags && o.closer_name) partnerTags = `<span class="partner-tag self">${o.closer_name}</span>`;
    return `<tr>
    <td><input type="checkbox" class="order-checkbox" value="${o.id}" onchange="updateBulkSelection()"></td>
    <td>#${o.id}</td><td><strong>${o.customer_name || ''}</strong></td>
    <td>${o.product_name || ''} ${tagHTML(o.product_tags)}</td>
    <td>${partnerTags || '-'}</td>
    <td><span class="short-note">${o.short_note || ''}</span></td>
    <td><select class="status-select fulfillment ${statusClass(o.fulfillment_status)}" onchange="updateStatus(${o.id},'fulfillment_status',this.value)">
      ${fStatuses.map(s => `<option ${s === o.fulfillment_status ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
    <td><select class="status-select customer-pay ${statusClass(o.customer_pay_status)}" onchange="updateStatus(${o.id},'customer_pay_status',this.value)">
      ${cStatuses.map(s => `<option ${s === o.customer_pay_status ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
    <td><select class="status-select supplier-pay ${statusClass(o.supplier_pay_status)}" onchange="updateStatus(${o.id},'supplier_pay_status',this.value)">
      ${sStatuses.map(s => `<option ${s === o.supplier_pay_status ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
    <td>${money(o.actual_sell_price)}</td>
    <td style="color:${o.profit >= 0 ? 'var(--green)' : 'var(--red)'}; font-weight:600">${money(o.profit)}</td>
    <td>${fmtDate(o.created_date)}</td>
    <td style="font-size:11px;color:var(--text-muted)">${fmtDateTime(o.updated_at)}</td>
    <td><button class="btn-ghost" onclick="viewOrder(${o.id})">👁️</button><button class="btn-ghost" onclick="openOrderModal(${o.id})">✏️</button><button class="btn-ghost" onclick="deleteOrder(${o.id})">🗑️</button></td>
  </tr>`;
  }).join('');
}
window.applyOrderFilters = async () => {
  const params = new URLSearchParams();
  const s = document.getElementById('orderSearch').value; if (s) params.set('search', s);
  const t = document.getElementById('fTag').value; if (t) params.set('tag_id', t);
  const f = document.getElementById('fFulfill').value; if (f) params.set('fulfillment_status', f);
  const c = document.getElementById('fCustPay').value; if (c) params.set('customer_pay_status', c);
  const sp = document.getElementById('fSuppPay').value; if (sp) params.set('supplier_pay_status', sp);
  const orders = await api(`/orders?${params}`);
  document.getElementById('orderTbody').innerHTML = renderOrderRows(orders);
  // FIX: also update mobile card list
  const cards = document.getElementById('orderCards');
  if (cards) cards.innerHTML = renderOrderCards(orders);
};
window.clearOrderFilters = () => {
  document.getElementById('orderSearch').value = '';
  document.getElementById('fTag').value = '';
  document.getElementById('fFulfill').value = '';
  document.getElementById('fCustPay').value = '';
  document.getElementById('fSuppPay').value = '';
  applyOrderFilters();
  toast('Đã xóa bộ lọc');
};
// ---- Bulk actions ----
const _bulkStatusOptions = {
  fulfillment_status: ['Mới tạo', 'Đang chờ NCC', 'Đang lấy từ Kho', 'Đã giao khách', 'Lỗi/Bảo hành', 'Hoàn thành'],
  customer_pay_status: ['Chưa thanh toán', 'Khách nợ một phần', 'Đã thanh toán đủ'],
  supplier_pay_status: ['Chưa đối soát', 'Đã trả tiền NCC', 'Kho có sẵn']
};
window.toggleSelectAllOrders = (checked) => {
  document.querySelectorAll('.order-checkbox').forEach(cb => { cb.checked = checked; });
  updateBulkSelection();
};
window.updateBulkSelection = () => {
  const checked = document.querySelectorAll('.order-checkbox:checked');
  const bar = document.getElementById('bulkActionBar');
  const countEl = document.getElementById('bulkSelectedCount');
  if (bar) bar.style.display = checked.length > 0 ? 'flex' : 'none';
  if (countEl) countEl.textContent = `${checked.length} đã chọn`;
};
window.applyBulkStatus = async () => {
  const field = document.getElementById('bulkField').value;
  const value = document.getElementById('bulkValue').value;
  if (!field || !value) return toast('Vui lòng chọn trường và giá trị', 'warning');
  const ids = [...document.querySelectorAll('.order-checkbox:checked')].map(cb => Number(cb.value));
  if (!ids.length) return toast('Chưa chọn đơn hàng nào', 'warning');
  if (!await confirmModal(`Cập nhật ${ids.length} đơn hàng?`, { title: 'Xác nhận thao tác hàng loạt', confirmText: 'Áp dụng' })) return;
  try {
    const res = await api('/orders/bulk-status', { method: 'POST', body: { ids, field, value } });
    toast(`Đã cập nhật ${res.updated || ids.length} đơn hàng`);
    clearBulkSelection();
    applyOrderFilters();
  } catch (e) {
    toast('Lỗi cập nhật hàng loạt: ' + e.message, 'error');
  }
};
window.clearBulkSelection = () => {
  document.querySelectorAll('.order-checkbox').forEach(cb => { cb.checked = false; });
  const selectAll = document.getElementById('selectAllOrders');
  if (selectAll) selectAll.checked = false;
  const bar = document.getElementById('bulkActionBar');
  if (bar) bar.style.display = 'none';
};
window.updateStatus = async (id, field, value) => {
  const old = await api(`/orders/${id}`);
  const oldValue = old[field];
  await api(`/orders/${id}`, { method: 'PUT', body: { [field]: value } });
  toast('Đã cập nhật trạng thái');
  undoToast(`Đổi ${field === 'fulfillment_status' ? 'TT triển khai' : field === 'customer_pay_status' ? 'TT khách' : 'TT NCC'}`, async () => {
    await api(`/orders/${id}`, { method: 'PUT', body: { [field]: oldValue } });
  });
};
window.viewOrder = async (id) => {
  const o = await api(`/orders/${id}`);
  // Template picker section
  const tplData = JSON.stringify({ customer_name: o.customer_name, product_name: o.product_name, created_date: o.created_date, expiry_date: o.expiry_date, sell_price: o.actual_sell_price, order_id: o.id }).replace(/"/g, '&quot;');
  const templateSection = `<div style="margin-top:14px"><div class="section-title">📝 Tin nhắn mẫu</div>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <select class="form-control" id="tplPicker" style="flex:1;min-width:180px" onchange="previewTemplate(this.value, '${tplData}')"><option value="">-- Chọn mẫu --</option></select>
      <button class="btn btn-sm btn-success" onclick="copyPickedTemplate()">📋 Copy</button>
    </div>
    <div id="tplPreview" style="margin-top:8px;padding:10px 12px;background:var(--bg-input);border-radius:var(--radius-sm);font-size:13px;white-space:pre-wrap;display:none"></div>
  </div>`;
  const invItems = (o.inventory_items || []).map((i, idx) => {
    const isError = i.status === 'Lỗi';
    const isComp = i.status === 'Đã đền bù';
    const isSold = i.status === 'Đã bán';
    const isActive = isSold || isComp;
    const statusLabel = isError ? '<span class="inv-status error">✗ Lỗi</span>' :
      isComp ? '<span class="inv-status warranty">Đền bù</span>' :
        `<span class="inv-status ${isSold ? 'sold' : 'available'}">${i.status}</span>`;
    return `<div class="inv-inline-row">
      <span class="inv-data${isError ? ' error' : ''}">${idx + 1}. ${i.account_data}</span>
      ${statusLabel}
      ${isActive ? `<button class="inv-inline-btn" onclick="inlineWarranty(${o.id}, ${i.id}, this)">⚠ Báo lỗi & Đền bù</button>` : ''}
    </div>`;
  }).join('');
  openModal(`Chi tiết Đơn #${o.id}`, `
    <div class="detail-grid">
      <div class="detail-item"><label>Khách hàng</label><p>${o.customer_name || '-'}</p></div>
      <div class="detail-item"><label>Sản phẩm</label><p>${o.product_name || '-'}</p></div>
      <div class="detail-item"><label>Người chốt</label><p>${o.closer_name || '-'}</p></div>
      <div class="detail-item"><label>CTV giới thiệu</label><p>${o.ctv_name ? `<span class="partner-tag ctv">${o.ctv_name}</span>` : '-'}</p></div>
      <div class="detail-item"><label>NCC cấp TK</label><p>${o.ncc_name ? `<span class="partner-tag ncc">${o.ncc_name}</span>` : '-'}</p></div>
      <div class="detail-item"><label>Ngày tạo → Hết hạn</label><p>${fmtDate(o.created_date)} → ${fmtDate(o.expiry_date)} (${o.duration_days} ngày)</p></div>
    </div>
    <div style="margin-top:6px;font-size:11px;color:var(--text-muted)">Cập nhật lần cuối: ${fmtDateTime(o.updated_at)}</div>
    ${o.short_note ? `<div style="margin-top:14px;padding:8px 12px;background:var(--bg-input);border-radius:var(--radius-sm)"><strong>📝 Ghi chú ngắn:</strong> ${o.short_note}</div>` : ''}
    <div style="margin-top:18px"><div class="section-title">💰 Tài chính</div>
      <div class="detail-grid">
        <div class="detail-item"><label>Giá bán thực tế</label><p style="color:var(--green)">${money(o.actual_sell_price)}</p></div>
        <div class="detail-item"><label>Giá trả NCC</label><p style="color:var(--orange)">${money(o.ncc_cost)}</p></div>
        <div class="detail-item"><label>Phí CTV</label><p>${money(o.ctv_fee_calculated)}</p></div>
        <div class="detail-item"><label>Lợi nhuận</label><p style="color:var(--green);font-size:18px;font-weight:700">${money(o.profit)}</p></div>
      </div></div>
    <div style="margin-top:18px"><div class="section-title">📦 Thông tin bàn giao</div>
      <div class="cred-box"><button class="btn btn-sm btn-success cred-copy" onclick="navigator.clipboard.writeText(this.parentElement.querySelector('.cred-text').textContent);toast('Đã copy!')">📋 Copy All</button>
        <span class="cred-text">${o.credentials || 'Chưa có'}</span></div></div>
    ${invItems ? `<div style="margin-top:14px"><div class="section-title">🏬 Tài khoản từ Kho <span style="font-size:11px;font-weight:400;color:var(--text-muted)">(Bấm ⚠ để đền bù)</span></div>${invItems}</div>` : ''}
    ${o.internal_notes ? `<div style="margin-top:14px"><div class="section-title">📝 Ghi chú nội bộ</div><p style="color:var(--text-secondary)">${o.internal_notes}</p></div>` : ''}
    ${templateSection}`,
    `<button class="btn btn-secondary" onclick="closeModal()">Đóng</button>`);
  // Load templates into picker
  api('/templates').then(tpls => {
    const picker = document.getElementById('tplPicker');
    if (picker && tpls.length) {
      picker.innerHTML = '<option value="">-- Chọn mẫu --</option>' +
        tpls.map(t => `<option value="${t.id}">${t.name}</option>`).join('');
    }
    window._tplCache = tpls;
  });
};
// Template preview & copy
window.previewTemplate = (tplId, dataStr) => {
  const preview = document.getElementById('tplPreview');
  if (!tplId || !preview) { if (preview) preview.style.display = 'none'; return; }
  const tpl = (window._tplCache || []).find(t => t.id === Number(tplId));
  if (!tpl) return;
  const data = typeof dataStr === 'string' ? JSON.parse(dataStr.replace(/&quot;/g, '"')) : dataStr;
  let msg = tpl.content
    .replace(/\{customer_name\}/g, decodeHtml(data.customer_name || ''))
    .replace(/\{product_name\}/g, decodeHtml(data.product_name || ''))
    .replace(/\{created_date\}/g, fmtDate(data.created_date))
    .replace(/\{expiry_date\}/g, fmtDate(data.expiry_date))
    .replace(/\{sell_price\}/g, money(data.sell_price))
    .replace(/\{order_id\}/g, data.order_id || '')
    .replace(/\\n/g, '\n');
  preview.textContent = msg;
  preview.style.display = 'block';
  window._pickedTemplateMsg = msg;
};
window.copyPickedTemplate = () => {
  if (!window._pickedTemplateMsg) return toast('Chọn một mẫu trước', 'warning');
  navigator.clipboard.writeText(window._pickedTemplateMsg).then(() => toast('📋 Đã copy tin nhắn!'));
};
// Inline warranty: click ⚠ per item, no popup
window.inlineWarranty = async (orderId, invId, btnEl) => {
  try {
    btnEl.disabled = true; btnEl.textContent = '⏳...';
    const r = await api(`/orders/${orderId}/warranty-partial`, { method: 'POST', body: { inventory_ids: [invId] } });
    if (r.failed && r.failed.length) {
      alertError('Hết hàng trong Kho', `Không còn tài khoản "Sẵn sàng" trong Kho để đền bù.\nĐã đánh dấu ${r.failed.length} TK là Lỗi nhưng chưa có TK thay thế.`);
    } else {
      toast(r.message);
    }
    viewOrder(orderId);
    undoToast('Đã báo lỗi & đền bù TK', async () => viewOrder(orderId));
  } catch (e) {
    alertError('Lỗi đền bù', e.message || 'Không thể thực hiện đền bù');
  }
};

// Copy renewal message template
window.copyRenewalMsg = (data) => {
  const d = typeof data === 'string' ? JSON.parse(data) : data;
  const customerName = decodeHtml(d.customer_name);
  const productName = decodeHtml(d.product_name);
  const msg = `Dạ em chào anh/chị ${customerName},\nTài khoản ${productName} anh/chị mua bên em ngày ${fmtDate(d.created_date)} với chi phí ${money(d.actual_sell_price)} sẽ hết hạn vào ngày ${fmtDate(d.expiry_date)}.\nKhông biết anh/chị trải nghiệm có tốt không và có muốn tiếp tục gia hạn để sử dụng không ạ? Cần hỗ trợ gì anh/chị cứ nhắn em nhé!`;
  navigator.clipboard.writeText(msg).then(() => toast('📝 Đã copy tin nhắn gia hạn!'));
};
window.warrantyPartialOrder = async (id) => {
  const checked = [...document.querySelectorAll('.warranty-checkbox:checked')].map(c => parseInt(c.value));
  if (!checked.length) return toast('Chọn ít nhất 1 TK lỗi để bảo hành', 'error');
  if (!await confirmModal(`Bảo hành ${checked.length} TK đã chọn?`, { title: 'Xác nhận bảo hành', confirmText: 'Bảo hành' })) return;
  try {
    const r = await api(`/orders/${id}/warranty-partial`, { method: 'POST', body: { inventory_ids: checked } });
    toast(r.message);
    viewOrder(id);
  } catch (e) { toast(e.message, 'error'); }
};
window.warrantyOrder = async (id) => {
  if (!await confirmModal('Lấy 1 tài khoản từ Kho để đền bù cho đơn này?', { title: 'Xác nhận bảo hành', confirmText: 'Lấy tài khoản' })) return;
  try {
    const r = await api(`/orders/${id}/warranty`, { method: 'POST' });
    toast(`Đã đền bù: ${r.picked.account_data}`);
    viewOrder(id);
  } catch (e) { toast(e.message, 'error'); }
};
window.openOrderModal = async (id) => {
  pickedInventoryIds = [];
  window._pickedTotalCost = 0; // Reset accumulated cost on modal open
  const o = id ? await api(`/orders/${id}`) : null;
  currentOrderProductId = o?.product_id ? String(o.product_id) : null;
  const customers = await api('/customers');
  const products = await api('/products');
  const partners = await api('/partners');
  const nccList = partners.filter(p => p.type === 'NCC');
  const ctvList = partners.filter(p => p.type === 'CTV');
  const closerList = partners.filter(p => p.type === 'Ban_than' || p.type === 'CTV');

  const _custList = customers; // keep ref for autocomplete
  openModal(o ? `Sửa Đơn #${o.id}` : 'Tạo Đơn hàng mới', `
    <div class="form-group"><label class="form-label">Khách hàng</label>
      <div class="customer-autocomplete-wrap">
        <input class="form-control" id="oCustomerSearch" placeholder="🔍 Gõ tên hoặc SĐT..." autocomplete="off">
        <div class="ac-dropdown" id="custDropdown"></div>
      </div>
      <select id="oCustomer" style="display:none">
        <option value="">-- Chọn --</option>${customers.map(c => `<option value="${c.id}" ${o?.customer_id === c.id ? 'selected' : ''}>${c.name}</option>`).join('')}
      </select>
      <div style="margin-top:4px;display:flex;justify-content:flex-end">
        <button class="btn btn-sm btn-ghost" onclick="toggleInlineCustomer()" style="font-size:12px">+ Tạo khách mới</button>
      </div>
      <div id="inlineCustomerForm" style="display:none" class="inline-create">
        <div class="form-row"><div class="form-group"><label class="form-label">Tên</label><input class="form-control" id="icName"></div>
          <div class="form-group"><label class="form-label">SĐT/Email</label><input class="form-control" id="icPhone"></div></div>
        <div class="form-group"><label class="form-label">Link liên hệ</label><input class="form-control" id="icLink" placeholder="https://zalo.me/..."></div>
        <button class="btn btn-sm btn-success" onclick="saveInlineCustomer()">Lưu & Chọn</button></div></div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Sản phẩm</label><select class="form-control" id="oProduct" onchange="onProductChange()">
        <option value="">-- Chọn --</option>${products.map(p => `<option value="${p.id}" data-dur="${p.default_duration_days}" data-cost="${p.default_cost_price}" data-sell="${p.default_sell_price}" ${o?.product_id === p.id ? 'selected' : ''}>${p.name}</option>`).join('')}
      </select><div id="stockInfo" style="margin-top:4px"></div></div>
      <div class="form-group"><label class="form-label">Người chốt</label><select class="form-control" id="oCloser">
        <option value="">-- Chọn --</option>${closerList.map(p => `<option value="${p.id}" ${o?.closer_id === p.id ? 'selected' : ''}>${p.name} (${partnerTypeLabel(p.type)})</option>`).join('')}</select></div>
    </div>
    <div class="form-row-3">
      <div class="form-group"><label class="form-label">NCC</label><select class="form-control" id="oNCC">
        <option value="">-- Chọn --</option>${nccList.map(p => `<option value="${p.id}" ${o?.ncc_id === p.id ? 'selected' : ''}>${p.name}</option>`).join('')}</select></div>
      <div class="form-group"><label class="form-label">CTV giới thiệu</label><select class="form-control" id="oCTV">
        <option value="">-- Chọn --</option>${ctvList.map(p => `<option value="${p.id}" ${o?.ctv_id === p.id ? 'selected' : ''}>${p.name}</option>`).join('')}</select></div>
      <div class="form-group"><label class="form-label">Thời hạn (ngày)</label><input type="number" class="form-control" id="oDur" value="${o?.duration_days || 30}"></div>
    </div>
    <div class="form-row-3">
      <div class="form-group"><label class="form-label">Giá bán thực tế</label><input type="number" class="form-control" id="oSell" value="${o?.actual_sell_price || 0}" oninput="calcProfit()"></div>
      <div class="form-group"><label class="form-label">Giá trả NCC</label><input type="number" class="form-control" id="oNccCost" value="${o?.ncc_cost || 0}" oninput="calcProfit()"></div>
      <div class="form-group"><label class="form-label">Lợi nhuận</label><input class="form-control" id="oProfit" value="${money(o?.profit || 0)}" readonly style="color:var(--green);font-weight:700"></div>
    </div>
    <div class="form-row-3">
      <div class="form-group"><label class="form-label">Loại phí CTV</label><select class="form-control" id="oFeeType" onchange="calcProfit()">
        <option value="fixed" ${o?.ctv_fee_type === 'fixed' ? 'selected' : ''}>Tiền cố định</option><option value="percent" ${o?.ctv_fee_type === 'percent' ? 'selected' : ''}>Phần trăm (%)</option></select></div>
      <div class="form-group"><label class="form-label">Giá trị phí CTV</label><input type="number" class="form-control" id="oFeeVal" value="${o?.ctv_fee_value || 0}" oninput="calcProfit()"></div>
      <div class="form-group"><label class="form-label">Ngày tạo</label><input type="date" class="form-control" id="oCDate" value="${o?.created_date || localTodayYmd()}"></div>
    </div>
    <div class="form-group"><label class="form-label">Ghi chú ngắn</label><input class="form-control" id="oShortNote" value="${o?.short_note || ''}" placeholder="VD: Nick Freepik #45"></div>
    <div class="form-group"><label class="form-label">Thông tin bàn giao</label>
      <div id="stockPickArea" style="display:none" class="stock-pick-box">
        <div class="stock-pick-header">
          <span class="stock-pick-label">🏬 Lấy từ Kho:</span>
          <div class="stock-qty-control">
            <button class="qty-btn" onclick="adjustPickQty(-1)">−</button>
            <input type="number" class="form-control qty-input" id="oPickQty" value="1" min="1">
            <button class="qty-btn" onclick="adjustPickQty(1)">+</button>
          </div>
          <button class="btn btn-sm btn-success" id="btnPickStock" onclick="pickFromStock()">Lấy hàng</button>
        </div>
        <div id="pickedItemsPreview" class="picked-preview"></div>
      </div>
      <div class="form-hint">Tài khoản chỉ được khóa kho khi bạn bấm Lưu đơn.</div>
      <textarea class="form-control" id="oCreds" rows="3">${o?.credentials || ''}</textarea></div>
    <div class="form-group"><label class="form-label">Ghi chú nội bộ</label><textarea class="form-control" id="oNotes" rows="2">${o?.internal_notes || ''}</textarea></div>`,
    `<button class="btn btn-primary" onclick="saveOrder(${id || 0})">${o ? 'Cập nhật' : 'Tạo đơn'}</button>`);
  if (!id) onProductChange();
  // Init autocomplete
  setTimeout(() => initCustomerAutocomplete(customers, o?.customer_id || null), 50);
  // Init modal selects on mobile
  if (typeof isMobile === 'function' && isMobile()) setTimeout(() => initModalSelectSheets(), 60);
};
window.toggleInlineCustomer = () => {
  const f = document.getElementById('inlineCustomerForm');
  f.style.display = f.style.display === 'none' ? 'block' : 'none';
};
window.saveInlineCustomer = async () => {
  const body = {
    name: document.getElementById('icName').value, phone_email: document.getElementById('icPhone').value,
    contact_link: document.getElementById('icLink').value
  };
  if (!body.name) return toast('Tên khách không được trống', 'error');
  const r = await api('/customers', { method: 'POST', body });
  // Add to select and select it
  const sel = document.getElementById('oCustomer');
  const opt = document.createElement('option');
  opt.value = r.id; opt.textContent = body.name; opt.selected = true;
  sel.appendChild(opt);
  document.getElementById('inlineCustomerForm').style.display = 'none';
  toast(`Đã tạo khách "${body.name}"`);
};
let pickedInventoryIds = [];
let currentOrderProductId = null;
let _productChangeController = null; // AbortController for product change requests
window.onProductChange = async () => {
  // Cancel previous product change requests to prevent race conditions
  if (_productChangeController) _productChangeController.abort();
  _productChangeController = new AbortController();
  const signal = _productChangeController.signal;

  const sel = document.getElementById('oProduct');
  const opt = sel.selectedOptions[0];
  if (!opt || !opt.value) {
    currentOrderProductId = null;
    pickedInventoryIds = [];
    document.getElementById('stockInfo').innerHTML = '';
    document.getElementById('stockPickArea').style.display = 'none';
    return;
  }
  const pid = opt.value;
  if (currentOrderProductId !== null && currentOrderProductId !== pid && pickedInventoryIds.length) {
    pickedInventoryIds = [];
    window._pickedTotalCost = 0;
    toast('Đã reset danh sách TK chọn từ Kho do đổi sản phẩm', 'info');
  }
  currentOrderProductId = pid;
  // Auto-fill prices ONLY if nothing has been picked yet
  const dur = opt.dataset.dur; const cost = opt.dataset.cost; const sell = opt.dataset.sell;
  document.getElementById('oDur').value = dur;
  if (!pickedInventoryIds.length) {
    document.getElementById('oSell').value = sell;
    document.getElementById('oNccCost').value = cost;
  }
  calcProfit();
  // Check stock — use product data from select option instead of re-fetching all products
  try {
    const products = await api('/products');
    if (signal.aborted) return; // Cancelled by newer call
    const prod = products.find(p => p.id === parseInt(pid));
    if (prod && prod.tags && prod.tags.length) {
      let totalStock = 0;
      for (const t of prod.tags) {
        const r = await api(`/inventory/available/${t.id}`);
        if (signal.aborted) return; // Cancelled by newer call
        totalStock += r.count;
      }
      document.getElementById('stockInfo').innerHTML = totalStock > 0
        ? `<span class="stock-badge in-stock">🏬 ${totalStock} có sẵn trong Kho</span>`
        : `<span class="stock-badge out-of-stock">Hết hàng trong Kho</span>`;
      const pickArea = document.getElementById('stockPickArea');
      pickArea.style.display = totalStock > 0 ? 'flex' : 'none';
      document.getElementById('btnPickStock').dataset.tags = JSON.stringify(prod.tags.map(t => t.id));
      document.getElementById('oPickQty').max = totalStock;
    } else {
      document.getElementById('stockInfo').innerHTML = '';
      document.getElementById('stockPickArea').style.display = 'none';
    }
  } catch (e) {
    if (e.name === 'AbortError' || signal.aborted) return; // Ignore aborted requests
    document.getElementById('stockInfo').innerHTML = '<span style="color:var(--red)">Lỗi kiểm tra kho</span>';
  }
};
window.adjustPickQty = (delta) => {
  const input = document.getElementById('oPickQty');
  if (!input) return;
  const max = parseInt(input.max) || 99;
  const val = Math.max(1, Math.min(max, (parseInt(input.value) || 1) + delta));
  input.value = val;
};
window.pickFromStock = async () => {
  const tagIds = JSON.parse(document.getElementById('btnPickStock').dataset.tags || '[]');
  if (!tagIds.length) return;
  const count = parseInt(document.getElementById('oPickQty').value) || 1;
  if (count < 1) return toast('Số lượng phải >= 1', 'error');
  const btn = document.getElementById('btnPickStock');
  btn.disabled = true; btn.textContent = '⏳ Đang lấy...';
  try {
    const r = await api('/inventory/pick-preview', { method: 'POST', body: { tag_ids: tagIds, exclude_ids: pickedInventoryIds, count } });
    if (!r.picked || !r.picked.length) {
      toast('Không còn tài khoản phù hợp trong Kho', 'error');
      return;
    }
    const creds = document.getElementById('oCreds');
    const existingLines = creds.value ? creds.value.split('\n').filter(l => l.trim()) : [];
    const allLines = [...existingLines.map(l => l.replace(/^\d+\.\s*/, '')), ...r.picked.map(i => i.account_data)];
    creds.value = allLines.map((line, idx) => `${idx + 1}. ${line}`).join('\n');
    pickedInventoryIds = [...new Set([...pickedInventoryIds, ...r.picked.map(i => i.id)])];
    // Track accumulated total cost from all picked items
    if (typeof window._pickedTotalCost === 'undefined') window._pickedTotalCost = 0;
    window._pickedTotalCost += r.total_cost || 0;
    // Auto-update sell price = unit price × total picked
    const prodOpt = document.getElementById('oProduct')?.selectedOptions[0];
    if (prodOpt) {
      const defaultSell = parseFloat(prodOpt.dataset.sell) || 0;
      document.getElementById('oSell').value = defaultSell * pickedInventoryIds.length;
    }
    // Set ncc_cost = real cost from inventory (not 0)
    document.getElementById('oNccCost').value = window._pickedTotalCost;
    calcProfit();
    // Update preview with sell + cost + profit breakdown
    const preview = document.getElementById('pickedItemsPreview');
    if (preview) {
      const sellVal = parseFloat(document.getElementById('oSell').value) || 0;
      const costVal = window._pickedTotalCost;
      const profitVal = parseFloat(document.getElementById('oProfit').value.replace(/[^0-9\-]/g, '')) || (sellVal - costVal);
      preview.innerHTML = pickedInventoryIds.length
        ? `<div class="picked-count">
            ✅ Đã chọn <strong>${pickedInventoryIds.length} TK</strong> từ kho &mdash;
            Giá bán: <strong style="color:var(--green)">${money(sellVal)}</strong> &bull;
            Giá vốn kho: <strong style="color:var(--red)">${money(costVal)}</strong> &bull;
            Lợi nhuận dự kiến: <strong style="color:var(--accent)">${money(sellVal - costVal)}</strong>
            <button class="btn btn-sm btn-ghost" onclick="resetPickedItems()" style="margin-left:8px;color:var(--red)">↩ Reset</button>
          </div>`
        : '';
    }
    toast(`Đã chọn ${r.picked.length} TK từ Kho`);
    onProductChange();
  } catch (e) { toast(e.message, 'error'); }
  btn.disabled = false; btn.textContent = 'Lấy hàng';
};
window.resetPickedItems = () => {
  pickedInventoryIds = [];
  window._pickedTotalCost = 0;
  document.getElementById('oCreds').value = '';
  const preview = document.getElementById('pickedItemsPreview');
  if (preview) preview.innerHTML = '';
  // Reset price to single unit
  const prodOpt = document.getElementById('oProduct')?.selectedOptions[0];
  if (prodOpt) {
    document.getElementById('oSell').value = prodOpt.dataset.sell || 0;
    document.getElementById('oNccCost').value = prodOpt.dataset.cost || 0;
  }
  calcProfit();
  toast('Đã reset danh sách TK');
  onProductChange();
};
window.calcProfit = () => {
  const sell = parseFloat(document.getElementById('oSell').value) || 0;
  const ncc = parseFloat(document.getElementById('oNccCost').value) || 0;
  const feeType = document.getElementById('oFeeType').value;
  const feeVal = parseFloat(document.getElementById('oFeeVal').value) || 0;
  const ctvFee = feeType === 'percent' ? (sell * feeVal / 100) : feeVal;
  document.getElementById('oProfit').value = money(sell - ncc - ctvFee);
};
window.saveOrder = async (id) => {
  const body = {
    customer_id: parseInt(document.getElementById('oCustomer').value),
    product_id: parseInt(document.getElementById('oProduct').value),
    closer_id: document.getElementById('oCloser').value || null,
    ctv_id: document.getElementById('oCTV').value || null,
    ncc_id: document.getElementById('oNCC').value || null,
    duration_days: parseInt(document.getElementById('oDur').value) || 30,
    created_date: document.getElementById('oCDate').value,
    actual_sell_price: parseFloat(document.getElementById('oSell').value) || 0,
    ncc_cost: parseFloat(document.getElementById('oNccCost').value) || 0,
    ctv_fee_type: document.getElementById('oFeeType').value,
    ctv_fee_value: parseFloat(document.getElementById('oFeeVal').value) || 0,
    credentials: document.getElementById('oCreds').value,
    short_note: document.getElementById('oShortNote').value,
    internal_notes: document.getElementById('oNotes').value,
    inventory_ids: [...new Set(pickedInventoryIds)]
  };
  if (!body.customer_id || !body.product_id) return toast('Chọn khách hàng và sản phẩm', 'error');
  const result = await api(`/orders${id ? '/' + id : ''}`, { method: id ? 'PUT' : 'POST', body });
  const newId = id || result?.id;
  // Record action for history
  recordAction(
    id ? `Cập nhật đơn #${id}` : `Tạo đơn mới`,
    id ? 'update_order' : 'create_order',
    { orderId: newId, isNew: !id }
  );
  pickedInventoryIds = [];
  closeModal(); toast(id ? 'Đã cập nhật' : 'Đã tạo đơn'); renderPage();
};
// _deleteGuard removed - now using confirmModal() which is async and non-blocking
window.deleteOrder = async (id) => {
  if (!await confirmModal('Xóa đơn hàng này? Hành động có thể hoàn tác.', { title: 'Xác nhận xóa đơn', confirmText: 'Xóa', danger: true })) return;
  const o = await api(`/orders/${id}`);
  await api(`/orders/${id}`, { method: 'DELETE' });
  // Record in persistent history
  recordAction(
    `Xóa đơn #${id} (${o.customer_name || ''} - ${o.product_name || ''})`,
    'delete_order',
    { orderId: id, snapshot: o }
  );
  renderPage();
  undoToast('Đã xóa đơn hàng', async () => {
    await api('/orders', {
      method: 'POST', body: {
        customer_id: o.customer_id, product_id: o.product_id, closer_id: o.closer_id,
        ctv_id: o.ctv_id, ncc_id: o.ncc_id, duration_days: o.duration_days,
        created_date: o.created_date, actual_sell_price: o.actual_sell_price,
        ncc_cost: o.ncc_cost, ctv_fee_type: o.ctv_fee_type, ctv_fee_value: o.ctv_fee_value,
        credentials: decodeHtml(o.credentials),
        short_note: decodeHtml(o.short_note),
        internal_notes: decodeHtml(o.internal_notes)
      }
    });
  });
};

// ==================== INVENTORY ====================
async function renderInventory(main) {
  const items = await api('/inventory');
  const tagOpts = tagsCache.map(t => `<option value="${t.id}">${t.name} (${t.available_stock} sẵn sàng)</option>`).join('');
  main.innerHTML = `
    <div class="page-header"><div><div class="page-title">Kho hàng</div><div class="page-subtitle">${items.length} tài khoản</div></div>
      <div class="page-actions"><a href="/api/export/inventory.csv" class="btn btn-secondary">📋 Export CSV</a>
      <button class="btn btn-primary" onclick="openBulkImport()">+ Nhập kho hàng loạt</button></div></div>
    <div class="filter-bar">
      <input class="form-control search-input" placeholder="🔍 Tìm tài khoản..." id="invSearch">
      <select class="form-control" style="width:200px" id="invTag"><option value="">Tất cả Tags</option>${tagOpts}</select>
      <select class="form-control" style="width:150px" id="invStatus"><option value="">Tất cả TT</option><option value="Sẵn sàng">Sẵn sàng</option><option value="Đã bán">Đã bán</option><option value="Đã đền bù">Đã đền bù</option><option value="Lỗi">Lỗi</option></select>
      <button class="btn btn-sm btn-secondary" onclick="filterInventory()">Lọc</button>
    </div>
    <div class="stats-grid" style="margin-bottom:16px">
      ${tagsCache.filter(t => t.available_stock > 0).map(t => `<div class="stat-card"><div class="stat-label" style="display:flex;align-items:center;gap:6px"><span class="tag" style="background:${t.color}22;color:${t.color};border:1px solid ${t.color}44">${t.name}</span></div><div class="stat-value cyan">${t.available_stock} sẵn</div></div>`).join('')}
    </div>
    <div class="table-container"><table><thead><tr><th>ID</th><th>Tag</th><th>Dữ liệu TK</th><th>Trạng thái</th><th>Đơn hàng</th><th>Ngày nhập</th><th></th></tr></thead>
    <tbody id="invTbody">${renderInvRows(items)}</tbody></table></div>
    <div class="mobile-card-list">${items.length ? items.map(i => `<div class="m-card">
      <div class="m-card-header">
        <div class="m-card-title" style="font-family:monospace;font-size:12px;word-break:break-all">${i.account_data}</div>
        <span class="m-card-id">#${i.id}</span>
      </div>
      <div class="m-card-tags"><span class="tag" style="background:${i.tag_color}22;color:${i.tag_color};border:1px solid ${i.tag_color}44">${i.tag_name || '-'}</span>
        <span class="inv-status ${i.status === 'Sẵn sàng' ? 'available' : i.status === 'Đã bán' ? 'sold' : i.status === 'Lỗi' ? 'error' : 'warranty'}">${i.status}</span></div>
      <div class="m-card-body"><div class="m-card-grid">
        <div class="m-card-field"><label>Đơn hàng</label><p>${i.order_id ? `<a href="#" onclick="viewOrder(${i.order_id})" style="color:var(--accent)">#${i.order_id}</a>` : '-'}</p></div>
        <div class="m-card-field"><label>Ngày nhập</label><p>${i.imported_at ? i.imported_at.split(' ')[0] : '-'}</p></div>
      </div></div>
      ${i.status === 'Sẵn sàng' ? `<div class="m-card-actions"><button class="danger" onclick="deleteInvItem(${i.id})">🗑️ Xóa</button></div>` : ''}
    </div>`).join('') : '<div class="table-empty" style="padding:40px;text-align:center">Kho trống</div>'}</div>`;
  // Debounced inventory search + auto-filter on select change
  const invSearch = document.getElementById('invSearch');
  if (invSearch) {
    const debouncedInvFilter = debounce(() => window.filterInventory(), 400);
    addPageListener(invSearch, 'input', debouncedInvFilter);
  }
  ['invTag', 'invStatus'].forEach(id => {
    const el = document.getElementById(id);
    if (el) addPageListener(el, 'change', () => window.filterInventory());
  });
}
function renderInvRows(items) {
  if (!items.length) return '<tr><td colspan="7" class="table-empty">Kho trống</td></tr>';
  return items.map(i => `<tr>
    <td>#${i.id}</td>
    <td><span class="tag" style="background:${i.tag_color}22;color:${i.tag_color};border:1px solid ${i.tag_color}44">${i.tag_name || '-'}</span></td>
    <td style="font-family:monospace;font-size:12px;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${i.account_data}</td>
    <td><span class="inv-status ${i.status === 'Sẵn sàng' ? 'available' : i.status === 'Đã bán' ? 'sold' : i.status === 'Lỗi' ? 'error' : 'warranty'}">${i.status}</span></td>
    <td>${i.order_id ? `<a href="#" onclick="viewOrder(${i.order_id})" style="color:var(--accent)">#${i.order_id}</a>` : '-'}</td>
    <td>${i.imported_at ? i.imported_at.split(' ')[0] : '-'}</td>
    <td>${i.status === 'Sẵn sàng' ? `<button class="btn-ghost" onclick="deleteInvItem(${i.id})">🗑️</button>` : ''}</td>
  </tr>`).join('');
}

function renderInvCards(items, emptyText) {
  if (!items.length) return `<div class="table-empty" style="padding:40px;text-align:center">${emptyText}</div>`;
  return items.map(i => `<div class="m-card">
      <div class="m-card-header">
        <div class="m-card-title" style="font-family:monospace;font-size:12px;word-break:break-all">${i.account_data}</div>
        <span class="m-card-id">#${i.id}</span>
      </div>
      <div class="m-card-tags"><span class="tag" style="background:${i.tag_color}22;color:${i.tag_color};border:1px solid ${i.tag_color}44">${i.tag_name || '-'}</span>
        <span class="inv-status ${i.status === 'Sẵn sàng' ? 'available' : i.status === 'Đã bán' ? 'sold' : i.status === 'Lỗi' ? 'error' : 'warranty'}">${i.status}</span></div>
      <div class="m-card-body"><div class="m-card-grid">
        <div class="m-card-field"><label>Đơn hàng</label><p>${i.order_id ? `<a href="#" onclick="viewOrder(${i.order_id})" style="color:var(--accent)">#${i.order_id}</a>` : '-'}</p></div>
        <div class="m-card-field"><label>Ngày nhập</label><p>${i.imported_at ? i.imported_at.split(' ')[0] : '-'}</p></div>
      </div></div>
      ${i.status === 'Sẵn sàng' ? `<div class="m-card-actions"><button class="danger" onclick="deleteInvItem(${i.id})">🗑️ Xóa</button></div>` : ''}
    </div>`).join('');
}

window.filterInventory = async () => {
  const params = new URLSearchParams();
  const s = document.getElementById('invSearch').value; if (s) params.set('search', s);
  const t = document.getElementById('invTag').value; if (t) params.set('tag_id', t);
  const st = document.getElementById('invStatus').value; if (st) params.set('status', st);
  const items = await api(`/inventory?${params}`);
  document.getElementById('invTbody').innerHTML = renderInvRows(items);
  const mList = document.querySelector('#mainContent .mobile-card-list');
  if (mList) mList.innerHTML = renderInvCards(items, 'Không có kết quả');
};
window.openBulkImport = () => {
  const tagOpts = tagsCache.map(t => `<option value="${t.id}">${t.name} ${t.available_stock > 0 ? '(' + t.available_stock + ' sẵn sàng)' : ''}</option>`).join('');
  openModal('Nhập kho hàng loạt', `
    <div class="form-group"><label class="form-label">Chọn Tag sản phẩm</label>
      <select class="form-control" id="bulkTag"><option value="">-- Chọn Tag --</option>${tagOpts}</select></div>
    <div class="form-group"><label class="form-label">Giá nhập / tài khoản (VND)</label>
      <input type="number" class="form-control" id="bulkCost" placeholder="Để trống = tự động lấy từ giá vốn sản phẩm" min="0">
      <div class="form-hint">Nếu để trống, hệ thống sẽ tự dùng Giá vốn mặc định của sản phẩm gắn với Tag này.</div></div>
    <div class="form-group"><label class="form-label">Danh sách tài khoản (mỗi dòng = 1 tài khoản)</label>
      <textarea class="form-control bulk-textarea" id="bulkData" placeholder="email1@gmail.com:pass1:2FA1&#10;email2@gmail.com:pass2:2FA2&#10;..."></textarea>
      <div class="form-hint">Paste danh sách TK vào đây. Mỗi dòng Enter sẽ được lưu thành 1 tài khoản riêng.</div></div>`,
    `<button class="btn btn-primary" onclick="doBulkImport()">📥 Nhập kho</button>`);
};
window.doBulkImport = async () => {
  const tag_id = parseInt(document.getElementById('bulkTag').value);
  const data_text = document.getElementById('bulkData').value;
  const cost_price = parseFloat(document.getElementById('bulkCost')?.value) || undefined;
  if (!tag_id) return toast('Chọn Tag', 'error');
  if (!data_text.trim()) return toast('Nhập dữ liệu', 'error');
  const r = await api('/inventory/bulk', { method: 'POST', body: { tag_id, data_text, cost_price } });
  const costMsg = r.cost_per_item > 0 ? ` — Giá vốn: ${money(r.cost_per_item)}/TK` : '';
  closeModal(); toast(`Đã nhập ${r.imported} tài khoản${costMsg}`); renderPage();
};
window.deleteInvItem = async (id) => {
  if (!await confirmModal('Xóa TK này khỏi kho?', { title: 'Xác nhận xóa', confirmText: 'Xóa', danger: true })) return;
  const items = await api('/inventory');
  const item = items.find(i => i.id === id);
  await api(`/inventory/${id}`, { method: 'DELETE' });
  renderPage();
  undoToast('Đã xóa TK khỏi kho', async () => {
    if (item) await api('/inventory/bulk', { method: 'POST', body: { tag_id: item.tag_id, data_text: decodeHtml(item.account_data) } });
  });
};

// ==================== HISTORY PAGE ====================
function renderHistory(main) {
  const history = getActionHistory().slice().reverse(); // newest first
  const typeIcon = { create_order: '🟢', update_order: '✏️', delete_order: '🔴', create_customer: '👤', delete_customer: '🗑️' };
  const typeLabel = { create_order: 'Tạo đơn', update_order: 'Sửa đơn', delete_order: 'Xóa đơn', create_customer: 'Tạo khách', delete_customer: 'Xóa khách' };

  main.innerHTML = `<div class="page-fade-in">
    <div class="page-header">
      <div>
        <h2>📋 Lịch sử hành động</h2>
        <p class="page-subtitle">10 hành động gần nhất · lưu trong trình duyệt này</p>
      </div>
      <button class="btn btn-secondary" onclick="clearHistory()">🗑 Xóa lịch sử</button>
    </div>
    ${history.length === 0 ? '<div class="card" style="text-align:center;padding:40px;color:var(--text-muted)">Chưa có hành động nào được ghi lại.<br><small>Tạo, sửa, xóa đơn hàng sẽ được ghi tại đây.</small></div>' : `
    <div class="card" style="padding:0;overflow:hidden">
      <table class="data-table">
        <thead><tr>
          <th>Loại</th>
          <th>Mô tả</th>
          <th>Thời gian</th>
          <th>Hoàn tác</th>
        </tr></thead>
        <tbody>
          ${history.map((a, i) => {
    const localTime = new Date(a.time).toLocaleString('vi-VN');
    const canUndo = a.type === 'delete_order';
    return `<tr>
              <td><span class="history-type-badge">${typeIcon[a.type] || '⚡'} ${typeLabel[a.type] || a.type}</span></td>
              <td>${escapeHtml(a.label)}</td>
              <td style="color:var(--text-muted);font-size:12px">${localTime}</td>
              <td>${canUndo
      ? `<button class="btn btn-sm btn-ghost" onclick="undoHistoryAction(${JSON.stringify(JSON.stringify(a))})" style="color:var(--accent)">↩ Hoàn tác</button>`
      : '<span style="color:var(--text-muted);font-size:12px">—</span>'}</td>
            </tr>`;
  }).join('')}
        </tbody>
      </table>
    </div>`}
  </div>`;
}

window.clearHistory = async () => {
  if (!await confirmModal('Xóa toàn bộ lịch sử hành động?', { title: 'Xác nhận', confirmText: 'Xóa', danger: true })) return;
  localStorage.removeItem(ACTION_HISTORY_KEY);
  renderPage();
  toast('Đã xóa lịch sử');
};

window.undoHistoryAction = async (jsonStr) => {
  try {
    const a = JSON.parse(jsonStr);
    if (a.type === 'delete_order' && a.undoData?.snapshot) {
      const o = a.undoData.snapshot;
      if (!await confirmModal(`Khôi phục đơn #${a.undoData.orderId}?`, { title: 'Hoàn tác', confirmText: 'Khôi phục' })) return;
      await api('/orders', {
        method: 'POST', body: {
          customer_id: o.customer_id, product_id: o.product_id, closer_id: o.closer_id,
          ctv_id: o.ctv_id, ncc_id: o.ncc_id, duration_days: o.duration_days,
          created_date: o.created_date, actual_sell_price: o.actual_sell_price,
          ncc_cost: o.ncc_cost, ctv_fee_type: o.ctv_fee_type, ctv_fee_value: o.ctv_fee_value,
          credentials: decodeHtml(o.credentials || ''),
          short_note: decodeHtml(o.short_note || ''),
          internal_notes: decodeHtml(o.internal_notes || '')
        }
      });
      toast('Đã khôi phục đơn hàng!');
      const history = getActionHistory().filter(h => h.id !== a.id);
      saveActionHistory(history);
      navigateTo('orders');
    }
  } catch (e) { toast('Lỗi: ' + e.message, 'error'); }
};

// ==================== CUSTOMER STATS PAGE ====================
async function renderCustomerStats(main) {
  main.innerHTML = '<div class="page-fade-in"><div class="page-header"><div><h2>👥 Thống kê khách hàng</h2><p class="page-subtitle">Đang tải...</p></div></div></div>';
  const [customers, orders] = await Promise.all([api('/customers'), api('/orders')]);

  // Group orders by customer
  const statMap = {};
  for (const c of customers) {
    statMap[c.id] = { customer: c, orders: [], total_revenue: 0, total_profit: 0, count: 0 };
  }
  for (const o of orders) {
    if (statMap[o.customer_id]) {
      statMap[o.customer_id].orders.push(o);
      statMap[o.customer_id].total_revenue += parseFloat(o.actual_sell_price || 0);
      statMap[o.customer_id].total_profit += parseFloat(o.profit || 0);
      statMap[o.customer_id].count++;
    }
  }

  // Sort by revenue desc
  const sorted = Object.values(statMap).sort((a, b) => b.total_revenue - a.total_revenue);

  // Search
  let searchQ = '';
  const filterStats = () => {
    const s = normalizeVN(searchQ);
    return s ? sorted.filter(r => normalizeVN(r.customer.name).includes(s) || normalizeVN(r.customer.phone_email).includes(s)) : sorted;
  };

  const renderList = () => {
    const rows = filterStats();
    const tableBody = document.getElementById('custStatsBody');
    const cards = document.getElementById('custStatsCards');
    if (tableBody) {
      tableBody.innerHTML = rows.map((r, i) => `
        <tr class="cursor-pointer" onclick="toggleCustDetail(${r.customer.id})">
          <td><strong>#${i + 1}</strong></td>
          <td><strong>${escapeHtml(r.customer.name)}</strong><br><small style="color:var(--text-muted)">${escapeHtml(r.customer.phone_email || '')}</small></td>
          <td style="text-align:center">${r.count}</td>
          <td style="text-align:right;color:var(--green);font-weight:700">${money(r.total_revenue)}</td>
          <td style="text-align:right;color:var(--accent);font-weight:700">${money(r.total_profit)}</td>
          <td style="text-align:center"><span style="font-size:16px">${r.count > 5 ? '⭐' : r.count > 2 ? '🥈' : r.count > 0 ? '🥉' : '—'}</span></td>
        </tr>
        <tr id="custDetail_${r.customer.id}" style="display:none">
          <td colspan="6" style="padding:0">
            <div class="cust-order-detail">
              <div class="cust-order-detail-inner">
                ${r.orders.length ? r.orders.slice(0, 10).map(o => `
                  <div class="cust-order-row">
                    <span style="color:var(--text-muted);font-size:12px">${fmtDate(o.created_date)}</span>
                    <span style="flex:1;margin:0 10px">${escapeHtml(o.product_name || '')} ${o.short_note ? '<small>(' + escapeHtml(o.short_note) + ')</small>' : ''}</span>
                    <span style="color:var(--green);font-weight:600">${money(o.actual_sell_price)}</span>
                    <span class="status-badge ${statusClass(o.fulfillment_status)}" style="font-size:11px;margin-left:8px">${escapeHtml(o.fulfillment_status || '')}</span>
                  </div>`).join('') : '<div style="color:var(--text-muted);padding:12px;text-align:center">Chưa có đơn hàng</div>'}
                ${r.orders.length > 10 ? `<div style="color:var(--text-muted);font-size:12px;text-align:center;padding:8px">... và ${r.orders.length - 10} đơn nữa</div>` : ''}
              </div>
            </div>
          </td>
        </tr>`).join('');
    }
  };

  main.innerHTML = `<div class="page-fade-in">
    <div class="page-header">
      <div>
        <h2>👥 Thống kê khách hàng</h2>
        <p class="page-subtitle">${customers.length} khách · ${orders.length} đơn tổng cộng</p>
      </div>
      <div class="stats-grid" style="margin:0;gap:8px">
        <div class="stat-card mini">
          <div class="stat-value" style="font-size:18px">${customers.length}</div><div class="stat-label">Khách hàng</div>
        </div>
        <div class="stat-card mini">
          <div class="stat-value" style="font-size:18px;color:var(--green)">${money(sorted.reduce((s, r) => s + r.total_revenue, 0))}</div><div class="stat-label">Tổng doanh thu</div>
        </div>
      </div>
    </div>
    <div class="card" style="padding:12px 16px;margin-bottom:12px">
      <input class="form-control" placeholder="🔍 Tìm khách hàng (tên, SĐT)..." id="custStatsSearch" oninput="custStatsSearchChanged(this.value)" style="max-width:340px">
    </div>
    <div class="card" style="padding:0;overflow:hidden;overflow-x:auto">
      <table class="data-table">
        <thead><tr>
          <th>#</th>
          <th>Khách hàng</th>
          <th style="text-align:center">Số đơn</th>
          <th style="text-align:right">Doanh thu</th>
          <th style="text-align:right">Lợi nhuận</th>
          <th style="text-align:center">Hạng</th>
        </tr></thead>
        <tbody id="custStatsBody"></tbody>
      </table>
    </div>
  </div>`;

  // Store data for search
  window._custStatsData = { sorted, renderList };
  renderList();
}

window.custStatsSearchChanged = (val) => {
  if (!window._custStatsData) return;
  const { sorted, renderList } = window._custStatsData;
  // Update searchQ closure — create a new renderList with updated filter
  const s = normalizeVN(val);
  const tableBody = document.getElementById('custStatsBody');
  if (!tableBody) return;
  const rows = s ? sorted.filter(r => normalizeVN(r.customer.name).includes(s) || normalizeVN(r.customer.phone_email || '').includes(s)) : sorted;
  tableBody.innerHTML = rows.map((r, i) => `
    <tr class="cursor-pointer" onclick="toggleCustDetail(${r.customer.id})">
      <td><strong>#${i + 1}</strong></td>
      <td><strong>${escapeHtml(r.customer.name)}</strong><br><small style="color:var(--text-muted)">${escapeHtml(r.customer.phone_email || '')}</small></td>
      <td style="text-align:center">${r.count}</td>
      <td style="text-align:right;color:var(--green);font-weight:700">${money(r.total_revenue)}</td>
      <td style="text-align:right;color:var(--accent);font-weight:700">${money(r.total_profit)}</td>
      <td style="text-align:center"><span style="font-size:16px">${r.count > 5 ? '⭐' : r.count > 2 ? '🥈' : r.count > 0 ? '🥉' : '—'}</span></td>
    </tr>
    <tr id="custDetail_${r.customer.id}" style="display:none">
      <td colspan="6" style="padding:0">
        <div class="cust-order-detail">
          <div class="cust-order-detail-inner">
            ${r.orders.length ? r.orders.slice(0, 10).map(o => `
              <div class="cust-order-row">
                <span style="color:var(--text-muted);font-size:12px">${fmtDate(o.created_date)}</span>
                <span style="flex:1;margin:0 10px">${escapeHtml(o.product_name || '')} ${o.short_note ? '<small>(' + escapeHtml(o.short_note) + ')</small>' : ''}</span>
                <span style="color:var(--green);font-weight:600">${money(o.actual_sell_price)}</span>
                <span class="status-badge ${statusClass(o.fulfillment_status)}" style="font-size:11px;margin-left:8px">${escapeHtml(o.fulfillment_status || '')}</span>
              </div>`).join('') : '<div style="color:var(--text-muted);padding:12px;text-align:center">Chưa có đơn hàng</div>'}
          </div>
        </div>
      </td>
    </tr>`).join('');
};

window.toggleCustDetail = (customerId) => {
  const row = document.getElementById(`custDetail_${customerId}`);
  if (!row) return;
  row.style.display = row.style.display === 'none' ? 'table-row' : 'none';
};

// ==================== CUSTOMER LIFECYCLE ====================
const STAGE_CONFIG = {
  new: { label: 'Mới', color: 'var(--accent)', bg: 'rgba(99,102,241,0.12)', icon: '🆕' },
  active: { label: 'Đang dùng', color: 'var(--green)', bg: 'rgba(34,197,94,0.12)', icon: '✅' },
  expiring: { label: 'Sắp hết hạn', color: 'var(--orange)', bg: 'rgba(249,115,22,0.12)', icon: '⏰' },
  inactive: { label: 'Không hoạt động', color: 'var(--text-muted)', bg: 'rgba(148,163,184,0.12)', icon: '💤' },
  churned: { label: 'Đã rời', color: 'var(--red)', bg: 'rgba(239,68,68,0.12)', icon: '❌' }
};

function stageBadge(stage) {
  const c = STAGE_CONFIG[stage] || STAGE_CONFIG.inactive;
  return `<span class="lifecycle-badge" style="background:${c.bg};color:${c.color}">${c.icon} ${c.label}</span>`;
}

async function renderLifecycle(main) {
  main.innerHTML = '<div class="page-fade-in"><div class="page-header"><div><h2>Vòng đời khách hàng</h2><p class="page-subtitle">Đang tải...</p></div></div></div>';

  const [lifecycleData, summary] = await Promise.all([
    api('/customers/lifecycle'),
    api('/customers/lifecycle-summary')
  ]);
  const customers = lifecycleData.customers || [];
  const total = customers.length;

  let activeFilter = 'all';
  let searchQ = '';

  function getFiltered() {
    let list = customers;
    if (activeFilter !== 'all') list = list.filter(c => c.stage === activeFilter);
    if (searchQ) {
      const s = normalizeVN(searchQ);
      list = list.filter(c => normalizeVN(c.name).includes(s) || normalizeVN(c.phone_email || '').includes(s));
    }
    return list;
  }

  function renderList() {
    const list = getFiltered();
    const body = document.getElementById('lifecycleBody');
    const cards = document.getElementById('lifecycleCards');
    if (body) {
      body.innerHTML = list.length ? list.map(c => `
        <tr>
          <td><strong>${escapeHtml(c.name)}</strong><br><small style="color:var(--text-muted)">${escapeHtml(c.phone_email || '')}</small></td>
          <td>${stageBadge(c.stage)}</td>
          <td style="text-align:center">${c.total_orders}</td>
          <td style="text-align:right;color:var(--green);font-weight:600">${money(c.total_revenue)}</td>
          <td style="text-align:center">${c.nearest_expiry ? fmtDate(c.nearest_expiry) : '—'}</td>
          <td style="text-align:center">${c.last_order_date ? fmtDate(c.last_order_date) : '—'}</td>
          <td>${c.contact_link ? `<a href="${safeExternalUrl(c.contact_link)}" target="_blank" class="btn btn-sm">Liên hệ</a>` : ''}</td>
        </tr>`).join('') : '<tr><td colspan="7" style="text-align:center;padding:24px;color:var(--text-muted)">Không có khách hàng nào</td></tr>';
    }
    if (cards) {
      cards.innerHTML = list.length ? list.map(c => `
        <div class="m-card">
          <div class="m-card-header">
            <div class="m-card-title">${escapeHtml(c.name)}</div>
            ${stageBadge(c.stage)}
          </div>
          <div class="m-card-body" style="padding:10px 16px">
            <div class="m-card-grid">
              <div class="m-card-field"><label>Liên hệ</label><p>${escapeHtml(c.phone_email || '—')}</p></div>
              <div class="m-card-field"><label>Số đơn</label><p>${c.total_orders}</p></div>
              <div class="m-card-field"><label>Doanh thu</label><p style="color:var(--green);font-weight:600">${money(c.total_revenue)}</p></div>
              <div class="m-card-field"><label>Hết hạn gần nhất</label><p>${c.nearest_expiry ? fmtDate(c.nearest_expiry) : '—'}</p></div>
            </div>
          </div>
          ${c.contact_link ? `<div class="m-card-actions"><a href="${safeExternalUrl(c.contact_link)}" target="_blank" class="btn" style="width:100%;text-align:center">Liên hệ</a></div>` : ''}
        </div>`).join('') : '<div style="text-align:center;padding:40px;color:var(--text-muted)">Không có khách hàng nào</div>';
    }
    const countEl = document.getElementById('lifecycleCount');
    if (countEl) countEl.textContent = `${list.length} khách hàng`;
  }

  const filterBtns = Object.entries({ all: { label: 'Tất cả', count: total }, ...Object.fromEntries(Object.entries(STAGE_CONFIG).map(([k, v]) => [k, { label: v.label, count: summary[k] || 0 }])) })
    .map(([key, val]) => `<button class="filter-chip ${activeFilter === key ? 'active' : ''}" data-filter="${key}">${val.label} (${val.count})</button>`).join('');

  main.innerHTML = `<div class="page-fade-in">
    <div class="page-header">
      <div>
        <h2>Vòng đời khách hàng</h2>
        <p class="page-subtitle" id="lifecycleCount">${total} khách hàng</p>
      </div>
    </div>
    <div class="lifecycle-summary">
      ${Object.entries(STAGE_CONFIG).map(([k, v]) => `
        <div class="lifecycle-stat-card" style="border-left:3px solid ${v.color}">
          <div class="lifecycle-stat-value" style="color:${v.color}">${summary[k] || 0}</div>
          <div class="lifecycle-stat-label">${v.icon} ${v.label}</div>
        </div>`).join('')}
    </div>
    <div class="card" style="padding:12px 16px;margin-bottom:12px">
      <div class="lifecycle-filters" id="lifecycleFilters">${filterBtns}</div>
      <input class="form-control" placeholder="Tìm khách hàng..." id="lifecycleSearch" style="margin-top:8px;max-width:340px">
    </div>
    <div class="card desktop-only" style="padding:0;overflow:hidden;overflow-x:auto">
      <table class="data-table">
        <thead><tr>
          <th>Khách hàng</th><th>Trạng thái</th><th style="text-align:center">Đơn hàng</th>
          <th style="text-align:right">Doanh thu</th><th style="text-align:center">Hết hạn</th>
          <th style="text-align:center">Đơn gần nhất</th><th></th>
        </tr></thead>
        <tbody id="lifecycleBody"></tbody>
      </table>
    </div>
    <div class="mobile-card-list mobile-only" id="lifecycleCards"></div>
  </div>`;

  renderList();

  // Filter chips
  const filtersEl = document.getElementById('lifecycleFilters');
  addPageListener(filtersEl, 'click', (e) => {
    const btn = e.target.closest('[data-filter]');
    if (!btn) return;
    activeFilter = btn.dataset.filter;
    filtersEl.querySelectorAll('.filter-chip').forEach(b => b.classList.toggle('active', b.dataset.filter === activeFilter));
    renderList();
  });

  // Search
  const searchInput = document.getElementById('lifecycleSearch');
  const debouncedSearch = debounce(() => { searchQ = searchInput.value.trim(); renderList(); }, 300);
  addPageListener(searchInput, 'input', debouncedSearch);
}

// ==================== FINANCIAL REPORTS ====================
async function renderReports(main) {
  main.innerHTML = '<div class="page-fade-in"><div class="page-header"><div><h2>Báo cáo tài chính</h2><p class="page-subtitle">Đang tải...</p></div></div></div>';

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  let fromDate = monthStart.toISOString().slice(0, 10);
  let toDate = now.toISOString().slice(0, 10);

  async function loadReport() {
    const data = await api(`/reports/financial?from=${fromDate}&to=${toDate}`);
    renderReportContent(data);
  }

  function renderReportContent(data) {
    const { summary, by_product, by_month, by_partner } = data;
    const content = document.getElementById('reportContent');
    if (!content) return;

    content.innerHTML = `
      <div class="report-summary">
        <div class="report-stat-card">
          <div class="report-stat-value" style="color:var(--green)">${money(summary.total_revenue)}</div>
          <div class="report-stat-label">Doanh thu</div>
        </div>
        <div class="report-stat-card">
          <div class="report-stat-value" style="color:var(--red)">${money(summary.total_cost)}</div>
          <div class="report-stat-label">Chi phí NCC</div>
        </div>
        <div class="report-stat-card">
          <div class="report-stat-value" style="color:var(--accent)">${money(summary.total_profit)}</div>
          <div class="report-stat-label">Lợi nhuận</div>
        </div>
        <div class="report-stat-card">
          <div class="report-stat-value" style="color:var(--orange)">${money(summary.total_commission)}</div>
          <div class="report-stat-label">Hoa hồng CTV</div>
        </div>
        <div class="report-stat-card">
          <div class="report-stat-value">${summary.order_count}</div>
          <div class="report-stat-label">Tổng đơn</div>
        </div>
        <div class="report-stat-card">
          <div class="report-stat-value">${money(summary.avg_order_value)}</div>
          <div class="report-stat-label">TB/đơn</div>
        </div>
        <div class="report-stat-card">
          <div class="report-stat-value" style="color:${summary.profit_margin >= 30 ? 'var(--green)' : summary.profit_margin >= 15 ? 'var(--orange)' : 'var(--red)'}">${summary.profit_margin}%</div>
          <div class="report-stat-label">Biên lợi nhuận</div>
        </div>
      </div>

      ${by_product.length ? `
      <div class="card report-section">
        <h3 class="report-section-title">Theo sản phẩm</h3>
        <div class="table-responsive">
          <table class="data-table">
            <thead><tr>
              <th>Sản phẩm</th><th style="text-align:center">Đơn</th>
              <th style="text-align:right">Doanh thu</th><th style="text-align:right">Chi phí</th>
              <th style="text-align:right">Lợi nhuận</th><th style="text-align:center">Biên LN</th>
            </tr></thead>
            <tbody>${by_product.map(p => `
              <tr>
                <td><strong>${escapeHtml(p.product_name || 'Không rõ')}</strong></td>
                <td style="text-align:center">${p.orders}</td>
                <td style="text-align:right;color:var(--green)">${money(p.revenue)}</td>
                <td style="text-align:right;color:var(--red)">${money(p.cost)}</td>
                <td style="text-align:right;color:var(--accent);font-weight:600">${money(p.profit)}</td>
                <td style="text-align:center"><span class="margin-badge ${p.margin >= 30 ? 'high' : p.margin >= 15 ? 'med' : 'low'}">${p.margin}%</span></td>
              </tr>`).join('')}</tbody>
          </table>
        </div>
      </div>` : ''}

      ${by_month.length ? `
      <div class="card report-section">
        <h3 class="report-section-title">Theo tháng</h3>
        <div class="table-responsive">
          <table class="data-table">
            <thead><tr>
              <th>Tháng</th><th style="text-align:center">Đơn</th>
              <th style="text-align:right">Doanh thu</th><th style="text-align:right">Chi phí</th>
              <th style="text-align:right">Lợi nhuận</th>
            </tr></thead>
            <tbody>${by_month.map(m => `
              <tr>
                <td><strong>${escapeHtml(m.month)}</strong></td>
                <td style="text-align:center">${m.orders}</td>
                <td style="text-align:right;color:var(--green)">${money(m.revenue)}</td>
                <td style="text-align:right;color:var(--red)">${money(m.cost)}</td>
                <td style="text-align:right;color:var(--accent);font-weight:600">${money(m.profit)}</td>
              </tr>`).join('')}</tbody>
          </table>
        </div>
      </div>` : ''}

      ${by_partner.length ? `
      <div class="card report-section">
        <h3 class="report-section-title">Theo đối tác</h3>
        <div class="table-responsive">
          <table class="data-table">
            <thead><tr>
              <th>Đối tác</th><th style="text-align:center">Loại</th>
              <th style="text-align:center">Đơn</th><th style="text-align:right">Doanh thu</th>
              <th style="text-align:right">Hoa hồng</th>
            </tr></thead>
            <tbody>${by_partner.map(p => `
              <tr>
                <td><strong>${escapeHtml(p.partner_name)}</strong></td>
                <td style="text-align:center"><span class="status-badge">${escapeHtml(p.type)}</span></td>
                <td style="text-align:center">${p.orders}</td>
                <td style="text-align:right;color:var(--green)">${money(p.revenue)}</td>
                <td style="text-align:right;color:var(--orange);font-weight:600">${money(p.commission)}</td>
              </tr>`).join('')}</tbody>
          </table>
        </div>
      </div>` : ''}

      ${by_product.length ? `
      <div class="card report-section">
        <h3 class="report-section-title">Biểu đồ lợi nhuận theo sản phẩm</h3>
        <div style="max-width:400px;margin:0 auto"><canvas id="reportProfitChart"></canvas></div>
      </div>` : ''}
    `;

    // Render profit chart if Chart.js available
    if (window.Chart && by_product.length && document.getElementById('reportProfitChart')) {
      const colors = ['#6366f1', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316'];
      new Chart(document.getElementById('reportProfitChart'), {
        type: 'doughnut',
        data: {
          labels: by_product.map(p => p.product_name || 'Không rõ'),
          datasets: [{
            data: by_product.map(p => p.profit),
            backgroundColor: by_product.map((_, i) => colors[i % colors.length]),
            borderWidth: 0
          }]
        },
        options: {
          responsive: true,
          plugins: {
            legend: { position: 'bottom', labels: { color: '#94a3b8', font: { size: 12 } } },
            tooltip: { callbacks: { label: ctx => `${ctx.label}: ${money(ctx.raw)}` } }
          }
        }
      });
    }
  }

  main.innerHTML = `<div class="page-fade-in">
    <div class="page-header">
      <div>
        <h2>Báo cáo tài chính</h2>
        <p class="page-subtitle">Phân tích doanh thu, chi phí và lợi nhuận</p>
      </div>
    </div>
    <div class="card" style="padding:12px 16px;margin-bottom:12px">
      <div class="report-date-range">
        <label>Từ <input type="date" class="form-control" id="reportFrom" value="${fromDate}"></label>
        <label>Đến <input type="date" class="form-control" id="reportTo" value="${toDate}"></label>
        <button class="btn btn-primary" id="reportApply">Xem báo cáo</button>
      </div>
      <div class="report-quick-ranges">
        <button class="btn btn-sm" data-range="month">Tháng này</button>
        <button class="btn btn-sm" data-range="last-month">Tháng trước</button>
        <button class="btn btn-sm" data-range="quarter">Quý này</button>
        <button class="btn btn-sm" data-range="year">Năm nay</button>
        <button class="btn btn-sm" data-range="all">Tất cả</button>
      </div>
    </div>
    <div id="reportContent"></div>
  </div>`;

  // Apply button
  addPageListener(document.getElementById('reportApply'), 'click', async () => {
    fromDate = document.getElementById('reportFrom').value;
    toDate = document.getElementById('reportTo').value;
    document.getElementById('reportContent').innerHTML = '<div style="text-align:center;padding:40px;color:var(--text-muted)">Đang tải...</div>';
    await loadReport();
  });

  // Quick range buttons
  const rangesEl = document.querySelector('.report-quick-ranges');
  addPageListener(rangesEl, 'click', async (e) => {
    const btn = e.target.closest('[data-range]');
    if (!btn) return;
    const range = btn.dataset.range;
    const today = new Date();
    switch (range) {
      case 'month':
        fromDate = new Date(today.getFullYear(), today.getMonth(), 1).toISOString().slice(0, 10);
        toDate = today.toISOString().slice(0, 10);
        break;
      case 'last-month':
        fromDate = new Date(today.getFullYear(), today.getMonth() - 1, 1).toISOString().slice(0, 10);
        toDate = new Date(today.getFullYear(), today.getMonth(), 0).toISOString().slice(0, 10);
        break;
      case 'quarter':
        const qMonth = Math.floor(today.getMonth() / 3) * 3;
        fromDate = new Date(today.getFullYear(), qMonth, 1).toISOString().slice(0, 10);
        toDate = today.toISOString().slice(0, 10);
        break;
      case 'year':
        fromDate = new Date(today.getFullYear(), 0, 1).toISOString().slice(0, 10);
        toDate = today.toISOString().slice(0, 10);
        break;
      case 'all':
        fromDate = '2020-01-01';
        toDate = today.toISOString().slice(0, 10);
        break;
    }
    document.getElementById('reportFrom').value = fromDate;
    document.getElementById('reportTo').value = toDate;
    document.getElementById('reportContent').innerHTML = '<div style="text-align:center;padding:40px;color:var(--text-muted)">Đang tải...</div>';
    await loadReport();
  });

  await loadReport();
}

// ==================== KEYBOARD SHORTCUTS ====================
document.addEventListener('keydown', (e) => {
  const isModalOpen = document.getElementById('modalOverlay')?.classList.contains('active');
  const isInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);

  // Esc — close modal or action sheet
  if (e.key === 'Escape') {
    if (isModalOpen) { closeModal(); e.preventDefault(); return; }
    const sheet = document.getElementById('asBackdrop');
    if (sheet?.classList.contains('active')) { window.closeStatusSheet?.(); e.preventDefault(); return; }
    // Close mobile menu
    const menu = document.getElementById('mobileMenuOverlay');
    if (menu?.classList.contains('active')) { window.closeMobileMenu?.(); e.preventDefault(); return; }
  }

  // Skip shortcuts when typing in inputs (except Esc above)
  if (isInput || isModalOpen) return;

  // Ctrl+N or Cmd+N — New order
  if ((e.ctrlKey || e.metaKey) && e.key === 'n') {
    e.preventDefault();
    window.fabAction();
    return;
  }

  // Ctrl+K or Cmd+K — Focus search
  if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
    e.preventDefault();
    const searchEl = document.getElementById('orderSearch') ||
                     document.getElementById('invSearch') ||
                     document.getElementById('productSearch') ||
                     document.getElementById('custSearch') ||
                     document.getElementById('partnerSearch') ||
                     document.getElementById('custStatsSearch') ||
                     document.querySelector('.search-input');
    if (searchEl) { searchEl.focus(); searchEl.select(); }
    return;
  }

  // Number keys 1-9 — Quick navigation
  if (!e.ctrlKey && !e.metaKey && !e.altKey) {
    const pages = { '1': 'dashboard', '2': 'orders', '3': 'inventory', '4': 'products', '5': 'customers', '6': 'partners', '7': 'settings' };
    if (pages[e.key]) { navigateTo(pages[e.key]); e.preventDefault(); }
  }
});
