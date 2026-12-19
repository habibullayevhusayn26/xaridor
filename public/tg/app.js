"use strict";
/* Xaridor Telegram Mini App — xarid qilish uchun (admin va sotuvchi ham oddiy xaridor sifatida kiradi).
   Kirish: Telegram initData → /api/tg/session (server imzoni tekshiradi) → sayt tokeni.
   Mahsulot, qidiruv, buyurtma — saytning mavjud API lari orqali. */
const tg = window.Telegram?.WebApp;
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtNum = n => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
const fmt = n => `${fmtNum(n)} so'm`;
// Kartadagi narx: raqam katta, «so'm» kichik; raqam uzun bo'lsa shrift kichrayadi (2 ustunli tor kartaga sig'ishi uchun)
const priceHtml = n => { const num = fmtNum(n); return `<span class="price${num.length > 9 ? " p-sm" : num.length > 7 ? " p-md" : ""}">${num}<small> so'm</small></span>`; };
const MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"];
function fmtDate(value, withTime) {
  const d = new Date(value);
  const time = withTime ? `, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : "";
  return `${d.getDate()}-${MONTHS[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ` ${d.getFullYear()}` : ""}${time}`;
}
const STATUSES = ["Qabul qilindi", "Yig'ilmoqda", "Yo'lda", "Yetkazildi", "Bekor qilindi"];

// Sayt ikonlari (icons.js) + Mini App uchun qo'shimcha ikonlar, bir xil uslubda
Object.assign(ICONS, {
  bag: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  grid: '<rect width="7" height="7" x="3" y="3" rx="1.5"/><rect width="7" height="7" x="14" y="3" rx="1.5"/><rect width="7" height="7" x="14" y="14" rx="1.5"/><rect width="7" height="7" x="3" y="14" rx="1.5"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  minus: '<path d="M5 12h14"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  pin: '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
  locate: '<path d="M2 12h3M19 12h3M12 2v3M12 19v3"/><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="3"/>',
  receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M16 8h-6M16 12H8M13 16H8"/>',
  tag: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r="1" fill="currentColor"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>',
  card: '<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M2 10h20"/>',
  chat: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>'
});

const state = {
  token: null, user: null, linked: false, config: { pays: ["Naqd", "Karta", "Muddatli"], freeShip: 200000, ship: 15000 },
  products: [], categories: [], slides: [], orders: null,
  cart: loadCart(), tab: "home", category: "all", stack: [], query: "", searchResults: null,
  checkout: { pay: "Naqd", promo: null, lat: null, lng: null, city: "Farg'ona" }
};

/* ---------- yordamchilar ---------- */
function haptic(kind = "light") {
  try {
    if (["success", "error", "warning"].includes(kind)) tg?.HapticFeedback?.notificationOccurred(kind);
    else if (kind === "select") tg?.HapticFeedback?.selectionChanged();
    else tg?.HapticFeedback?.impactOccurred(kind);
  } catch {}
}
let toastTimer = null;
function toast(message, kind) {
  const el = $("#toast");
  el.textContent = message;
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add("show"));
  if (kind) haptic(kind);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.classList.remove("show"); setTimeout(() => { el.hidden = true; }, 500); }, 2600);
}
async function api(path, options = {}) {
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
      ...options.headers
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || "Xatolik yuz berdi. Qayta urinib ko'ring.");
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}
function loadCart() {
  try {
    const raw = JSON.parse(localStorage.getItem("xaridor-tg-cart") || "{}");
    return new Map(Object.entries(raw).map(([id, q]) => [Number(id), Math.max(1, Math.min(99, Number(q) || 1))]));
  } catch { return new Map(); }
}
function saveCart() {
  localStorage.setItem("xaridor-tg-cart", JSON.stringify(Object.fromEntries(state.cart)));
  renderTabbar();
}
const cartCount = () => [...state.cart.values()].reduce((sum, q) => sum + q, 0);
const productById = id => state.products.find(product => product.id === Number(id));
const discountOf = p => p.old > p.price ? Math.round((1 - p.price / p.old) * 100) : 0;
const categoryName = id => state.categories.find(category => category.id === id)?.name || "";

function thumb(p, size = 54) {
  const tint = p.color || "linear-gradient(150deg,#F7B7C8,#B3123C)";
  return `<div class="thumb" style="background:${esc(tint)}">
    ${p.image ? `<img src="${esc(p.image)}" alt="" loading="lazy" decoding="async">` : ic(p.icon || "package", size)}
    ${discountOf(p) ? `<span class="off">−${discountOf(p)}%</span>` : ""}
    ${p.stock <= 0 ? `<span class="out">Tugagan</span>` : ""}
  </div>`;
}

/* ---------- tab bar ---------- */
const TABS = [
  { id: "home", label: "Do'kon", icon: "home" },
  { id: "search", label: "Qidiruv", icon: "search" },
  { id: "cart", label: "Savat", icon: "bag" },
  { id: "orders", label: "Buyurtmalar", icon: "receipt" }
];
function renderTabbar() {
  const bar = $("#tabbar");
  const index = TABS.findIndex(tab => tab.id === state.tab);
  const count = cartCount();
  bar.innerHTML = `<span class="pill" style="width:calc((100% - 12px) / 4);transform:translateX(${index * 100}%)"></span>` +
    TABS.map(tab => `<button class="tab tap ${tab.id === state.tab ? "on" : ""}" data-tab="${tab.id}" aria-label="${tab.label}">
      ${ic(tab.icon, 24)}<span>${tab.label}</span>
      ${tab.id === "cart" && count ? `<span class="dot">${count > 99 ? "99+" : count}</span>` : ""}
    </button>`).join("");
  bar.hidden = false;
  $$("[data-tab]", bar).forEach(button => button.onclick = () => switchTab(button.dataset.tab));
}
function switchTab(id) {
  if (state.stack.length) closeAllPages();
  if (state.tab === id) { $("#view").scrollTo({ top: 0, behavior: "smooth" }); return; }
  state.tab = id;
  haptic("select");
  renderTabbar();
  renderTab();
}
function renderTab() {
  const view = $("#view");
  view.scrollTop = 0;
  ({ home: renderHome, search: renderSearch, cart: renderCart, orders: renderOrders })[state.tab]();
  view.onscroll = () => $(".compact-bar", view)?.classList.toggle("show", view.scrollTop > 46);
}
const compactBar = title => `<div class="compact-bar glass">${esc(title)}</div>`;

/* ---------- sahifalar steki (iOS push) ---------- */
function pushPage(render, options = {}) {
  const page = document.createElement("section");
  page.className = `page${options.noTabbar ? " no-tabbar" : ""}`;
  $("#stack").append(page);
  state.stack.push({ page, render, options });
  render(page);
  requestAnimationFrame(() => requestAnimationFrame(() => page.classList.add("in")));
  $("#view").classList.add("behind");
  if (options.noTabbar) $("#tabbar").classList.add("away");
  tg?.BackButton?.show();
  haptic("light");
}
function popPage() {
  const top = state.stack.pop();
  if (!top) return;
  top.page.classList.remove("in");
  top.dock?.classList.remove("in");
  setTimeout(() => { top.page.remove(); top.dock?.remove(); }, 480);
  const next = state.stack[state.stack.length - 1];
  if (!next) {
    $("#view").classList.remove("behind");
    tg?.BackButton?.hide();
    renderTab();
  } else next.render(next.page);
  if (!next?.options.noTabbar) $("#tabbar").classList.remove("away");
}
function closeAllPages() {
  while (state.stack.length) {
    const top = state.stack.pop();
    top.page.remove();
    top.dock?.remove();
  }
  $("#view").classList.remove("behind");
  $("#tabbar").classList.remove("away");
  tg?.BackButton?.hide();
}
function pageDock(html) {
  const top = state.stack[state.stack.length - 1];
  top.dock?.remove();
  const dock = document.createElement("div");
  dock.className = "dock glass";
  dock.innerHTML = html;
  document.body.append(dock);
  top.dock = dock;
  requestAnimationFrame(() => requestAnimationFrame(() => dock.classList.add("in")));
  return dock;
}

/* ---------- Do'kon (bosh sahifa) ---------- */
function productCard(p) {
  const inCart = state.cart.has(p.id);
  return `<article class="card glass tap fade-in" data-open="${p.id}">
    ${thumb(p)}
    <div class="name">${esc(p.name)}</div>
    <div class="bottom">
      <div>${p.old > p.price ? `<div class="old">${fmt(p.old)}</div>` : ""}${priceHtml(p.price)}</div>
      <button class="add tap ${inCart ? "in-cart" : ""}" data-add="${p.id}" aria-label="Savatga qo'shish" ${p.stock <= 0 ? "disabled" : ""}>
        ${ic(inCart ? "check" : "plus", 18)}
      </button>
    </div>
  </article>`;
}
function bindCards(root) {
  $$("[data-open]", root).forEach(card => card.onclick = event => {
    if (event.target.closest("[data-add]")) return;
    openProduct(Number(card.dataset.open));
  });
  $$("[data-add]", root).forEach(button => button.onclick = event => {
    event.stopPropagation();
    const id = Number(button.dataset.add);
    if (state.cart.has(id)) { switchTab("cart"); return; }
    addToCart(id, 1);
    button.classList.add("in-cart");
    button.innerHTML = ic("check", 18);
  });
}
function addToCart(id, q) {
  const product = productById(id);
  if (!product || product.stock <= 0) return toast("Bu mahsulot hozircha tugagan", "error");
  const next = Math.min(99, product.stock, (state.cart.get(id) || 0) + q);
  state.cart.set(id, next);
  saveCart();
  toast("Savatga qo'shildi", "success");
}
// Bosh sahifada mahsulotlar har ochilishda boshqa tartibda; ilova ichida bo'lim almashganda tartib barqaror
const mixRank = new Map();
const randomRank = id => { if (!mixRank.has(id)) mixRank.set(id, Math.random()); return mixRank.get(id); };
// Katta katalogda bosh sahifa bo'laklab chiziladi; bo'lim almashganda yana boshidan
const HOME_PAGE = 30;
let homeLimit = HOME_PAGE;
function renderHome() {
  const view = $("#view");
  const name = state.user?.name?.split(" ")[0] || tg?.initDataUnsafe?.user?.first_name || "";
  const photo = tg?.initDataUnsafe?.user?.photo_url;
  const list = state.products
    .filter(p => state.category === "all" || p.cat === state.category)
    .sort((a, b) => (b.stock > 0) - (a.stock > 0) || randomRank(a.id) - randomRank(b.id));
  view.innerHTML = compactBar("Xaridor") + `
    <header class="head">
      <div><span class="kicker">${name ? `Salom, ${esc(name)}` : "Onlayn bozor"}</span><h1>Xaridor</h1></div>
      <div class="avatar">${photo ? `<img src="${esc(photo)}" alt="">` : esc((name || "X")[0].toUpperCase())}</div>
    </header>
    <button class="search glass tap" id="goSearch">${ic("search", 18)}<span>Mahsulot qidirish</span></button>
    ${state.slides.length ? `<div class="slides">${state.slides.map(slide => `
      <div class="slide tap" data-slide-cat="${esc(slide.category || "")}" style="background:${esc(slide.bg)}">
        ${slide.image ? `<img src="${esc(slide.image)}" alt="" loading="lazy">` : `<span class="art">${ic(slide.icon || "sparkles", 64)}</span>`}
        <div class="cap"><b>${esc(slide.title)}</b><span>${esc(slide.description || "")}</span></div>
      </div>`).join("")}</div>` : ""}
    <div class="promo-strip glass">
      <span class="badge">${ic("truck", 22)}</span>
      <div><b>1 kunda yetkazamiz</b><span>${fmt(state.config.freeShip)}dan yuqori buyurtma — bepul</span></div>
    </div>
    <div class="chips">
      <button class="chip glass tap ${state.category === "all" ? "on" : ""}" data-cat="all">${ic("grid", 17)}Hammasi</button>
      ${state.categories.filter(c => state.products.some(p => p.cat === c.id)).map(c =>
        `<button class="chip glass tap ${state.category === c.id ? "on" : ""}" data-cat="${esc(c.id)}">${ic(c.icon, 17)}${esc(c.name)}</button>`).join("")}
    </div>
    <div class="section-title"><h2>${state.category === "all" ? "Barcha mahsulotlar" : esc(categoryName(state.category))}</h2><span>${list.length} ta</span></div>
    ${list.length ? `<div class="grid">${list.slice(0, homeLimit).map(productCard).join("")}</div>${list.length > homeLimit
      ? `<button class="home-more glass tap" id="homeMore">Yana ko'rsatish <span>${list.length - homeLimit} ta qoldi</span></button>` : ""}`
      : state.products.length ? `<div class="empty"><p>Bu bo'limda hozircha mahsulot yo'q.</p></div>`
      : `<div class="grid">${Array.from({ length: 6 }, () => `<div class="skeleton" style="height:236px"></div>`).join("")}</div>`}`;
  $("#goSearch").onclick = () => switchTab("search");
  const more = $("#homeMore", view);
  if (more) more.onclick = () => {
    const y = scrollY;
    homeLimit += HOME_PAGE;
    haptic("light");
    renderHome();
    scrollTo(0, y);
  };
  $$("[data-cat]", view).forEach(chip => chip.onclick = () => {
    state.category = chip.dataset.cat;
    homeLimit = HOME_PAGE;
    haptic("select");
    renderHome();
    $(".section-title", view)?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  $$("[data-slide-cat]", view).forEach(slide => slide.onclick = () => {
    if (!slide.dataset.slideCat) return;
    state.category = slide.dataset.slideCat;
    homeLimit = HOME_PAGE;
    haptic("light");
    renderHome();
  });
  bindCards(view);
}

/* ---------- Qidiruv ---------- */
let searchTimer = null, searchSeq = 0;
function renderSearch() {
  const view = $("#view");
  view.innerHTML = compactBar("Qidiruv") + `
    <header class="head"><div><span class="kicker">Katalog</span><h1>Qidiruv</h1></div></header>
    <label class="search glass">${ic("search", 18)}
      <input id="q" type="search" enterkeyhint="search" placeholder="Telefon, krossovka, choynak..." value="${esc(state.query)}" autocomplete="off">
      <button class="clear" id="clearQ" ${state.query ? "" : "hidden"} aria-label="Tozalash">${ic("x", 12)}</button>
    </label>
    <div id="results"></div>`;
  const input = $("#q");
  input.oninput = () => {
    state.query = input.value;
    $("#clearQ").hidden = !input.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, 320);
  };
  input.onkeydown = event => { if (event.key === "Enter") { input.blur(); runSearch(); } };
  $("#clearQ").onclick = event => { event.preventDefault(); state.query = ""; input.value = ""; state.searchResults = null; renderResults(); input.focus(); };
  renderResults();
  if (!state.query) setTimeout(() => input.focus(), 350);
}
async function runSearch() {
  const query = state.query.trim();
  if (query.length < 2) { state.searchResults = null; return renderResults(); }
  const seq = ++searchSeq;
  $("#results").innerHTML = `<div class="grid">${Array.from({ length: 4 }, () => `<div class="skeleton" style="height:236px"></div>`).join("")}</div>`;
  try {
    const data = await api(`/search?q=${encodeURIComponent(query)}`);
    if (seq !== searchSeq) return;
    state.searchResults = { query, corrected: data.correctedQuery, list: data.results };
  } catch (error) {
    if (seq !== searchSeq) return;
    state.searchResults = { query, list: [], error: error.message };
  }
  renderResults();
}
function renderResults() {
  const box = $("#results");
  if (!box) return;
  const result = state.searchResults;
  if (!result) {
    const popular = [...state.products].sort((a, b) => b.sold - a.sold).slice(0, 6);
    box.innerHTML = popular.length ? `<div class="section-title"><h2>Ko'p qidiriladi</h2></div><div class="grid">${popular.map(productCard).join("")}</div>` : "";
    return bindCards(box);
  }
  if (!result.list.length) {
    box.innerHTML = `<div class="empty fade-in"><div class="orb glass">${ic("search", 40)}</div>
      <h2>Hech narsa topilmadi</h2><p>${esc(result.error || `«${result.query}» bo'yicha mahsulot yo'q. Boshqa so'z bilan yozib ko'ring.`)}</p></div>`;
    return;
  }
  box.innerHTML = `<div class="section-title"><h2>Natijalar</h2><span>${result.list.length} ta</span></div>
    ${result.corrected ? `<p class="hint" style="margin:-6px 4px 12px">«${esc(result.corrected)}» bo'yicha ko'rsatildi</p>` : ""}
    <div class="grid">${result.list.map(productCard).join("")}</div>`;
  result.list.forEach(p => { if (!productById(p.id)) state.products.push(p); });
  bindCards(box);
}

/* ---------- Mahsulot sahifasi ---------- */
function openProduct(id) {
  const product = productById(id);
  if (!product) return toast("Mahsulot topilmadi", "error");
  pushPage(page => renderProduct(page, product), { noTabbar: true });
}
function renderProduct(page, p) {
  const discount = discountOf(p);
  let quantity = 1;
  page.innerHTML = `
    <div class="hero" style="background:${esc(p.color || "linear-gradient(150deg,#F7B7C8,#B3123C)")}">
      ${p.image ? `<img src="${esc(p.image)}" alt="">` : ic(p.icon || "package", 120)}
    </div>
    <div class="sheet glass fade-in">
      <div class="cat">${esc(categoryName(p.cat) || "Mahsulot")}</div>
      <h1>${esc(p.name)}</h1>
      <div class="price-row"><span class="price">${fmt(p.price)}</span>
        ${discount ? `<span class="old">${fmt(p.old)}</span><span class="tag">−${discount}%</span>` : ""}</div>
      <div class="facts">
        <div class="fact"><b>${p.rating ? `★ ${esc(p.rating)}` : "—"}</b><span>Reyting</span></div>
        <div class="fact"><b>${p.sold || 0}</b><span>Sotilgan</span></div>
        <div class="fact"><b>${p.stock > 0 ? p.stock : "0"}</b><span>${p.stock > 0 ? "Omborda" : "Tugagan"}</span></div>
      </div>
      ${p.desc ? `<p class="desc clamp" id="desc">${esc(p.desc)}</p><button class="more" id="more" hidden>Batafsil</button>` : ""}
      ${p.sellerStoreName ? `<div class="store">${ic("home", 18)}<span>Sotuvchi: <b>${esc(p.sellerStoreName)}</b></span></div>` : ""}
      <div class="store">${ic("truck", 18)}<span>1 kunda yetkazish · ${fmt(state.config.freeShip)}dan bepul</span></div>
    </div>`;
  const desc = $("#desc", page);
  if (desc) requestAnimationFrame(() => {
    if (desc.scrollHeight > desc.clientHeight + 2) {
      $("#more", page).hidden = false;
      $("#more", page).onclick = () => { desc.classList.remove("clamp"); $("#more", page).hidden = true; };
    }
  });
  const renderDock = () => {
    const inCart = state.cart.get(p.id);
    const dock = pageDock(p.stock <= 0
      ? `<button class="btn ghost block" disabled>Hozircha tugagan</button>`
      : inCart
        ? `<button class="btn ghost" id="more1">${ic("plus", 18)}</button><button class="btn success" id="toCart">${ic("bag", 20)}<span>Savatda · ${inCart} dona</span></button>`
        : `<div class="stepper"><button id="dec" aria-label="Kamaytirish">${ic("minus", 18)}</button><b id="qty">${quantity}</b>
           <button id="inc" aria-label="Ko'paytirish">${ic("plus", 18)}</button></div>
           <button class="btn primary stack" id="addBtn"><span>Savatga qo'shish</span><small>${fmt(p.price * quantity)}</small></button>`);
    if (inCart) {
      $("#toCart", dock).onclick = () => switchTab("cart");
      $("#more1", dock).onclick = () => { addToCart(p.id, 1); renderDock(); };
      return;
    }
    if (p.stock <= 0) return;
    const update = () => {
      $("#qty", dock).textContent = quantity;
      $("#addBtn small", dock).textContent = fmt(p.price * quantity);
      haptic("select");
    };
    $("#dec", dock).onclick = () => { if (quantity > 1) { quantity--; update(); } };
    $("#inc", dock).onclick = () => { if (quantity < Math.min(99, p.stock)) { quantity++; update(); } };
    $("#addBtn", dock).onclick = () => { addToCart(p.id, quantity); renderDock(); };
  };
  renderDock();
}

/* ---------- Savat ---------- */
function cartLines() {
  return [...state.cart].map(([id, q]) => ({ product: productById(id), q })).filter(line => line.product);
}
function cartTotals() {
  const sub = cartLines().reduce((sum, line) => sum + line.product.price * line.q, 0);
  const promo = state.checkout.promo;
  let discount = 0;
  if (promo && (!promo.minOrderAmount || sub >= promo.minOrderAmount))
    discount = promo.type === "percent" ? Math.round(sub * promo.value / 100) : Math.min(sub, promo.value);
  const ship = sub - discount < state.config.freeShip ? state.config.ship : 0;
  return { sub, discount, ship, total: sub - discount + ship };
}
function renderCart() {
  const view = $("#view");
  const lines = cartLines();
  if (!lines.length) {
    view.innerHTML = `<header class="head"><div><span class="kicker">Xaridlaringiz</span><h1>Savat</h1></div></header>
      <div class="empty fade-in"><div class="orb glass">${ic("bag", 42)}</div><h2>Savat bo'sh</h2>
      <p>Yoqqan mahsulotni «+» tugmasi bilan qo'shing — ular shu yerda to'planadi.</p>
      <button class="btn primary" id="shop" style="margin:0 auto;max-width:260px">Xaridni boshlash</button></div>`;
    $("#shop").onclick = () => switchTab("home");
    return;
  }
  const totals = cartTotals();
  const left = Math.max(0, state.config.freeShip - (totals.sub - totals.discount));
  view.innerHTML = compactBar("Savat") + `
    <header class="head"><div><span class="kicker">${cartCount()} ta mahsulot</span><h1>Savat</h1></div>
      <button class="chip glass tap" id="clearCart">${ic("trash", 16)}Tozalash</button></header>
    <div class="ship-progress glass">
      <p>${left ? `Bepul yetkazishgacha yana <b>${fmt(left)}</b>` : `${ic("check", 16).replace('class="ic"', 'class="ic" style="display:inline;vertical-align:-3px"')} <b>Yetkazish bepul!</b>`}</p>
      <div class="bar"><i style="width:${Math.min(100, (totals.sub - totals.discount) / state.config.freeShip * 100)}%"></i></div>
    </div>
    ${lines.map(({ product: p, q }) => `
      <div class="cart-item glass fade-in">
        <div class="tap" data-open="${p.id}" style="width:76px">${thumb(p, 30)}</div>
        <div class="info"><b>${esc(p.name)}</b><span class="price">${fmt(p.price * q)}</span>
          ${q > 1 ? `<span class="old" style="text-decoration:none">${fmt(p.price)} × ${q}</span>` : ""}</div>
        <div class="side"><div class="stepper sm">
          <button data-dec="${p.id}" aria-label="Kamaytirish">${ic(q > 1 ? "minus" : "trash", 15)}</button><b>${q}</b>
          <button data-inc="${p.id}" aria-label="Ko'paytirish">${ic("plus", 15)}</button></div></div>
      </div>`).join("")}
    <div class="group glass" style="padding:14px 16px;margin-top:6px">
      <div class="sum-row"><span>Mahsulotlar</span><span>${fmt(totals.sub)}</span></div>
      ${totals.discount ? `<div class="sum-row discount"><span>Promokod ${esc(state.checkout.promo.code)}</span><span>−${fmt(totals.discount)}</span></div>` : ""}
      <div class="sum-row"><span>Yetkazish</span><span>${totals.ship ? fmt(totals.ship) : "Bepul"}</span></div>
      <div class="sum-row total"><span>Jami</span><span>${fmt(totals.total)}</span></div>
    </div>
    <button class="btn primary block" id="checkout" style="margin-top:16px">Rasmiylashtirish</button>`;
  $("#clearCart").onclick = () => {
    const clear = () => { state.cart.clear(); saveCart(); renderCart(); haptic("warning"); };
    if (tg?.showConfirm) tg.showConfirm("Savatni tozalaymizmi?", ok => ok && clear()); else clear();
  };
  $$("[data-inc]", view).forEach(b => b.onclick = () => {
    const p = productById(b.dataset.inc), q = state.cart.get(p.id);
    if (q >= Math.min(99, p.stock)) return toast(`Omborda faqat ${p.stock} dona bor`, "warning");
    state.cart.set(p.id, q + 1); saveCart(); haptic("select"); renderCart();
  });
  $$("[data-dec]", view).forEach(b => b.onclick = () => {
    const id = Number(b.dataset.dec), q = state.cart.get(id);
    if (q > 1) state.cart.set(id, q - 1); else state.cart.delete(id);
    saveCart(); haptic("select"); renderCart();
  });
  $$("[data-open]", view).forEach(el => el.onclick = () => openProduct(Number(el.dataset.open)));
  $("#checkout").onclick = () => requireAccount(openCheckout);
}

/* ---------- Akkaunt (raqamni ulashish) ---------- */
function requireAccount(next) {
  if (state.linked) return next();
  pushPage(page => renderLink(page, next), { noTabbar: true });
}
function renderLink(page, next) {
  page.innerHTML = `<div class="empty fade-in" style="padding-top:40px">
    <div class="orb glass">${ic("shield", 44)}</div>
    <h2>Raqamingizni tasdiqlang</h2>
    <p>Buyurtma berish uchun Telegram raqamingizni bir marta ulashing. Saytda akkauntingiz bo'lsa — unga ulanadi, bo'lmasa yangisi ochiladi. Parol kerak emas.</p>
    <div class="group glass" style="text-align:left;margin:0 0 22px">
      <div class="row"><span class="icon-badge" style="background:#0A84FF">${ic("phone", 17)}</span><div class="grow">Raqam Telegram tomonidan tasdiqlanadi</div></div>
      <div class="row"><span class="icon-badge" style="background:var(--green)">${ic("truck", 17)}</span><div class="grow">Buyurtma holati botga keladi</div></div>
      <div class="row"><span class="icon-badge" style="background:var(--accent)">${ic("lock", 17)}</span><div class="grow">Raqam faqat yetkazish uchun ishlatiladi</div></div>
    </div>
  </div>`;
  const dock = pageDock(`<button class="btn primary" id="share">${ic("phone", 20)}Raqamni ulashish</button>`);
  $("#share", dock).onclick = () => {
    if (!tg?.requestContact) return toast("Telegram ilovasini yangilang", "error");
    tg.requestContact(async shared => {
      if (!shared) return toast("Raqam ulashilmadi", "warning");
      $("#share", dock).disabled = true;
      $("#share", dock).textContent = "Tekshirilmoqda...";
      // Bot kontaktni qabul qilib akkauntni ulaguncha kutamiz
      for (let attempt = 0; attempt < 12; attempt++) {
        await new Promise(resolve => setTimeout(resolve, attempt ? 1500 : 800));
        try { await startSession(); } catch {}
        if (state.linked) {
          haptic("success");
          toast(`Xush kelibsiz, ${state.user.name.split(" ")[0]}!`);
          popPage();
          return next();
        }
      }
      $("#share", dock).disabled = false;
      $("#share", dock).textContent = "Qayta urinish";
      toast("Tasdiqlab bo'lmadi. Botga qarang va qayta urinib ko'ring.", "error");
    });
  };
}

/* ---------- Rasmiylashtirish ---------- */
function openCheckout() {
  if (!cartLines().length) return switchTab("cart");
  pushPage(renderCheckout, { noTabbar: true });
}
function renderCheckout(page) {
  const c = state.checkout;
  const pays = state.config.pays;
  if (!pays.includes(c.pay)) c.pay = pays[0];
  const payIndex = pays.indexOf(c.pay);
  const totals = cartTotals();
  page.innerHTML = `
    <header class="head"><div><span class="kicker">${cartCount()} ta mahsulot</span><h1>Rasmiylashtirish</h1></div></header>
    <div class="group-label">Qabul qiluvchi</div>
    <div class="group glass">
      <label class="row"><span class="label">Ism</span><input id="cName" value="${esc(c.name ?? state.user?.name ?? "")}" autocomplete="name" maxlength="80"></label>
      <label class="row"><span class="label">Telefon</span><input id="cPhone" type="tel" value="${esc(c.phone ?? state.user?.phone ?? "")}" autocomplete="tel" maxlength="20"></label>
    </div>
    <div class="group-label">Yetkazish manzili</div>
    <div class="map" id="map"></div>
    <div class="map-actions"><button class="btn ghost" id="locate">${ic("locate", 18)}Joylashuvim</button></div>
    <p class="hint" id="mapHint">${c.lat ? "Nuqta tanlangan. Kerak bo'lsa xaritada boshqa joyni bosing." : "Xaritada uyingizni bosing yoki «Joylashuvim» tugmasidan foydalaning."}</p>
    <div class="group glass" style="margin-top:10px">
      <label class="row"><textarea id="cAddr" rows="2" maxlength="300" placeholder="Ko'cha, uy, xonadon, mo'ljal">${esc(c.addr || "")}</textarea></label>
    </div>
    <div class="group-label">To'lov usuli</div>
    <div class="segment" id="pay" style="grid-template-columns:repeat(${pays.length},1fr)">
      <span class="thumb-pill" style="width:calc((100% - 6px) / ${pays.length});transform:translateX(${payIndex * 100}%)"></span>
      ${pays.map(pay => `<button data-pay="${esc(pay)}">${esc(pay)}</button>`).join("")}
    </div>
    <div class="group-label">Promokod</div>
    <div class="group glass">
      <div class="row"><span class="icon-badge" style="background:linear-gradient(150deg,#FFD36B,#F2A900)">${ic("tag", 16)}</span>
        <input id="cPromo" placeholder="Masalan, XARID10" value="${esc(c.promo?.code || "")}" autocapitalize="characters" maxlength="24">
        <button class="chip tap" id="applyPromo" style="height:32px;background:var(--fill)">${c.promo ? "O'chirish" : "Qo'llash"}</button></div>
    </div>
    <div class="group glass" style="padding:14px 16px;margin-top:22px">
      <div class="sum-row"><span>Mahsulotlar</span><span>${fmt(totals.sub)}</span></div>
      ${totals.discount ? `<div class="sum-row discount"><span>Chegirma</span><span>−${fmt(totals.discount)}</span></div>` : ""}
      ${c.promo?.minOrderAmount && totals.sub < c.promo.minOrderAmount ? `<p class="hint">Promokod ${fmt(c.promo.minOrderAmount)}dan yuqori xaridga amal qiladi.</p>` : ""}
      <div class="sum-row"><span>Yetkazish</span><span>${totals.ship ? fmt(totals.ship) : "Bepul"}</span></div>
      <div class="sum-row total"><span>To'lovga</span><span>${fmt(totals.total)}</span></div>
    </div>`;
  const remember = () => {
    c.name = $("#cName", page).value;
    c.phone = $("#cPhone", page).value;
    c.addr = $("#cAddr", page).value;
  };
  ["#cName", "#cPhone", "#cAddr"].forEach(selector => $(selector, page).addEventListener("input", () => {
    remember();
    if (selector === "#cAddr") $("#cAddr", page).dataset.edited = "true";
  }));
  $$("[data-pay]", page).forEach((button, index) => button.onclick = () => {
    c.pay = button.dataset.pay;
    $(".thumb-pill", page).style.transform = `translateX(${index * 100}%)`;
    haptic("select");
  });
  $("#applyPromo", page).onclick = async () => {
    remember();
    if (c.promo) { c.promo = null; haptic("light"); return renderCheckout(page); }
    const code = $("#cPromo", page).value.trim().toUpperCase();
    if (!code) return toast("Promokodni kiriting", "warning");
    try {
      c.promo = await api(`/promos/${encodeURIComponent(code)}`);
      toast("Promokod qo'llandi", "success");
      renderCheckout(page);
    } catch (error) { toast(error.message, "error"); }
  };
  $("#locate", page).onclick = () => locateMe(page);
  initMap(page);
  const dock = pageDock(`<button class="btn primary stack" id="placeOrder"><span>Buyurtma berish</span><small>${fmt(totals.total)}</small></button>`);
  $("#placeOrder", dock).onclick = () => placeOrder(page, dock);
}

// Leaflet o'z saytimizdan (public/vendor/leaflet) yuklanadi: tashqi CDN Telegram ichida sekin yoki bloklangan bo'lishi mumkin.
let leafletLoading = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (leafletLoading) return leafletLoading;
  if (!document.getElementById("leafletStyle")) {
    const style = document.createElement("link");
    style.id = "leafletStyle";
    style.rel = "stylesheet";
    style.href = "/vendor/leaflet/leaflet.css";
    document.head.append(style);
  }
  leafletLoading = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const fail = () => { script.remove(); leafletLoading = null; reject(new Error("Xaritani yuklab bo'lmadi")); };
    const timer = setTimeout(fail, 20000);
    script.src = "/vendor/leaflet/leaflet.js";
    script.onload = () => { clearTimeout(timer); window.L ? resolve(window.L) : fail(); };
    script.onerror = () => { clearTimeout(timer); fail(); };
    document.head.append(script);
  });
  return leafletLoading;
}
// Xarita kataklari (kalitsiz): OpenStreetMap; u xato bersa yoki 8 soniyada yuklanmasa — Esri.
const TILE_SOURCES = [
  { url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", maxNativeZoom: 19, attribution: "&copy; OpenStreetMap" },
  { url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
    maxNativeZoom: 18, attribution: "Tiles &copy; Esri" }
];
function addTiles(L, map, index = 0, onFail) {
  const source = TILE_SOURCES[index];
  const layer = L.tileLayer(source.url, { maxZoom: 19, maxNativeZoom: source.maxNativeZoom, attribution: source.attribution });
  let loaded = 0, failed = 0, done = false;
  const next = () => {
    if (done || loaded || !map.getContainer().isConnected) return;
    done = true;
    map.removeLayer(layer);
    if (TILE_SOURCES[index + 1]) addTiles(L, map, index + 1, onFail); else onFail?.();
  };
  layer.on("tileload", () => { loaded++; });
  layer.on("tileerror", () => { if (++failed >= 3) next(); });
  setTimeout(next, 8000);
  layer.addTo(map);
}
const pinIcon = L => L.divIcon({ className: "map-pin", iconSize: [34, 44], iconAnchor: [17, 42],
  html: `<span>${ic("pin", 20)}</span>` });
let checkoutMap = null, checkoutMarker = null, geocodeSeq = 0;
async function initMap(page) {
  const element = $("#map", page);
  try {
    const L = await loadLeaflet();
    if (!element.isConnected) return;
    const c = state.checkout;
    if (checkoutMap) { checkoutMap.remove(); checkoutMap = null; }
    checkoutMap = L.map(element, { zoomControl: false, attributionControl: true })
      .setView(c.lat ? [c.lat, c.lng] : [40.38, 71.78], c.lat ? 16 : 12);
    addTiles(L, checkoutMap, 0, () => {
      $("#mapHint", page).textContent = "Xarita rasmlari yuklanmadi. «Joylashuvim» tugmasini bosing yoki manzilni yozing.";
    });
    checkoutMarker = c.lat ? L.marker([c.lat, c.lng], { icon: pinIcon(L) }).addTo(checkoutMap) : null;
    checkoutMap.on("click", event => selectPoint(page, event.latlng.lat, event.latlng.lng));
    // Sahifa o'ngdan siljib kirayotganda o'lcham o'zgaradi — xaritani qayta o'lchaymiz
    const map = checkoutMap;
    const resize = () => { if (map === checkoutMap) map.invalidateSize(); };
    [100, 400, 700, 1200].forEach(ms => setTimeout(resize, ms));
    page.addEventListener("transitionend", resize, { once: true });
    if (window.ResizeObserver) new ResizeObserver(resize).observe(element);
  } catch (error) {
    $("#mapHint", page).textContent = `${error.message}. «Joylashuvim» tugmasini bosing yoki manzilni yozing.`;
  }
}
function selectPoint(page, lat, lng) {
  const c = state.checkout;
  c.lat = Number(lat.toFixed(6));
  c.lng = Number(lng.toFixed(6));
  haptic("light");
  if (checkoutMap && window.L) {
    if (checkoutMarker) checkoutMarker.setLatLng([c.lat, c.lng]);
    else checkoutMarker = window.L.marker([c.lat, c.lng], { icon: pinIcon(window.L) }).addTo(checkoutMap);
  }
  $("#mapHint", page).textContent = "Nuqta tanlandi. Manzil aniqlanmoqda...";
  reverseGeocode(page, c.lat, c.lng);
}
async function reverseGeocode(page, lat, lng) {
  const seq = ++geocodeSeq;
  try {
    const params = new URLSearchParams({ format: "jsonv2", lat, lon: lng, zoom: "18", addressdetails: "1", "accept-language": "uz,ru,en" });
    const response = await fetch(`https://nominatim.openstreetmap.org/reverse?${params}`);
    if (!response.ok) throw new Error();
    const result = await response.json();
    if (seq !== geocodeSeq || !page.isConnected) return;
    const a = result.address || {};
    const locality = a.village || a.hamlet || a.town || a.city || a.municipality || a.county || a.state;
    if (locality) state.checkout.city = locality.slice(0, 40);
    const parts = [[a.road, a.house_number].filter(Boolean).join(" "), a.neighbourhood, a.suburb, locality].filter(Boolean);
    const address = [...new Set(parts)].join(", ");
    const field = $("#cAddr", page);
    if (field && field.dataset.edited !== "true" && address) { field.value = address; state.checkout.addr = address; }
    $("#mapHint", page).textContent = `Tanlandi: ${locality || "manzil aniqlandi"}. Uy va xonadonni qo'shib yozing.`;
  } catch {
    if (seq === geocodeSeq && page.isConnected)
      $("#mapHint", page).textContent = "Nuqta tanlandi. Manzilni matn bilan yozing.";
  }
}
function locateMe(page) {
  const done = (lat, lng) => {
    checkoutMap?.setView([lat, lng], 17);
    selectPoint(page, lat, lng);
  };
  const browser = () => {
    if (!navigator.geolocation) return toast("Joylashuvni aniqlab bo'lmadi. Xaritadan tanlang.", "warning");
    navigator.geolocation.getCurrentPosition(
      position => done(position.coords.latitude, position.coords.longitude),
      () => toast("Joylashuvga ruxsat berilmadi. Xaritadan tanlang.", "warning"),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
  };
  const manager = tg?.LocationManager;
  if (!manager?.init) return browser();
  const ask = () => manager.getLocation(location => {
    if (location) return done(location.latitude, location.longitude);
    if (manager.isAccessRequested && !manager.isAccessGranted && tg.showConfirm)
      return tg.showConfirm("Joylashuvga ruxsat berilmagan. Sozlamalarni ochamizmi?", ok => ok && manager.openSettings());
    browser();
  });
  manager.isInited ? ask() : manager.init(() => manager.isLocationAvailable ? ask() : browser());
}
async function placeOrder(page, dock) {
  const c = state.checkout;
  const name = $("#cName", page).value.trim(), phone = $("#cPhone", page).value.trim(), addr = $("#cAddr", page).value.trim();
  if (name.length < 2) return toast("Ismingizni kiriting", "warning");
  if (!/^\+?998\d{9}$/.test(phone.replace(/[^\d+]/g, ""))) return toast("Telefon raqamini +998 bilan kiriting", "warning");
  if (!c.lat) return toast("Xaritada manzilni tanlang", "warning");
  if (addr.length < 3) return toast("Manzilni yozing", "warning");
  const button = $("#placeOrder", dock);
  button.disabled = true;
  button.querySelector("span").textContent = "Yuborilmoqda...";
  try {
    const order = await api("/orders", {
      method: "POST",
      body: JSON.stringify({
        name, phone, addr, city: c.city || "Farg'ona", lat: c.lat, lng: c.lng, pay: c.pay,
        promo: c.promo?.code || "", items: cartLines().map(line => ({ id: line.product.id, q: line.q }))
      })
    });
    state.cart.clear();
    saveCart();
    c.promo = null;
    state.orders = null;
    haptic("success");
    closeAllPages();
    pushPage(p => renderSuccess(p, order), { noTabbar: true });
    loadProducts();
  } catch (error) {
    button.disabled = false;
    button.querySelector("span").textContent = "Qayta urinish";
    toast(error.message, "error");
    if (error.status === 401) { state.linked = false; state.token = null; }
  }
}
function renderSuccess(page, order) {
  page.innerHTML = `<div class="empty" style="padding-top:30px">
    <div class="success-mark"><svg width="54" height="54" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
    <h2>Buyurtma qabul qilindi!</h2>
    <p>Raqami <b>${esc(order.id)}</b>. Holati o'zgarganda botga xabar keladi.</p>
    <div class="group glass" style="padding:14px 16px;text-align:left;margin-bottom:10px">
      ${order.items.map(item => `<div class="sum-row"><span>${esc(item.name)} × ${item.q}</span><span>${fmt(item.price * item.q)}</span></div>`).join("")}
      <div class="sum-row total"><span>Jami</span><span>${fmt(order.total)}</span></div>
    </div>
  </div>`;
  const dock = pageDock(`<button class="btn ghost" id="more">Xaridni davom ettirish</button><button class="btn primary" id="track">Kuzatish</button>`);
  $("#more", dock).onclick = () => { closeAllPages(); switchTab("home"); };
  $("#track", dock).onclick = () => { closeAllPages(); switchTab("orders"); };
}

/* ---------- Buyurtmalar ---------- */
const statusIndex = status => Math.max(0, STATUSES.indexOf(status));
async function renderOrders() {
  const view = $("#view");
  const header = `<header class="head"><div><span class="kicker">Kuzatish</span><h1>Buyurtmalar</h1></div></header>`;
  if (!state.linked) {
    view.innerHTML = header + `<div class="empty fade-in"><div class="orb glass">${ic("receipt", 42)}</div>
      <h2>Buyurtmalaringiz shu yerda</h2><p>Ko'rish uchun Telegram raqamingizni bir marta tasdiqlang.</p>
      <button class="btn primary" id="link" style="margin:0 auto;max-width:260px">Raqamni tasdiqlash</button></div>`;
    $("#link").onclick = () => requireAccount(() => renderOrders());
    return;
  }
  if (!state.orders) {
    view.innerHTML = header + Array.from({ length: 3 }, () => `<div class="skeleton" style="height:150px;margin-bottom:12px"></div>`).join("");
    try { state.orders = await api("/orders/my"); }
    catch (error) { view.innerHTML = header + `<div class="empty"><p>${esc(error.message)}</p></div>`; return; }
    if (state.tab !== "orders" || state.stack.length) return;
  }
  if (!state.orders.length) {
    view.innerHTML = header + `<div class="empty fade-in"><div class="orb glass">${ic("receipt", 42)}</div>
      <h2>Hali buyurtma yo'q</h2><p>Birinchi buyurtmangizni bering — XARID10 promokodi bilan 10% chegirma.</p>
      <button class="btn primary" id="shop" style="margin:0 auto;max-width:260px">Do'konga o'tish</button></div>`;
    $("#shop").onclick = () => switchTab("home");
    return;
  }
  view.innerHTML = compactBar("Buyurtmalar") + header + state.orders.map(order => {
    const index = statusIndex(order.status);
    const cancelled = order.status === "Bekor qilindi";
    return `<button class="order glass tap fade-in" data-order="${esc(order.id)}">
      <div class="order-top"><b>№ ${esc(order.id)}</b><span class="status st-${index}">${esc(order.status)}</span></div>
      ${cancelled ? "" : `<div class="steps">${[0, 1, 2, 3].map(step => `<i class="${step <= index ? "done" : ""}"></i>`).join("")}</div>`}
      <div class="meta">${esc(order.items.map(item => `${item.name} × ${item.q}`).join(", "))}</div>
      <div class="meta-row"><span class="hint" style="padding:0">${fmtDate(order.created, true)}</span><span class="price">${fmt(order.total)}</span></div>
    </button>`;
  }).join("");
  $$("[data-order]", view).forEach(card => card.onclick = () => {
    const order = state.orders.find(item => item.id === card.dataset.order);
    pushPage(page => renderOrder(page, order));
  });
}
function renderOrder(page, order) {
  const index = statusIndex(order.status);
  const cancelled = order.status === "Bekor qilindi";
  page.innerHTML = `<header class="head"><div><span class="kicker">${fmtDate(order.created, true)}</span><h1>№ ${esc(order.id)}</h1></div></header>
    <div class="group glass">${cancelled
      ? `<div class="row"><span class="icon-badge" style="background:var(--red)">${ic("x", 16)}</span><div class="grow"><b>Buyurtma bekor qilingan</b></div></div>`
      : `<ul class="timeline">${STATUSES.slice(0, 4).map((status, step) => `<li class="${step < index ? "done" : step === index ? "now" : ""}">
          <span class="node">${step < index ? ic("check", 14) : step === index ? ic(["receipt", "package", "truck", "check"][step], 14) : ""}</span>${esc(status)}</li>`).join("")}</ul>`}
    </div>
    <div class="group-label">Mahsulotlar</div>
    <div class="group glass" style="padding:8px 16px">
      ${order.items.map(item => `<div class="sum-row"><span>${esc(item.name)} × ${item.q}</span><span>${fmt(item.price * item.q)}</span></div>`).join("")}
      <div class="sum-row total"><span>Jami</span><span>${fmt(order.total)}</span></div>
    </div>
    <div class="group-label">Yetkazish</div>
    <div class="group glass">
      <div class="row"><span class="icon-badge" style="background:var(--accent)">${ic("pin", 16)}</span><div class="grow">${esc(order.city)}, ${esc(order.addr)}</div></div>
      <div class="row"><span class="icon-badge" style="background:#0A84FF">${ic("card", 16)}</span><div class="grow">${esc(order.pay)}${order.promo ? ` · promokod ${esc(order.promo)}` : ""}</div></div>
      <div class="row"><span class="icon-badge" style="background:var(--green)">${ic("user", 16)}</span><div class="grow">${esc(order.name)} · ${esc(order.phone)}</div></div>
    </div>
    <button class="btn ghost block" id="ask" style="margin-top:22px">${ic("chat", 18)}Savol berish</button>`;
  $("#ask", page).onclick = () => tg?.openTelegramLink ? tg.openTelegramLink(state.config.supportUrl) : window.open(state.config.supportUrl);
}

/* ---------- ishga tushirish ---------- */
function centerScreen(title, text, button) {
  document.body.insertAdjacentHTML("beforeend", `<div class="center-screen"><div class="center-card glass fade-in">
    <img class="logo" src="/logo.svg" alt=""><h1>${esc(title)}</h1><p>${esc(text)}</p>
    ${button ? `<button class="btn primary block" id="centerBtn">${esc(button.text)}</button>` : ""}</div></div>`);
  if (button) $("#centerBtn").onclick = button.action;
}
async function startSession() {
  const data = await api("/tg/session", { method: "POST", body: JSON.stringify({ initData: tg.initData }) });
  state.config = { ...state.config, ...data.config };
  state.linked = !!data.linked;
  state.token = data.token || null;
  state.user = data.user || null;
  return data;
}
async function loadProducts() {
  const [products, categories, slides] = await Promise.all([
    api("/products"), state.categories.length ? state.categories : api("/categories"), api("/slides").catch(() => [])
  ]);
  state.products = products.filter(p => p.active !== false);
  state.categories = categories;
  state.slides = slides;
  // Savatdagi sotuvdan olingan mahsulotlar olib tashlanadi
  for (const id of state.cart.keys()) if (!productById(id)) state.cart.delete(id);
  saveCart();
}
function applyTheme() {
  const dark = tg?.colorScheme === "dark" || (!tg && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  const bg = dark ? "#000000" : "#F2F2F7";
  try { tg?.setHeaderColor(bg); tg?.setBackgroundColor(bg); tg?.setBottomBarColor?.(bg); } catch {}
  document.querySelector('meta[name="theme-color"]').content = bg;
}
async function boot() {
  applyTheme();
  if (!tg?.initData) return centerScreen("Telegram ichida oching", "Bu Xaridor do'konining Telegram ilovasi. Uni botdagi «Do'kon» tugmasi orqali oching.",
    { text: "Saytga o'tish", action: () => { location.href = "/"; } });
  tg.ready();
  tg.expand();
  try { tg.disableVerticalSwipes?.(); } catch {}
  tg.onEvent("themeChanged", () => { applyTheme(); });
  tg.BackButton.onClick(popPage);
  renderTabbar();
  renderTab();
  try {
    await startSession();
  } catch (error) {
    return centerScreen("Kirib bo'lmadi", error.message, { text: "Qayta urinish", action: () => location.reload() });
  }
  try { await loadProducts(); }
  catch (error) { toast(error.message, "error"); }
  renderTab();
  // Botdagi «Sotib olish» tugmasi ?p=ID bilan shu mahsulotni ochadi
  const startProduct = new URLSearchParams(location.search).get("p") ||
    String(tg.initDataUnsafe?.start_param || "").match(/^p_?(\d+)$/)?.[1];
  if (startProduct && productById(startProduct)) openProduct(Number(startProduct));
}

// Mahsulot rasmi yuklanmay qolsa (server band bo'lgan paytda), bir necha marta qayta so'raladi
document.addEventListener("error", event => {
  const img = event.target;
  if (!(img instanceof HTMLImageElement) || !/\/api\/(?:products|slides)\/[^/]+\/image/.test(img.src)) return;
  const tries = Number(img.dataset.retry || 0);
  if (tries >= 4) return;
  img.dataset.retry = tries + 1;
  setTimeout(() => {
    const url = new URL(img.src);
    url.searchParams.set("r", tries + 1);
    img.src = url.pathname + url.search;
  }, 1500 * (tries + 1) + Math.random() * 1000);
}, true);
boot();
