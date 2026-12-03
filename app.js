// تطبيق طباعة فواتير على طابعات POS الحرارية (58/80 مم)
// كل البيانات بتنحفظ بالمتصفح (localStorage): الشركات، منتجات كل شركة، والفاتورة الحالية.

const STORAGE = {
  data: 'pos.v2',
  draft: 'pos.draft',
};

const defaultCompany = {
  name: '', phone: '', address: '', taxId: '', cashier: '',
  footer: 'شكراً لزيارتكم!',
  logo: '',
  paper: '80', fontSize: '12',
  currency: '$', taxRate: '0', rate: '', currency2: 'ل.ل',
  template: 'classic', // classic: عربي، receipt: إنكليزي بشكل فاتورة الصيدلية
  pricesIncludeTax: 'no', // yes: الأسعار شاملة الضريبة (TTC)
  roundTo: '0', // تدوير الإجمالي لتحت، والفرق بينحسب خصم
  vatNote: '*Product is subject to VAT',
  lastNumber: 0,
  products: [], // [{ name, price, vat }]
};

const storageOk = checkStorage();
let data = loadData();
let invoice = load(STORAGE.draft, null) || newInvoice();

function checkStorage() {
  try {
    const k = 'pos.test';
    localStorage.setItem(k, '1');
    const ok = localStorage.getItem(k) === '1';
    localStorage.removeItem(k);
    return ok;
  } catch {
    return false;
  }
}

function load(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    console.warn('تعذر الحفظ', e);
    return false;
  }
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// بيقرا البيانات، وبينقل بيانات النسخة القديمة (محل واحد) اذا موجودة
function loadData() {
  const saved = load(STORAGE.data, null);
  if (saved && saved.companies && Object.keys(saved.companies).length) {
    for (const id of Object.keys(saved.companies)) {
      saved.companies[id] = { ...defaultCompany, ...saved.companies[id] };
    }
    if (!saved.companies[saved.activeId]) saved.activeId = Object.keys(saved.companies)[0];
    return saved;
  }
  const oldStore = load('pos.store', {});
  const oldProducts = load('pos.products', {});
  const id = uid();
  return {
    activeId: id,
    companies: {
      [id]: {
        ...defaultCompany,
        ...oldStore,
        lastNumber: parseInt(load('pos.lastNumber', 0), 10) || 0,
        products: Object.entries(oldProducts).map(([name, price]) => ({ name, price })),
      },
    },
  };
}

function company() {
  return data.companies[data.activeId];
}

let statusTimer;
function persist() {
  const ok = save(STORAGE.data, data);
  const el = document.getElementById('save-status');
  if (!el) return;
  el.textContent = ok ? '✓ تم الحفظ' : '';
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { el.textContent = ''; }, 1500);
}

function nowLocal() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

function newInvoice() {
  const next = (parseInt(company().lastNumber, 10) || 0) + 1;
  return {
    number: String(next).padStart(5, '0'),
    date: nowLocal(),
    customer: '', customerPhone: '',
    payment: 'نقداً', paid: '',
    discount: '0', discountType: 'amount',
    notes: '',
    items: [newItem()],
  };
}

function newItem(fields = {}) {
  return { name: '', qty: 1, price: '', disc: '', vat: true, ...fields };
}

const isVat = (it) => it.vat !== false;
const lineTotal = (it) => num(it.qty) * num(it.price) - num(it.disc);

const num = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};

const fmt = (n) => num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtInt = (n) => Math.round(num(n)).toLocaleString('en-US');
// بلا فواصل عشرية اذا الرقم صحيح (متل أسعار الليرة)
const fmtShort = (n) => num(n).toLocaleString('en-US', { maximumFractionDigits: 2 });

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// زر حذف بكبستين بدل confirm(): أول كبسة بتسأل "متأكد؟"، التانية بتنفذ
function armButton(btn, label, action) {
  if (btn.dataset.armed) {
    clearTimeout(Number(btn.dataset.armed));
    delete btn.dataset.armed;
    btn.classList.remove('armed');
    btn.textContent = btn.dataset.label;
    action();
    return;
  }
  btn.dataset.label = btn.textContent;
  btn.textContent = label;
  btn.classList.add('armed');
  btn.dataset.armed = String(setTimeout(() => {
    delete btn.dataset.armed;
    btn.classList.remove('armed');
    btn.textContent = btn.dataset.label;
  }, 3000));
}

// الخصم (العام + التدوير) بيتوزع عالأصناف بالنسبة، والضريبة بتنحسب بس عالأصناف الخاضعة إلها
function totals() {
  const store = company();
  const rate = num(store.taxRate);
  const inclusive = store.pricesIncludeTax === 'yes';
  const roundTo = num(store.roundTo);
  const subtotal = invoice.items.reduce((s, it) => s + lineTotal(it), 0);
  const taxable = invoice.items.filter(isVat).reduce((s, it) => s + lineTotal(it), 0);
  const qty = invoice.items.reduce((s, it) => s + (it.name.trim() || num(it.price) ? num(it.qty) : 0), 0);

  let discount = invoice.discountType === 'percent'
    ? subtotal * num(invoice.discount) / 100
    : num(invoice.discount);
  discount = Math.min(discount, Math.max(0, subtotal));

  // k: نسبة الضريبة من الصافي (بعد الخصم)
  const share = subtotal > 0 ? taxable / subtotal : 0;
  const k = inclusive ? share * rate / (100 + rate) : share * rate / 100;

  let net = subtotal - discount;
  let total = inclusive ? net : net * (1 + k);
  // التدوير بس اذا الإجمالي أكبر من رقم التدوير، حتى ما يصفّر فاتورة صغيرة (متل 47$ مع تدوير 10,000)
  if (roundTo > 0 && total >= roundTo) {
    const rounded = Math.floor(total / roundTo) * roundTo;
    // فرق التدوير بينزاد عالخصم، قبل الضريبة
    discount += inclusive ? total - rounded : (total - rounded) / (1 + k);
    net = subtotal - discount;
    total = rounded;
  }
  const tax = net * k;

  const paid = num(invoice.paid);
  const change = paid > 0 ? paid - total : 0;
  return { subtotal, discount, tax, total, paid, change, qty, inclusive, hasVatItems: taxable > 0 && rate > 0 };
}

// ===== الشركات =====

function renderCompanySelect() {
  const sel = document.getElementById('company-select');
  sel.innerHTML = Object.entries(data.companies)
    .map(([id, c]) => `<option value="${id}">${escapeHtml(c.name || 'شركة بلا اسم')}</option>`)
    .join('');
  sel.value = data.activeId;
}

function switchCompany(id) {
  data.activeId = id;
  persist();
  fillStoreFields();
  renderCompanySelect();
  renderCatalog();
  // رقم الفاتورة بيتبع عداد الشركة الجديدة
  invoice.number = newInvoice().number;
  saveDraft();
  fillInvoiceFields();
  render();
}

function addCompany() {
  const id = uid();
  const current = company();
  // الشركة الجديدة بتاخد إعدادات الطباعة من الحالية
  data.companies[id] = {
    ...defaultCompany,
    paper: current.paper, fontSize: current.fontSize,
    currency: current.currency, currency2: current.currency2, rate: current.rate,
    products: [],
  };
  switchCompany(id);
  const card = document.getElementById('store-card');
  card.open = true;
  card.querySelector('[data-store="name"]').focus();
}

function deleteCompany() {
  const ids = Object.keys(data.companies);
  if (ids.length === 1) {
    data.companies[data.activeId] = { ...defaultCompany, products: [] };
    switchCompany(data.activeId);
    return;
  }
  delete data.companies[data.activeId];
  switchCompany(Object.keys(data.companies)[0]);
}

// ===== الفورم =====

function fillStoreFields() {
  const c = company();
  document.querySelectorAll('[data-store]').forEach((el) => {
    el.value = c[el.dataset.store] ?? '';
  });
}

function bindFields() {
  document.querySelectorAll('[data-store]').forEach((el) => {
    const key = el.dataset.store;
    el.addEventListener('input', () => {
      company()[key] = el.value;
      persist();
      if (key === 'name') renderCompanySelect();
      render();
    });
  });
  fillStoreFields();

  document.querySelectorAll('[data-inv]').forEach((el) => {
    const key = el.dataset.inv;
    el.addEventListener('input', () => {
      invoice[key] = el.value;
      saveDraft();
      render();
    });
  });
  fillInvoiceFields();

  document.getElementById('company-select').addEventListener('change', (e) => switchCompany(e.target.value));
  document.getElementById('btn-company-add').addEventListener('click', addCompany);
  document.getElementById('btn-company-del').addEventListener('click', (e) =>
    armButton(e.currentTarget, 'متأكد؟ كبوس كمان', deleteCompany));

  document.getElementById('logo-input').addEventListener('change', onLogo);
  document.getElementById('logo-remove').addEventListener('click', () => {
    company().logo = '';
    persist();
    document.getElementById('logo-input').value = '';
    render();
  });

  document.getElementById('catalog-form').addEventListener('submit', onCatalogSubmit);
  document.getElementById('catalog-search').addEventListener('input', renderCatalog);
  document.getElementById('btn-export').addEventListener('click', exportBackup);
  document.getElementById('import-input').addEventListener('change', importBackup);

  // اذا ما في اسم شركة، افتح قسم معلومات الشركة
  if (!company().name) document.getElementById('store-card').open = true;
}

function fillInvoiceFields() {
  document.querySelectorAll('[data-inv]').forEach((el) => {
    el.value = invoice[el.dataset.inv] ?? '';
  });
}

function saveDraft() {
  save(STORAGE.draft, invoice);
}

// تصغير اللوغو قبل الحفظ حتى ما يكبر حجم التخزين
function onLogo(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const maxW = 400;
      const scale = Math.min(1, maxW / img.width);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      company().logo = canvas.toDataURL('image/png');
      persist();
      render();
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

// ===== المنتجات المحفوظة =====

function findProduct(name) {
  const key = name.trim().toLowerCase();
  return company().products.find((p) => p.name.trim().toLowerCase() === key);
}

function upsertProduct(name, price, vat = true) {
  name = name.trim();
  if (!name) return;
  const existing = findProduct(name);
  if (existing) Object.assign(existing, { price: num(price), vat });
  else company().products.push({ name, price: num(price), vat });
  company().products.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}

function onCatalogSubmit(e) {
  e.preventDefault();
  const nameEl = document.getElementById('catalog-name');
  const priceEl = document.getElementById('catalog-price');
  upsertProduct(nameEl.value, priceEl.value, document.getElementById('catalog-vat').checked);
  persist();
  nameEl.value = '';
  priceEl.value = '';
  nameEl.focus();
  renderCatalog();
}

function renderCatalog() {
  const products = company().products;
  const q = document.getElementById('catalog-search').value.trim().toLowerCase();
  const list = document.getElementById('catalog-list');
  const cur = escapeHtml(company().currency);
  list.innerHTML = '';
  products
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => !q || p.name.toLowerCase().includes(q))
    .forEach(({ p, i }) => {
      const li = document.createElement('li');
      li.innerHTML = `
        <button type="button" class="pick"><span>${p.vat !== false ? '*' : ''}${escapeHtml(p.name)}</span><span class="price">${fmt(p.price)} ${cur}</span></button>
        <button type="button" class="del" title="حذف">✕</button>`;
      li.querySelector('.pick').addEventListener('click', () => addToInvoice(p));
      li.querySelector('.del').addEventListener('click', (e) =>
        armButton(e.currentTarget, 'حذف؟', () => {
          products.splice(i, 1);
          persist();
          renderCatalog();
        }));
      list.appendChild(li);
    });

  document.getElementById('catalog-count').textContent = products.length ? `(${products.length})` : '';
  document.getElementById('products-list').innerHTML = products
    .map((p) => `<option value="${escapeHtml(p.name)}">`)
    .join('');
}

function addToInvoice(p) {
  const same = invoice.items.find((it) => it.name.trim() === p.name);
  if (same) {
    same.qty = num(same.qty) + 1;
  } else {
    const empty = invoice.items.find((it) => !it.name.trim() && !num(it.price));
    const fields = { name: p.name, qty: 1, price: p.price, vat: p.vat !== false };
    if (empty) Object.assign(empty, fields);
    else invoice.items.push(newItem(fields));
  }
  saveDraft();
  renderItems();
  render();
}

function rememberProducts() {
  invoice.items.forEach((it) => {
    if (it.name.trim() && num(it.price) > 0) upsertProduct(it.name, it.price, isVat(it));
  });
  persist();
  renderCatalog();
}

// ===== منتجات الفاتورة =====

function renderItems() {
  const body = document.getElementById('items-body');
  body.innerHTML = '';
  invoice.items.forEach((it, i) => {
    const row = document.createElement('div');
    row.className = 'item-row';
    row.innerHTML = `
      <input list="products-list" data-f="name" placeholder="اسم المنتج" aria-label="اسم المنتج">
      <input type="number" inputmode="decimal" min="0" step="any" data-f="qty" placeholder="الكمية" aria-label="الكمية">
      <input type="number" inputmode="decimal" min="0" step="any" data-f="price" placeholder="السعر" aria-label="السعر">
      <input type="number" inputmode="decimal" min="0" step="any" data-f="disc" placeholder="حسم" aria-label="حسم على الصنف">
      <label class="vat-toggle" title="خاضع للضريبة"><input type="checkbox" data-f="vat"> VAT</label>
      <span class="line-total"></span>
      <button type="button" class="del" title="حذف">✕</button>`;
    row.querySelectorAll('[data-f]').forEach((el) => {
      const f = el.dataset.f;
      if (el.type === 'checkbox') el.checked = isVat(it);
      else el.value = it[f] ?? '';
      el.addEventListener('input', () => {
        it[f] = el.type === 'checkbox' ? el.checked : el.value;
        // تعبئة السعر تلقائياً من المنتجات المحفوظة
        if (f === 'name') {
          const p = findProduct(el.value);
          if (p && !num(it.price)) {
            it.price = p.price;
            it.vat = p.vat !== false;
            row.querySelector('[data-f="price"]').value = it.price;
            row.querySelector('[data-f="vat"]').checked = it.vat;
          }
        }
        updateLineTotal(row, it);
        saveDraft();
        render();
      });
      el.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && i === invoice.items.length - 1) {
          ev.preventDefault();
          addItem();
        }
      });
    });
    row.querySelector('.del').addEventListener('click', () => {
      invoice.items.splice(i, 1);
      if (!invoice.items.length) invoice.items.push(newItem());
      saveDraft();
      renderItems();
      render();
    });
    updateLineTotal(row, it);
    body.appendChild(row);
  });
}

function updateLineTotal(row, it) {
  row.querySelector('.line-total').textContent = fmt(lineTotal(it));
}

function addItem() {
  invoice.items.push(newItem());
  saveDraft();
  renderItems();
  const inputs = document.querySelectorAll('#items-body [data-f="name"]');
  inputs[inputs.length - 1].focus();
}

// ===== الفاتورة =====

function receiptHtml() {
  return company().template === 'receipt' ? receiptEnglish() : receiptArabic();
}

function receiptItems() {
  return invoice.items.filter((it) => it.name.trim() || num(it.price));
}

function receiptArabic() {
  const store = company();
  const t = totals();
  const cur = escapeHtml(store.currency);
  const money = (n) => `${fmt(n)} ${cur}`;
  const date = invoice.date ? new Date(invoice.date) : new Date();
  const dateStr = date.toLocaleDateString('en-GB') + ' ' +
    date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const items = receiptItems();
  const showDisc = items.some((it) => num(it.disc));
  const star = (it) => (t.hasVatItems && isVat(it) ? '*' : '');

  const rows = items.map((it) => `
    <tr>
      <td>${star(it)}${escapeHtml(it.name)}</td>
      <td class="num">${escapeHtml(it.qty)}</td>
      <td class="num">${fmtShort(it.price)}</td>
      ${showDisc ? `<td class="num">${fmtShort(it.disc)}</td>` : ''}
      <td class="num">${fmtShort(lineTotal(it))}</td>
    </tr>`).join('');

  const line = (label, value, cls = '') =>
    `<div class="row ${cls}"><span>${label}</span><span>${value}</span></div>`;

  const rate = num(store.rate);

  return `
    ${store.logo ? `<img class="logo" src="${store.logo}" alt="">` : ''}
    <div class="center">
      ${store.name ? `<div class="store-name">${escapeHtml(store.name)}</div>` : ''}
      ${store.address ? `<div>${escapeHtml(store.address)}</div>` : ''}
      ${store.phone ? `<div>هاتف: <bdi dir="ltr">${escapeHtml(store.phone)}</bdi></div>` : ''}
      ${store.taxId ? `<div>الرقم الضريبي: ${escapeHtml(store.taxId)}</div>` : ''}
    </div>
    <hr class="sep">
    ${line('فاتورة رقم:', escapeHtml(invoice.number))}
    ${line('التاريخ:', dateStr)}
    ${store.cashier ? line('الكاشير:', escapeHtml(store.cashier)) : ''}
    ${invoice.customer ? line('الزبون:', escapeHtml(invoice.customer)) : ''}
    ${invoice.customerPhone ? line('هاتف الزبون:', `<bdi dir="ltr">${escapeHtml(invoice.customerPhone)}</bdi>`) : ''}
    <hr class="sep">
    <table>
      <thead><tr><th>الصنف</th><th class="num">كمية</th><th class="num">سعر</th>${showDisc ? '<th class="num">حسم</th>' : ''}<th class="num">مجموع</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <hr class="sep">
    ${line(`المجموع (${fmtShort(t.qty)} قطعة):`, money(t.subtotal))}
    ${t.discount ? line('الخصم:', '- ' + money(t.discount)) : ''}
    ${t.tax ? line(`الضريبة (${escapeHtml(store.taxRate)}%)${t.inclusive ? ' ضمناً' : ''}:`, money(t.tax)) : ''}
    ${line('الإجمالي:', money(t.total), 'total')}
    ${rate ? line('', `<bdi>${fmtInt(t.total * rate)} ${escapeHtml(store.currency2)}</bdi>`, 'muted') : ''}
    ${t.hasVatItems && store.vatNote ? `<div class="muted">${escapeHtml(store.vatNote)}</div>` : ''}
    <hr class="sep">
    ${line('طريقة الدفع:', escapeHtml(invoice.payment))}
    ${t.paid ? line('المدفوع:', money(t.paid)) : ''}
    ${t.paid ? line(t.change >= 0 ? 'الباقي:' : 'المتبقي عليه:', money(Math.abs(t.change))) : ''}
    ${invoice.notes ? `<hr class="sep"><div>${escapeHtml(invoice.notes)}</div>` : ''}
    ${store.footer ? `<hr class="sep"><div class="center">${escapeHtml(store.footer).replace(/\n/g, '<br>')}</div>` : ''}
  `;
}

// الشكل الإنكليزي: لوغو عالشمال ومعلومات الشركة جنبو، وأعمدة Description / Qty / U.Price / Disc / Total
function receiptEnglish() {
  const store = company();
  const t = totals();
  const date = invoice.date ? new Date(invoice.date) : new Date();
  const dateStr = date.toLocaleDateString('en-GB') + ' ' +
    date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' }).replace(' ', '');
  const star = (it) => (t.hasVatItems && isVat(it) ? '*' : '');
  const rate = num(store.rate);

  const rows = receiptItems().map((it) => `
    <tr>
      <td class="desc">${star(it)}${escapeHtml(it.name)}</td>
      <td class="num">${fmtShort(it.qty)}</td>
      <td class="num">${fmtShort(it.price)}</td>
      <td class="num">${fmtShort(it.disc)}</td>
      <td class="num">${fmtShort(lineTotal(it))}</td>
    </tr>`).join('');

  const sum = (label, value) => `<tr><td>${label}</td><td class="num">${value}</td></tr>`;

  return `
    <div class="en">
      <div class="head${store.logo ? '' : ' no-logo'}">
        ${store.logo ? `<img class="head-logo" src="${store.logo}" alt="">` : ''}
        <div class="head-info">
          ${store.name ? `<div class="store-name">${escapeHtml(store.name)}</div>` : ''}
          ${store.address ? `<div>${escapeHtml(store.address)}</div>` : ''}
          ${store.phone ? `<div>Tel. : ${escapeHtml(store.phone)}</div>` : ''}
          ${store.taxId ? `<div>Vat# ${escapeHtml(store.taxId)}</div>` : ''}
        </div>
      </div>
      ${invoice.customer ? `<div>${escapeHtml(invoice.customer)}</div>` : ''}
      ${invoice.customerPhone ? `<div>Tel. : ${escapeHtml(invoice.customerPhone)}</div>` : ''}
      ${store.cashier ? `<div>Served by: ${escapeHtml(store.cashier)}</div>` : ''}
      <div class="row"><span>No&nbsp;&nbsp;${escapeHtml(invoice.number)}</span><span>${dateStr}</span></div>
      <table class="items-table">
        <thead><tr><th>Description</th><th class="num">Qty</th><th class="num">U.Price</th><th class="num">Disc</th><th class="num">Total</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="totals">
        <div class="total-qty">Total Qty:&nbsp;&nbsp;${fmtShort(t.qty)}</div>
        <table>
          ${sum('Total', fmt(t.subtotal))}
          ${t.discount ? sum('Discount', fmt(t.discount)) : ''}
          ${t.tax ? sum(`VAT ${escapeHtml(store.taxRate)}%`, fmt(t.tax)) : ''}
        </table>
      </div>
      <div class="net"><span>${t.inclusive ? 'NET TTC' : 'NET'}</span><span>${fmt(t.total)} ${escapeHtml(store.currency)}</span></div>
      ${rate ? `<div class="row muted"><span></span><span>${fmtInt(t.total * rate)} ${escapeHtml(store.currency2)}</span></div>` : ''}
      ${t.paid ? `<div class="row"><span>Paid</span><span>${fmt(t.paid)}</span></div>
        <div class="row"><span>${t.change >= 0 ? 'Change' : 'Balance due'}</span><span>${fmt(Math.abs(t.change))}</span></div>` : ''}
      ${t.hasVatItems && store.vatNote ? `<div>${escapeHtml(store.vatNote)}</div>` : ''}
      ${invoice.notes ? `<div>${escapeHtml(invoice.notes)}</div>` : ''}
      ${store.footer ? `<div class="stars"></div><div class="center">${escapeHtml(store.footer).replace(/\n/g, '<br>')}</div><div class="stars"></div>` : ''}
    </div>
  `;
}

function render() {
  const store = company();
  const html = receiptHtml();
  // عرض الطباعة الفعلي: رول 80 مم بيطبع 72 مم، ورول 58 مم بيطبع 48 مم
  const width = store.paper === '58' ? '48mm' : '72mm';
  const fontSize = `${store.fontSize}px`;

  for (const id of ['receipt', 'print-area']) {
    const el = document.getElementById(id);
    el.innerHTML = html;
    el.dir = store.template === 'receipt' ? 'ltr' : 'rtl';
    el.style.setProperty('--w', width);
    el.style.fontSize = fontSize;
  }

  // حجم الصفحة حسب عرض الورق، والطول تلقائي (رول)
  document.getElementById('page-size').textContent =
    `@page { size: ${width} auto; margin: 0; }`;

  const thumb = document.getElementById('logo-thumb');
  if (store.logo) thumb.src = store.logo; else thumb.removeAttribute('src');
}

// ===== النسخة الاحتياطية =====

function exportBackup() {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `pos-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function importBackup(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      if (!parsed.companies || !Object.keys(parsed.companies).length) throw new Error('bad file');
      save(STORAGE.data, parsed);
      data = loadData();
      switchCompany(data.activeId);
      const el = document.getElementById('save-status');
      el.textContent = '✓ رجعت النسخة الاحتياطية';
    } catch {
      document.getElementById('save-status').textContent = '✕ الملف مش نسخة احتياطية صحيحة';
    }
    e.target.value = '';
  };
  reader.readAsText(file);
}

// ===== الأزرار =====

function printInvoice() {
  rememberProducts();
  const n = parseInt(invoice.number, 10);
  if (Number.isFinite(n) && n > (parseInt(company().lastNumber, 10) || 0)) {
    company().lastNumber = n;
    persist();
  }
  render();
  window.print();
}

function startNew() {
  invoice = newInvoice();
  saveDraft();
  fillInvoiceFields();
  renderItems();
  render();
}

document.getElementById('btn-print').addEventListener('click', printInvoice);
document.getElementById('btn-new').addEventListener('click', (e) =>
  armButton(e.currentTarget, 'متأكد؟ كبوس كمان', startNew));
document.getElementById('btn-add').addEventListener('click', addItem);
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'p') {
    e.preventDefault();
    printInvoice();
  }
});

document.getElementById('storage-warning').hidden = storageOk;
bindFields();
renderCompanySelect();
renderCatalog();
renderItems();
render();
