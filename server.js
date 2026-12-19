"use strict";
const fs = require("fs");
const path = require("path");
const net = require("net");
const crypto = require("crypto");
const express = require("express");
const compression = require("compression");
const { MongoClient, ObjectId } = require("mongodb");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { OAuth2Client } = require("google-auth-library");
const rateLimit = require("express-rate-limit");
const {
  canonicalQuery, fuzzyRank, fuzzyScore, hybridRank, productSearchText
} = require("./search-engine");

// ---- .env (lokal ishga tushirish uchun; hostingda Environment ishlatiladi) ----
try {
  for (const line of fs.readFileSync(path.join(__dirname, ".env"), "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
} catch {}

// ---- Majburiy sozlamalar: bo'lmasa server ishga tushmaydi ----
const env = n => (process.env[n] || "").trim();
const missing = ["MONGODB_URI", "JWT_SECRET", "TG_BOT_TOKEN", "TG_CHAT_ID"].filter(n => !env(n));
if (missing.length) {
  console.error("\n[XATO] Quyidagi sozlamalar kiritilmagan: " + missing.join(", "));
  console.error("Ularni .env faylga (yoki hosting Environment bo'limiga) yozing. Namuna: .env.example");
  console.error("Telegram bot tokeni va chat ID majburiy: har bir buyurtma botga yuboriladi.\n");
  process.exit(1);
}
if (env("JWT_SECRET").length < 16) {
  console.error("[XATO] JWT_SECRET kamida 16 belgi bo'lsin (uzun tasodifiy qator).");
  process.exit(1);
}
const SECRET = env("JWT_SECRET");
const TG_TOKEN = env("TG_BOT_TOKEN");
const TG_CHAT = env("TG_CHAT_ID");
const TG_ADMIN_ID = env("TG_ADMIN_ID") || TG_CHAT;
let telegramBotUsername = "";
const PORT = env("PORT") || 3000;
const GOOGLE_CLIENT_ID = env("GOOGLE_CLIENT_ID");
const OPENAI_API_KEY = env("OPENAI_API_KEY");
// AI qidiruv provayderi: GEMINI_API_KEY bo'lsa Google Gemini (bepul tarif bor), aks holda OpenAI
const GEMINI_API_KEY = env("GEMINI_API_KEY");
const AI_PROVIDER = GEMINI_API_KEY ? "gemini" : OPENAI_API_KEY ? "openai" : null;
const SEARCH_EMBEDDING_MODEL = AI_PROVIDER === "gemini"
  ? env("GEMINI_EMBEDDING_MODEL") || "gemini-embedding-001" : "text-embedding-3-small";
const SEARCH_LLM_MODEL = AI_PROVIDER === "gemini" ? env("GEMINI_LLM_MODEL") || "gemini-3.5-flash-lite" : "gpt-4o-mini";
const SEARCH_EMBEDDING_DIMENSIONS = 1536;
const SEARCH_SEMANTIC_THRESHOLD = 0.25;
const SEARCH_RESULT_LIMIT = 40;
const SEARCH_EMBEDDING_TIMEOUT_MS = AI_PROVIDER === "gemini" ? 15000 : 5000;
const SEARCH_QUERY_EMBEDDING_TIMEOUT_MS = AI_PROVIDER === "gemini" ? 900 : 350;
const SEARCH_LLM_TIMEOUT_MS = AI_PROVIDER === "gemini" ? 3500 : 2000;
const googleOAuthClient = new OAuth2Client(GOOGLE_CLIENT_ID || undefined);
const USER_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const USER_CODE_LETTERS = USER_CODE_ALPHABET.slice(0, -8);
const USER_CODE_DIGITS = USER_CODE_ALPHABET.slice(-8);
const USER_CODE_PATTERN = /^(?=.*[A-Z])(?=.*[0-9])[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{7}$/;
const TELEGRAM_USER_BUTTON = "Foydalanuvchini qidirish";
const TELEGRAM_ORDER_BUTTON = "Buyurtmani qidirish";
const TELEGRAM_PROMOS_BUTTON = "Promokodlar";
const TELEGRAM_ADD_PROMO_BUTTON = "Promokod qo'shish";
const TELEGRAM_REPORT_BUTTON = "Savdo hisoboti";
const TELEGRAM_BROADCAST_BUTTON = "Ommaviy xabar";
const TELEGRAM_MESSAGE_STATS_BUTTON = "Xabar statistikasi";
const TELEGRAM_SELLER_PRODUCTS_BUTTON = "Mahsulotlarim";
const TELEGRAM_SELLER_PRODUCT_SEARCH_BUTTON = "Mahsulot ID";
const TELEGRAM_SELLER_ORDER_SEARCH_BUTTON = "Buyurtma ID";
const TELEGRAM_SELLER_HOME_BUTTON = "Asosiy menyu";
const TELEGRAM_CUSTOMER_PRODUCTS_BUTTON = "Mahsulotlar";
const TELEGRAM_CUSTOMER_SEARCH_BUTTON = "Qidirish";
const TELEGRAM_CUSTOMER_HELP_BUTTON = "Yordam";
const TELEGRAM_CUSTOMER_ORDERS_BUTTON = "Buyurtmalarim";
// Admin va sotuvchi ham botdan oddiy xaridordek foydalanadi; o'z bo'limiga menyu oxiridagi tugma orqali o'tadi
const TELEGRAM_ADMIN_SECTION_BUTTON = "Admin bo'limi";
const TELEGRAM_SELLER_SECTION_BUTTON = "Sotuvchi bo'limi";
const TELEGRAM_SHOP_MENU_BUTTON = "Do'kon menyusi";
const TELEGRAM_CUSTOMER_SUPPORT_URL = "https://t.me/habibullayev_28";
const PUBLIC_SITE_URL = env("PUBLIC_SITE_URL").replace(/\/+$/, "");
const SITE_BASE_URL = PUBLIC_SITE_URL || env("RENDER_EXTERNAL_URL").replace(/\/+$/, "");
if (PUBLIC_SITE_URL) {
  try {
    const siteUrl = new URL(PUBLIC_SITE_URL);
    if (!["http:", "https:"].includes(siteUrl.protocol) || siteUrl.username || siteUrl.password)
      throw new Error("PUBLIC_SITE_URL http yoki https manzili bo'lishi kerak.");
  } catch (error) {
    console.error("[XATO] PUBLIC_SITE_URL noto'g'ri:", error.message);
    process.exit(1);
  }
}
function telegramProductUrl(productId) {
  if (!SITE_BASE_URL) return null;
  const url = new URL("/", SITE_BASE_URL);
  url.searchParams.set("product", String(productId));
  return url.toString();
}

// ---- Telegram ----
// Bot emojilari sayt ikonlari uslubida (anor fon, za'faron chiziq): assets/bot-emoji/<nom>.png.
// Server ulardan botning o'z custom emoji to'plamini yaratadi; ID lar kelguncha oddiy emoji ko'rinadi.
const TELEGRAM_EMOJI_ICONS = new Map([
  ["🛒", "cart"],
  ["🛍", "bag"],
  ["🏷", "tag"],
  ["💳", "card"],
  ["🚚", "truck"],
  ["⚡️", "zap"],
  ["🎁", "gift"],
  ["😍", "sparkles"],
  ["⭐️", "star"],
  ["💸", "banknote"],
  ["🔎", "search"],
  ["🫂", "users"],
  ["🏬", "home"],
  ["🔔", "bell"],
  ["💬", "chat"],
  ["⏰", "clock"],
  ["📍", "pin"],
  ["🔓", "unlock"],
  ["✔️", "check"],
  ["👛", "wallet"],
  ["🪙", "coins"],
  ["⬅️", "back"],
  ["🖥", "laptop"],
  ["⚽️", "ball"],
  ["❌", "cancel"],
  ["📦", "package"],
  ["👤", "user"],
  ["📞", "phone"],
  ["📊", "chart"],
  ["➡️", "next"],
  ["ℹ️", "info"],
  ["🆔", "hash"],
  ["✏️", "pencil"],
  ["🖼", "image"],
  ["👁", "eye"],
  ["🙈", "eye-off"],
  ["📅", "calendar"],
  ["📣", "megaphone"],
  ["🗑", "trash"],
  ["🔒", "lock"],
  ["🚫", "ban"],
  ["🌐", "globe"],
  ["⚠️", "alert"],
  ["➕", "plus"],
  ["🔄", "refresh"],
  ["🏪", "store"],
  ["📩", "mail"]
]);
const telegramEmojiIds = new Map();
// Tugma ranglari sayt palitrasiga mos: Telegramda faqat ko'k (primary), yashil (success) va qizil (danger) bor.
// Saytda ko'k yo'q: asosiy amal anor qizili (.btn.sun) — Telegramning qizili unga eng yaqin; tasdiq — yashil;
// qolgan tugmalar saytdagi oq .btn kabi rangsiz qoladi.
const TG_BRAND_STYLE = "danger";
function telegramButton(text, emoji, properties = {}) {
  if (!TELEGRAM_EMOJI_ICONS.has(emoji)) throw new Error(`Bot emojisi topilmadi: ${emoji}`);
  const button = { text, ...properties };
  // Getter: doimiy klaviaturalar ham emoji to'plami yuklangach yangi ID ni oladi; ID bo'lmasa maydon yuborilmaydi
  Object.defineProperty(button, "icon_custom_emoji_id", { enumerable: true, get: () => telegramEmojiIds.get(emoji) });
  return button;
}
function telegramButtonRows(buttons, rowSize = 5) {
  const rows = [];
  for (let index = 0; index < buttons.length; index += rowSize)
    rows.push(buttons.slice(index, index + rowSize));
  return rows;
}
const TELEGRAM_EMOJI_PATTERN = new RegExp(
  `(?:${[...TELEGRAM_EMOJI_ICONS.keys()].sort((a, b) => b.length - a.length).join("|")}|` +
  "(?:\\p{Regional_Indicator}{2}|\\p{Extended_Pictographic}(?:\\uFE0F|\\uFE0E)?(?:\\p{Emoji_Modifier})?(?:\\u200D\\p{Extended_Pictographic}(?:\\uFE0F|\\uFE0E)?(?:\\p{Emoji_Modifier})?)*|\\d\\uFE0F?\\u20E3))",
  "gu"
);
// Bot matnlarida oddiy belgilar: <b>, <i>, <u>, <s>, <code>, <a href="...">, <blockquote>, <blockquote expandable>.
// Ular Telegram entity larga aylanadi (parse_mode kerak emas, custom emoji bilan birga ishlaydi).
// Foydalanuvchi kiritgan matn tgEsc() dan o'tkaziladi: undagi "<" belgi teg bo'lib qolmaydi.
const TELEGRAM_FORMAT_TAGS = {
  b: "bold", i: "italic", u: "underline", s: "strikethrough", code: "code", blockquote: "blockquote", a: "text_link"
};
const TELEGRAM_TOKEN_PATTERN = new RegExp(
  `<(\\/?)(b|i|u|s|code|blockquote|a)( expandable| href="[^"<>]+")?>|&(lt|amp|quot);|${TELEGRAM_EMOJI_PATTERN.source}`, "gu"
);
const tgEsc = value => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const TELEGRAM_UNESCAPE = { lt: "<", amp: "&", quot: "\"" };
function telegramMessageText(value) {
  const source = String(value);
  const entities = [];
  const open = [];
  let text = "";
  let cursor = 0;
  TELEGRAM_TOKEN_PATTERN.lastIndex = 0;
  let match;
  while ((match = TELEGRAM_TOKEN_PATTERN.exec(source))) {
    text += source.slice(cursor, match.index);
    cursor = match.index + match[0].length;
    const [token, closing, tag, attribute, escaped] = match;
    if (tag) {
      if (!closing) {
        const link = tag === "a" && attribute?.startsWith(" href=");
        if (tag === "a" && !link) continue;
        open.push({
          tag, offset: text.length,
          type: attribute === " expandable" ? "expandable_blockquote" : TELEGRAM_FORMAT_TAGS[tag],
          ...(link ? { url: attribute.slice(7, -1).replace(/&(lt|amp|quot);/g, (_, name) => TELEGRAM_UNESCAPE[name]) } : {})
        });
        continue;
      }
      const index = open.map(item => item.tag).lastIndexOf(tag);
      if (index < 0) continue;
      const [start] = open.splice(index, 1);
      // Telegram oxiridagi bo'sh qatorlarni entity ichida qabul qilmaydi
      const length = text.replace(/\s+$/, "").length - start.offset;
      if (length > 0) entities.push({ type: start.type, offset: start.offset, length, ...(start.url ? { url: start.url } : {}) });
      continue;
    }
    if (escaped) {
      text += TELEGRAM_UNESCAPE[escaped];
      continue;
    }
    // Ro'yxatdagi emoji brend ikoniga aylanadi; boshqa emojilar olib tashlanadi (bot uslubi bir xil qolsin)
    if (TELEGRAM_EMOJI_ICONS.has(token)) {
      const customEmojiId = telegramEmojiIds.get(token);
      if (customEmojiId) entities.push({ type: "custom_emoji", offset: text.length, length: token.length, custom_emoji_id: customEmojiId });
      text += token;
    }
  }
  text += source.slice(cursor);
  entities.sort((a, b) => a.offset - b.offset || b.length - a.length);
  return { text, entities };
}
const TELEGRAM_TEXT_LIMIT = 4096;
async function tgCall(method, payload, timeout = 10000, canRetry = true) {
  const original = payload;
  if (["sendMessage", "editMessageText"].includes(method) && typeof payload?.text === "string") {
    const message = telegramMessageText(payload.text);
    if (message.text.length > TELEGRAM_TEXT_LIMIT) {
      message.text = `${message.text.slice(0, TELEGRAM_TEXT_LIMIT - 1)}…`;
      message.entities = message.entities.filter(entity => entity.offset + entity.length < TELEGRAM_TEXT_LIMIT);
    }
    payload = {
      ...payload,
      text: message.text,
      ...(message.entities.length
        ? { entities: [...(payload.entities || []), ...message.entities] }
        : {})
    };
  }
  const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {}), signal: AbortSignal.timeout(timeout)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.ok) {
    const description = String(d.description || "");
    // Tugma ikki marta bosilganda yoki server uxlab qolganda chiqadigan zararsiz javoblar amalni to'xtatmasin
    if (method === "editMessageText" && description.includes("message is not modified")) return { ok: true };
    if (method === "answerCallbackQuery" && /query is too old|query ID is invalid/i.test(description)) return { ok: true };
    const retryAfter = Number(d.parameters?.retry_after);
    if (r.status === 429 && canRetry && retryAfter > 0 && retryAfter <= 30) {
      await new Promise(resolve => setTimeout(resolve, retryAfter * 1000));
      return tgCall(method, original, timeout, false);
    }
    const e = new Error(d.description || "HTTP " + r.status);
    e.tgStatus = r.status;
    throw e;
  }
  return d;
}

// ---- Sozlamalar ----
const FREE_SHIP = 200000, SHIP = 15000;
const MAX_PRODUCT_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_SLIDE_IMAGE_BYTES = 5 * 1024 * 1024;
const STATUSES = ["Qabul qilindi", "Yig'ilmoqda", "Yo'lda", "Yetkazildi", "Bekor qilindi"];
const PAYS = ["Naqd", "Karta", "Muddatli"];
const seed = JSON.parse(fs.readFileSync(path.join(__dirname, "seed.json"), "utf8"));
const CATEGORIES = seed.categories;
const DEFAULT_SLIDES = [
  { title: "Yangi kolleksiya — 40% gacha chegirma", description: "Kiyim va poyabzal hafta davomida arzonroq.", icon: "shirt", bg: "linear-gradient(120deg,#F2A900,#17807A)", category: "kiyim" },
  { title: "Texnika bayrami", description: "Smartfon, noutbuk va quloqchinlar 12 oyga bo'lib to'lash bilan.", icon: "smartphone", bg: "linear-gradient(120deg,#25306B,#3E4FA8)", category: "elektronika" },
  { title: "Uyingiz uchun hammasi", description: "Idish-tovoq, yorug'lik va ro'zg'or buyumlari.", icon: "sofa", bg: "linear-gradient(120deg,#9A4A12,#D9812B)", category: "uy" }
];

const normPhone = s => {
  const d = String(s || "").replace(/[^\d+]/g, "");
  return /^\+?998\d{9}$/.test(d) ? "+" + d.replace("+", "") : null;
};
const fmtSum = n => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " so'm";
const htmlEscape = value => String(value).replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[character]));
const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Ro'yxatlarda rasm baytlari (5 MB gacha) va embedding bazadan yuklanmaydi
const PRODUCT_LIST_PROJECTION = { "image.data": 0, searchEmbedding: 0 };
const ACTIVE_PRODUCTS_TTL_MS = 5000;
let activeProductsCache = null;
function loadActiveProducts() {
  if (activeProductsCache && activeProductsCache.expiresAt > Date.now()) return activeProductsCache.promise;
  const entry = {
    expiresAt: Infinity,
    promise: products.find({ active: true }, { projection: { "image.data": 0 } }).sort({ sold: -1 }).toArray()
  };
  activeProductsCache = entry;
  entry.promise.then(
    () => { entry.expiresAt = Date.now() + ACTIVE_PRODUCTS_TTL_MS; },
    () => { if (activeProductsCache === entry) activeProductsCache = null; }
  );
  return entry.promise;
}
const clearActiveProductsCache = () => { activeProductsCache = null; };

let db, users, sellers, products, orders, counters, slides, promos, promoUses, messages, reviews, messageCampaigns, searchQueries, searchCache;
const searchEmbeddingMemoryCache = new Map();
const hashSearchText = value => crypto.createHash("sha256").update(value).digest("hex");
const searchQueryCacheId = query => hashSearchText(canonicalQuery(query));

async function openAiRequest(pathname, body, timeoutMs) {
  if (!OPENAI_API_KEY) throw new Error("OPENAI_API_KEY sozlanmagan.");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`https://api.openai.com/v1/${pathname}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${OPENAI_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(payload.error?.message || `OpenAI API HTTP ${response.status}`);
    return payload;
  } catch (error) {
    if (error.name === "AbortError") throw new Error(`OpenAI API ${timeoutMs} ms ichida javob bermadi.`);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function geminiRequest(pathname, body, timeoutMs) {
  if (!GEMINI_API_KEY) throw new Error("GEMINI_API_KEY sozlanmagan.");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/${pathname}`, {
      method: "POST",
      headers: { "x-goog-api-key": GEMINI_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(payload.error?.message || `Gemini API HTTP ${response.status}`);
    return payload;
  } catch (error) {
    if (error.name === "AbortError") throw new Error(`Gemini API ${timeoutMs} ms ichida javob bermadi.`);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

// purpose: "document" — mahsulot matni, "query" — foydalanuvchi qidiruv so'rovi
async function createEmbeddings(texts, timeoutMs = SEARCH_EMBEDDING_TIMEOUT_MS, purpose = "document") {
  if (!texts.length) return [];
  let vectors;
  if (AI_PROVIDER === "gemini") {
    const response = await geminiRequest(`models/${SEARCH_EMBEDDING_MODEL}:batchEmbedContents`, {
      requests: texts.map(text => ({
        model: `models/${SEARCH_EMBEDDING_MODEL}`,
        content: { parts: [{ text }] },
        taskType: purpose === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT",
        outputDimensionality: SEARCH_EMBEDDING_DIMENSIONS
      }))
    }, timeoutMs);
    if (!Array.isArray(response.embeddings) || response.embeddings.length !== texts.length)
      throw new Error("Embedding API noto'g'ri natija qaytardi.");
    // 3072 dan kichik o'lchamdagi Gemini vektorlari normallashtirilmagan bo'ladi
    vectors = response.embeddings.map(item => {
      const values = Array.isArray(item?.values) ? item.values : [];
      const norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0)) || 1;
      return values.map(value => value / norm);
    });
  } else {
    const response = await openAiRequest("embeddings", {
      model: SEARCH_EMBEDDING_MODEL,
      input: texts,
      dimensions: SEARCH_EMBEDDING_DIMENSIONS,
      encoding_format: "float"
    }, timeoutMs);
    if (!Array.isArray(response.data) || response.data.length !== texts.length)
      throw new Error("Embedding API noto'g'ri natija qaytardi.");
    vectors = response.data.sort((left, right) => left.index - right.index)
      .map(item => item.embedding);
  }
  if (vectors.some(vector => !Array.isArray(vector) || vector.length !== SEARCH_EMBEDDING_DIMENSIONS ||
      vector.some(value => !Number.isFinite(value))))
    throw new Error("Embedding vektori noto'g'ri formatda.");
  return vectors;
}

async function cachedQueryEmbedding(query) {
  const normalized = canonicalQuery(query);
  const cacheId = searchQueryCacheId(query);
  const memoryCache = searchEmbeddingMemoryCache.get(cacheId);
  if (memoryCache) return memoryCache;
  const cached = await searchCache.findOne(
    { _id: cacheId, expiresAt: { $gt: new Date() }, embeddingModel: SEARCH_EMBEDDING_MODEL },
    { projection: { embedding: 1 } }
  );
  if (cached?.embedding) {
    rememberQueryEmbedding(cacheId, cached.embedding);
    return cached.embedding;
  }
  const embedding = (await createEmbeddings([normalized], SEARCH_QUERY_EMBEDDING_TIMEOUT_MS, "query"))[0];
  const now = new Date();
  await searchCache.updateOne(
    { _id: cacheId },
    {
      $set: { normalized, embedding, embeddingModel: SEARCH_EMBEDDING_MODEL, updatedAt: now, expiresAt: new Date(now.getTime() + 30 * 86400000) },
      $setOnInsert: { createdAt: now }
    },
    { upsert: true }
  );
  rememberQueryEmbedding(cacheId, embedding);
  return embedding;
}

function rememberQueryEmbedding(cacheId, embedding) {
  searchEmbeddingMemoryCache.delete(cacheId);
  searchEmbeddingMemoryCache.set(cacheId, embedding);
  if (searchEmbeddingMemoryCache.size > 500)
    searchEmbeddingMemoryCache.delete(searchEmbeddingMemoryCache.keys().next().value);
}

async function attachProductEmbedding(product) {
  const text = productSearchText(product, CATEGORIES);
  const hash = hashSearchText(`${SEARCH_EMBEDDING_MODEL}\0${text}`);
  if (product.searchEmbedding?.hash === hash &&
      product.searchEmbedding?.model === SEARCH_EMBEDDING_MODEL &&
      product.searchEmbedding?.vector?.length === SEARCH_EMBEDDING_DIMENSIONS) return product;
  let vector;
  try { [vector] = await createEmbeddings([text]); }
  catch (error) {
    // OpenAI ishlamasa ham mahsulot saqlanadi: qidiruv uni fuzzy qatlam orqali topadi,
    // embedding esa indexMissingEmbeddings() orqali API qayta ishlaganda yoziladi.
    console.warn(`Mahsulot embeddingi keyinroq yoziladi (${product.name}):`, error.message);
    return { ...product, searchEmbedding: null };
  }
  return {
    ...product,
    searchEmbedding: { model: SEARCH_EMBEDDING_MODEL, hash, vector, updatedAt: new Date() }
  };
}

// Embeddingi yo'q yoki eskirgan mahsulotlarni fon rejimida indekslaydi (har 30 daqiqada, kalit bo'lsa)
let indexingMissingEmbeddings = false;
async function indexMissingEmbeddings() {
  if (!AI_PROVIDER || indexingMissingEmbeddings || !products) return;
  indexingMissingEmbeddings = true;
  try {
    const list = await products.find({}, { projection: { "image.data": 0 } }).toArray();
    const pending = [];
    for (const product of list) {
      const text = productSearchText(product, CATEGORIES);
      const hash = hashSearchText(`${SEARCH_EMBEDDING_MODEL}\0${text}`);
      if (product.searchEmbedding?.hash === hash && product.searchEmbedding?.model === SEARCH_EMBEDDING_MODEL &&
          product.searchEmbedding?.vector?.length === SEARCH_EMBEDDING_DIMENSIONS) continue;
      pending.push({ id: product._id, text, hash });
    }
    for (let start = 0; start < pending.length; start += 50) {
      const batch = pending.slice(start, start + 50);
      const vectors = await createEmbeddings(batch.map(item => item.text));
      await Promise.all(batch.map((item, index) => products.updateOne({ _id: item.id }, {
        $set: { searchEmbedding: { model: SEARCH_EMBEDDING_MODEL, hash: item.hash, vector: vectors[index], updatedAt: new Date() } }
      })));
    }
    if (pending.length) {
      clearActiveProductsCache();
      console.log(`AI qidiruv indeksi: ${pending.length} ta mahsulot indekslandi.`);
    }
  } catch (error) {
    console.warn("AI qidiruv indeksini to'ldirish keyinga qoldirildi:", error.message);
  } finally {
    indexingMissingEmbeddings = false;
  }
}

async function correctSearchQuery(query, candidates) {
  const productsContext = candidates.slice(0, 20).map(product => ({
    name: product.name,
    category: CATEGORIES.find(category => category.id === product.cat)?.name || product.cat
  }));
  const systemPrompt = "Siz onlayn do'kon qidiruv yordamchisisiz. Xato yozilgan, lotin/kirill/rus/ingliz aralash so'rovni tuzating; ma'nosini saqlang va kategoriya ID sini faqat ro'yxatdan tanlang. Mahsulot nomlaridan mos atama topilsa, undan foydalaning. Faqat JSON qaytaring: {\"query\":\"...\",\"category\":\"category-id yoki null\"}. So'rovni mahsulot nomiga moslab o'zgartirmang, agar ma'nosi aniq bo'lmasa query ni asl holiga yaqin qoldiring.";
  const userMessage = JSON.stringify({
    query: String(query).slice(0, 100),
    categories: CATEGORIES.map(category => ({ id: category.id, name: category.name })),
    availableProducts: productsContext
  });
  let content;
  if (AI_PROVIDER === "gemini") {
    const response = await geminiRequest(`models/${SEARCH_LLM_MODEL}:generateContent`, {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: userMessage }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 1024, responseMimeType: "application/json" }
    }, SEARCH_LLM_TIMEOUT_MS);
    const parts = response.candidates?.[0]?.content?.parts;
    if (Array.isArray(parts)) content = parts.filter(part => !part.thought && typeof part.text === "string").map(part => part.text).join("");
  } else {
    const response = await openAiRequest("chat/completions", {
      model: SEARCH_LLM_MODEL,
      temperature: 0,
      max_tokens: 120,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userMessage }
      ]
    }, SEARCH_LLM_TIMEOUT_MS);
    content = response.choices?.[0]?.message?.content;
  }
  if (typeof content !== "string") throw new Error("LLM so'rovni tuzatish javobi bo'sh.");
  let result;
  try { result = JSON.parse(content); }
  catch { throw new Error("LLM so'rovni tuzatish javobi JSON emas."); }
  const correctedQuery = typeof result.query === "string" ? result.query.trim().slice(0, 100) : "";
  const category = CATEGORIES.some(item => item.id === result.category) ? result.category : null;
  if (correctedQuery.length < 2) throw new Error("LLM tuzatilgan qidiruv so'rovini bermadi.");
  return { query: correctedQuery, category };
}

const promoOut = p => ({
  code: p.code, type: p.type, value: p.value, active: !!p.active,
  expiresAt: p.expiresAt || null, maxUses: p.maxUses ?? null, usedCount: p.usedCount || 0,
  perUserLimit: p.perUserLimit ?? null, minOrderAmount: p.minOrderAmount || 0,
  firstOrderOnly: p.firstOrderOnly || p.code === "XARID10", created: p.created
});

function readSlide(body) {
  const title = String(body.title || "").trim().slice(0, 100);
  const description = String(body.description || "").trim().slice(0, 300);
  const category = String(body.category || "");
  if (!title) throw new Error("Slayd sarlavhasini kiriting.");
  if (!description) throw new Error("Slayd izohini kiriting.");
  if (category && !CATEGORIES.some(c => c.id === category)) throw new Error("Kategoriya noto'g'ri.");
  return { title, description, category: category || null };
}

function readPromo(body) {
  const code = String(body.code || "").trim().toUpperCase();
  const type = String(body.type || "");
  const value = Number(body.value);
  if (!/^[A-Z0-9_-]{3,24}$/.test(code)) throw new Error("Kod 3–24 ta lotin harfi, raqam, _ yoki - dan iborat bo'lsin.");
  if (!["percent", "fixed"].includes(type)) throw new Error("Chegirma turini tanlang.");
  if (!Number.isFinite(value) || value <= 0 || (type === "percent" && value > 100))
    throw new Error(type === "percent" ? "Foiz 1 dan 100 gacha bo'lishi kerak." : "Chegirma summasi noto'g'ri.");
  const maxUses = body.maxUses === "" || body.maxUses == null ? null : Number(body.maxUses);
  if (maxUses !== null && (!Number.isSafeInteger(maxUses) || maxUses < 1))
    throw new Error("Foydalanish limiti kamida 1 bo'lishi kerak.");
  const perUserLimit = body.perUserLimit === "" || body.perUserLimit == null ? null : Number(body.perUserLimit);
  if (perUserLimit !== null && (!Number.isSafeInteger(perUserLimit) || perUserLimit < 1))
    throw new Error("Har bir foydalanuvchi limiti kamida 1 bo'lishi kerak.");
  const minOrderAmount = body.minOrderAmount === "" || body.minOrderAmount == null ? 0 : Number(body.minOrderAmount);
  if (!Number.isSafeInteger(minOrderAmount) || minOrderAmount < 0)
    throw new Error("Minimal xarid summasi 0 yoki undan katta butun son bo'lishi kerak.");
  const expiresAt = body.expiresAt ? new Date(body.expiresAt) : null;
  if (expiresAt && !Number.isFinite(expiresAt.getTime())) throw new Error("Tugash sanasi noto'g'ri.");
  if (expiresAt && expiresAt <= new Date()) throw new Error("Tugash sanasi kelajakda bo'lishi kerak.");
  return {
    code, type, value: type === "fixed" ? Math.round(value) : Math.round(value * 100) / 100,
    maxUses, perUserLimit: code === "XARID10" ? 1 : perUserLimit,
    minOrderAmount, expiresAt, firstOrderOnly: code === "XARID10"
  };
}

function telegramPromoExpiry(value) {
  if (value === "-") return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date("invalid");
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
    ? new Date(`${value}T23:59:59.999+05:00`) : new Date("invalid");
}

function promoFilter(code, now = new Date()) {
  return {
    code, active: true,
    $and: [
      { $or: [{ expiresAt: null }, { expiresAt: { $exists: false } }, { expiresAt: { $gt: now } }] },
      { $or: [{ maxUses: null }, { maxUses: { $exists: false } }, { $expr: { $lt: ["$usedCount", "$maxUses"] } }] }
    ]
  };
}

async function reservePromoUserUse(promo, userId) {
  const key = `${promo.code}:${userId}`;
  const perUserLimit = promo.code === "XARID10" ? 1 : promo.perUserLimit ?? null;
  const existing = await promoUses.findOne({ _id: key }, { projection: { uses: 1 } });
  if (existing) {
    const result = await promoUses.updateOne(
      { _id: key, ...(perUserLimit === null ? {} : { uses: { $lt: perUserLimit } }) },
      { $inc: { uses: 1 } }
    );
    return result.modifiedCount > 0;
  }

  const priorUses = await orders.countDocuments({ userId, promo: promo.code });
  if (perUserLimit !== null && priorUses >= perUserLimit) return false;
  try {
    await promoUses.insertOne({ _id: key, code: promo.code, userId, uses: priorUses + 1 });
    return true;
  } catch (error) {
    if (error.code !== 11000) throw error;
    const result = await promoUses.updateOne(
      { _id: key, ...(perUserLimit === null ? {} : { uses: { $lt: perUserLimit } }) },
      { $inc: { uses: 1 } }
    );
    return result.modifiedCount > 0;
  }
}

async function releasePromoUserUse(promo, userId) {
  await promoUses.updateOne({ _id: `${promo.code}:${userId}`, uses: { $gt: 0 } }, { $inc: { uses: -1 } });
}

async function highestPromoUserUses(code) {
  const [orderUses, reservedUses] = await Promise.all([
    orders.aggregate([
      { $match: { promo: code } },
      { $group: { _id: "$userId", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 1 }
    ]).toArray(),
    promoUses.aggregate([
      { $match: { code } },
      { $group: { _id: null, maxUses: { $max: "$uses" } } }
    ]).toArray()
  ]);
  return Math.max(orderUses[0]?.count || 0, reservedUses[0]?.maxUses || 0);
}

// Rasm havolasidagi ?v= rasm almashganda o'zgaradi, shuning uchun brauzer uni uzoq saqlashi mumkin
const imageVersion = data => crypto.createHash("sha256").update(data).digest("hex").slice(0, 16);
const imageUrl = (kind, id, image) =>
  image ? `/api/${kind}/${id}/image${image.v ? `?v=${image.v}` : ""}` : null;
const IMAGE_CACHE_MAX_BYTES = 48 * 1024 * 1024; // Render bepul tarifida jami 512 MB xotira bor
const imageCache = new Map();
const imageLoads = new Map();
let imageCacheBytes = 0;
function cachedImage(key) {
  const entry = imageCache.get(key);
  if (entry) { imageCache.delete(key); imageCache.set(key, entry); }
  return entry;
}
function rememberImage(key, entry) {
  if (imageCache.has(key)) return;
  imageCache.set(key, entry);
  imageCacheBytes += entry.body.length;
  for (const [oldKey, old] of imageCache) {
    if (imageCacheBytes <= IMAGE_CACHE_MAX_BYTES) break;
    imageCache.delete(oldKey);
    imageCacheBytes -= old.body.length;
  }
}
// Bazadan bir vaqtda o'qiladigan rasmlar soni cheklanadi: sahifa yuzlab rasmni birdan so'rasa,
// xotira (Render bepul tarifida 512 MB) to'lib server qayta ishga tushmasin — qolganlari navbatda kutadi.
const IMAGE_LOAD_CONCURRENCY = 6;
let imageLoadsActive = 0;
const imageLoadQueue = [];
async function withImageSlot(task) {
  if (imageLoadsActive >= IMAGE_LOAD_CONCURRENCY) await new Promise(resolve => imageLoadQueue.push(resolve));
  imageLoadsActive++;
  try { return await task(); }
  finally {
    imageLoadsActive--;
    imageLoadQueue.shift()?.();
  }
}
async function loadImage(collection, kind, id) {
  const doc = await withImageSlot(() => collection.findOne({ _id: id }, { projection: { image: 1 } }));
  if (!doc?.image?.data) return null;
  const { contentType, data } = doc.image;
  const v = doc.image.v || imageVersion(data);
  if (!doc.image.v)
    await collection.updateOne({ _id: id, "image.data": { $exists: true }, "image.v": { $exists: false } }, { $set: { "image.v": v } });
  const entry = { contentType, v, body: Buffer.from(data, "base64") };
  rememberImage(`${kind}:${id}:${v}`, entry);
  return entry;
}
async function sendImage(req, res, collection, kind, id) {
  const requested = typeof req.query.v === "string" ? req.query.v : "";
  let entry = requested ? cachedImage(`${kind}:${id}:${requested}`) : null;
  if (!entry) {
    const doc = await collection.findOne({ _id: id }, { projection: { "image.v": 1 } });
    if (!doc?.image) return res.status(404).end();
    entry = doc.image.v ? cachedImage(`${kind}:${id}:${doc.image.v}`) : null;
    if (!entry) {
      // Bir vaqtda kelgan bir xil so'rovlar rasmni bazadan bir marta o'qiydi
      const loadKey = `${kind}:${id}`;
      let load = imageLoads.get(loadKey);
      if (!load) {
        load = loadImage(collection, kind, id).finally(() => imageLoads.delete(loadKey));
        imageLoads.set(loadKey, load);
      }
      entry = await load;
      if (!entry) return res.status(404).end();
    }
  }
  res.set({
    "Content-Type": entry.contentType,
    ETag: `"${entry.v}"`,
    "Cache-Control": requested === entry.v ? "public, max-age=31536000, immutable" : "no-cache"
  });
  res.send(entry.body);
}

function readSlideImage(value) {
  if (typeof value !== "string") throw new Error("Slayd rasmi noto'g'ri.");
  const match = value.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) throw new Error("JPG, PNG yoki WebP rasm tanlang.");
  const data = Buffer.from(match[2], "base64");
  if (!data.length || data.length > MAX_SLIDE_IMAGE_BYTES || data.toString("base64") !== match[2])
    throw new Error("Rasm hajmi 5 MB dan oshmasligi kerak.");
  const validSignature = match[1] === "image/jpeg"
    ? data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff
    : match[1] === "image/png"
      ? data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      : data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP";
  if (!validSignature) throw new Error("Rasm faylining formati noto'g'ri.");
  return { contentType: match[1], data: match[2], v: imageVersion(match[2]) };
}

function makeUserCode() {
  const chars = [
    ...Array.from({ length: 5 }, () => USER_CODE_ALPHABET[crypto.randomInt(USER_CODE_ALPHABET.length)]),
    USER_CODE_LETTERS[crypto.randomInt(USER_CODE_LETTERS.length)],
    USER_CODE_DIGITS[crypto.randomInt(USER_CODE_DIGITS.length)]
  ];
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

async function nextUserCode() {
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = makeUserCode();
    if (!(await users.findOne({ userCode: code }, { projection: { _id: 1 } }))) return code;
  }
  throw new Error("Foydalanuvchi ID raqamini yaratib bo'lmadi.");
}

async function migrateUserCodes() {
  for await (const user of users.find({ userCode: { $not: USER_CODE_PATTERN } }, { projection: { _id: 1, userCode: 1 } })) {
    let assigned = false;
    const filter = user.userCode
      ? { _id: user._id, userCode: user.userCode }
      : { _id: user._id, userCode: { $exists: false } };
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        const result = await users.updateOne(filter, { $set: { userCode: await nextUserCode() } });
        if (!result.matchedCount) { assigned = true; break; }
        assigned = true;
        break;
      } catch (e) {
        if (e.code !== 11000) throw e;
      }
    }
    if (!assigned) throw new Error("Mavjud foydalanuvchiga ID berib bo'lmadi.");
  }
  await users.createIndex({ userCode: 1 }, { unique: true });
}

async function nextProductId() {
  const r = await counters.findOneAndUpdate({ _id: "products" }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" });
  return r.seq;
}

// ---- Buyurtmani Telegramga yuborish (muvaffaqiyatsiz bo'lsa qayta uriniladi) ----
const sending = new Set();
async function orderTelegramTargets(order, { blockedToAdmin = false } = {}) {
  const productIds = order.items.map(item => item.id);
  const productList = await products.find({ _id: { $in: productIds } }, {
    projection: { _id: 1, sellerId: 1, sellerStoreName: 1 }
  }).toArray();
  const productById = new Map(productList.map(product => [product._id, product]));
  const sellerIds = [...new Set(order.items.map(item =>
    item.sellerId || productById.get(item.id)?.sellerId
  ).filter(Boolean).map(String))].map(id => new ObjectId(id));
  const sellerList = sellerIds.length
    ? await sellers.find({ _id: { $in: sellerIds } }, {
      projection: { storeName: 1, telegramChatId: 1, status: 1 }
    }).toArray()
    : [];
  const sellerById = new Map(sellerList.map(seller => [String(seller._id), seller]));
  const groups = new Map();
  for (const item of order.items) {
    const product = productById.get(item.id);
    const sellerId = item.sellerId || product?.sellerId;
    if (!sellerId) {
      const group = groups.get("admin") || { key: "admin", chatId: TG_CHAT, kind: "admin", items: [] };
      group.items.push(item);
      groups.set("admin", group);
      continue;
    }
    const seller = sellerById.get(String(sellerId));
    if (blockedToAdmin && seller?.status === "blocked") {
      // Bloklashdan oldin berilgan buyurtma yo'qolmasin: uni admin ko'rib chiqadi
      const key = `blocked:${seller._id}`;
      const group = groups.get(key) || {
        key, chatId: TG_CHAT, kind: "seller", storeName: `${seller.storeName} (bloklangan)`, items: []
      };
      group.items.push(item);
      groups.set(key, group);
      continue;
    }
    if (!seller || seller.status !== "approved" || !seller.telegramChatId)
      throw new Error(`Sotuvchi Telegram botini ulab bo'lmagan: ${item.sellerStoreName || product?.sellerStoreName || seller?.storeName || sellerId}`);
    const key = `seller:${seller._id}`;
    const group = groups.get(key) || {
      key, chatId: seller.telegramChatId, kind: "seller",
      storeName: item.sellerStoreName || product?.sellerStoreName || seller.storeName, items: []
    };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()];
}

const TELEGRAM_STATUS_ICONS = {
  "Qabul qilindi": "🛍", "Yig'ilmoqda": "📦", "Yo'lda": "🚚", "Yetkazildi": "✔️", "Bekor qilindi": "❌"
};
const telegramStatus = status => `${TELEGRAM_STATUS_ICONS[status] || "🔔"} ${status}`;
// Telegram sanalari Toshkent vaqtida: 18.12.2026 19:54
function telegramDate(value, withTime = true) {
  const date = new Date(new Date(value).getTime() + 5 * 60 * 60 * 1000);
  const pad = number => String(number).padStart(2, "0");
  const day = `${pad(date.getUTCDate())}.${pad(date.getUTCMonth() + 1)}.${date.getUTCFullYear()}`;
  return withTime ? `${day} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}` : day;
}
// Joriy holat yashil, bekor qilish qizil, qolganlari rangsiz; ikki ustunli tartib
function orderStatusKeyboard(type, order) {
  const buttons = STATUSES.map((status, index) => telegramButton(
    order.status === status ? `✓ ${status}` : status,
    TELEGRAM_STATUS_ICONS[status],
    {
      callback_data: `${type}:${order._id}:${index}`,
      ...(order.status === status ? { style: "success" } : status === "Bekor qilindi" ? { style: "danger" } : {})
    }
  ));
  return { inline_keyboard: telegramButtonRows(buttons, 2) };
}
function telegramOrderCustomer(order) {
  return `👤 <b>${tgEsc(order.name)}</b>\n` +
    `📞 <code>${tgEsc(order.phone)}</code>${order.phoneVerified ? " · ✔️ tasdiqlangan" : ""}\n` +
    `📍 ${tgEsc(order.city)}, ${tgEsc(order.addr)}${orderMapLink(order)}\n` +
    `💳 ${tgEsc(order.pay)}${order.promo ? ` · 🏷 <code>${tgEsc(order.promo)}</code>` : ""}`;
}
const telegramOrderLine = item => `• ${tgEsc(item.name)} × ${item.q} — <b>${fmtSum(item.price * item.q)}</b>`;
// Uzun buyurtma Telegram chegarasidan oshsa, bir nechta xabarga bo'linadi; tugmalar oxirgisida turadi
async function sendOrderParts(chatId, header, lines, footer, replyMarkup) {
  const parts = [header];
  for (const line of lines) {
    const last = parts.length - 1;
    if (parts[last].length + line.length + footer.length > 3800) parts.push(line);
    else parts[last] += `${parts[last] === header || !parts[last] ? "" : "\n"}${line}`;
  }
  parts[parts.length - 1] += footer;
  for (let index = 0; index < parts.length; index++)
    await tgCall("sendMessage", {
      chat_id: chatId, text: parts[index], ...(index === parts.length - 1 ? { reply_markup: replyMarkup } : {})
    });
}
// Matn chegarasiga sig'maydigan mahsulotlar soni ko'rsatiladi, buyurtma boshqarish tugmalari saqlanadi
function fitOrderLines(lines, budget) {
  let text = "", shown = 0;
  for (const line of lines) {
    if (text.length + line.length > budget) break;
    text += `${text ? "\n" : ""}${line}`;
    shown++;
  }
  return shown < lines.length ? `${text}\n... va yana ${lines.length - shown} ta mahsulot` : text;
}

async function sendOrderToTelegram(o) {
  if (sending.has(o._id)) return;
  sending.add(o._id);
  try {
    const targets = await orderTelegramTargets(o, { blockedToAdmin: true });
    for (const target of targets) {
      const current = await orders.findOne({ _id: o._id }, { projection: { tgSentTo: 1 } });
      if (current?.tgSentTo?.includes(target.key)) continue;
      const lines = target.items.map(telegramOrderLine);
      const subtotal = target.items.reduce((sum, item) => sum + item.price * item.q, 0);
      const title = `🔔 <b>Yangi buyurtma</b> · <code>${o._id}</code>` +
        (target.kind === "seller" ? `\n🏪 ${tgEsc(target.storeName)}` : "");
      const header = `${title}\n📅 ${telegramDate(o.created || new Date())}\n\n${telegramOrderCustomer(o)}\n\n📦 <b>Mahsulotlar</b>\n`;
      const footer = `\n\n💸 Jami: <b>${fmtSum(subtotal)}</b>`;
      const toSeller = target.kind === "seller" && target.key.startsWith("seller:");
      const replyMarkup = orderStatusKeyboard(toSeller ? "so" : "ord", o);
      try {
        await sendOrderParts(target.chatId, header, lines, footer, replyMarkup);
      } catch (error) {
        // Sotuvchi botni bloklagan bo'lsa, buyurtma yo'qolmasligi uchun adminga yuboriladi
        if (!toSeller || error.tgStatus !== 403) throw error;
        await sendOrderParts(TG_CHAT, `⚠️ <b>Sotuvchi botni bloklagan</b> — buyurtmani unga o'zingiz yetkazing.\n\n${header}`, lines,
          footer, orderStatusKeyboard("ord", o));
      }
      await orders.updateOne({ _id: o._id }, { $addToSet: { tgSentTo: target.key } });
    }
    await orders.updateOne({ _id: o._id }, { $set: { tgSent: true } });
  } finally {
    sending.delete(o._id);
  }
}

function telegramSellerApplicationText(seller, result = "") {
  return `🏪 <b>Yangi sotuvchi arizasi</b>\n\n` +
    `🏬 <b>${tgEsc(seller.storeName)}</b>\n` +
    `👤 ${tgEsc(seller.name)}\n` +
    `📩 ${tgEsc(seller.email)}\n` +
    `📞 <code>${tgEsc(seller.phone)}</code>\n` +
    `📍 ${tgEsc(seller.address)}` +
    (result ? `\n\n${result}` : "\n\n<i>Arizani ko'rib chiqing:</i>");
}
const sellerApplicationsSending = new Set();
async function notifySellerApplication(seller) {
  if (sellerApplicationsSending.has(String(seller._id))) return;
  sellerApplicationsSending.add(String(seller._id));
  try {
    const sent = await tgCall("sendMessage", {
      chat_id: TG_CHAT,
      text: telegramSellerApplicationText(seller),
      reply_markup: {
        inline_keyboard: [[
          telegramButton("Tasdiqlash", "✔️", { callback_data: `seller:${seller._id}:approve`, style: "success" }),
          telegramButton("Rad etish", "❌", { callback_data: `seller:${seller._id}:reject`, style: "danger" })
        ]]
      }
    });
    await sellers.updateOne({ _id: seller._id, status: "pending" }, {
      $set: {
        telegramApplicationNotifiedAt: new Date(),
        telegramApplicationChatId: String(TG_CHAT),
        telegramApplicationMessageId: sent.result.message_id
      }
    });
    try {
      await tgCall("pinChatMessage", {
        chat_id: TG_CHAT, message_id: sent.result.message_id, disable_notification: true
      });
    } catch (error) {
      console.warn("Yangi sotuvchi xabarini pin qilib bo'lmadi:", error.message);
    }
  } finally {
    sellerApplicationsSending.delete(String(seller._id));
  }
}
async function flushSellerApplications() {
  try {
    const pending = await sellers.find({
      status: "pending", telegramApplicationNotifiedAt: { $exists: false }
    }).sort({ created: 1 }).limit(20).toArray();
    for (const seller of pending) {
      try { await notifySellerApplication(seller); }
      catch (error) { console.warn("Sotuvchi arizasi Telegramga yuborilmadi:", error.message); }
    }
  } catch (error) {
    console.warn("Sotuvchi arizalarini Telegramdan olishda xatolik:", error.message);
  }
}
async function flushTelegram() {
  try {
    const list = await orders.find({ tgSent: false }).sort({ created: 1 }).limit(20).toArray();
    for (const o of list) {
      try { await sendOrderToTelegram(o); }
      catch (e) { console.warn(`${o._id} Telegramga yuborilmadi (keyin qayta uriniladi):`, e.message); }
    }
  } catch (e) {
    console.warn("Telegramga yuborib bo'lmadi (keyin qayta uriniladi):", e.message);
  }
}

const telegramSearches = new Map();
const telegramPromoFlows = new Set();
const telegramMessageFlows = new Map();
const telegramBroadcastFlows = new Set();
const telegramBroadcastDrafts = new Map();
const telegramSellerFlows = new Map();
// Menyu ranglari: qizil — asosiy/yaratish amali, yashil — qidiruv va ko'rish, rangsiz — yordamchi amallar
const telegramKeyboard = {
  keyboard: [
    [
      telegramButton(TELEGRAM_USER_BUTTON, "👤", { style: "success" }),
      telegramButton(TELEGRAM_ORDER_BUTTON, "📦", { style: "success" })
    ],
    [telegramButton(TELEGRAM_REPORT_BUTTON, "📊", { style: TG_BRAND_STYLE })],
    [telegramButton(TELEGRAM_PROMOS_BUTTON, "🏷"), telegramButton(TELEGRAM_ADD_PROMO_BUTTON, "➕")],
    [telegramButton(TELEGRAM_BROADCAST_BUTTON, "📣"), telegramButton(TELEGRAM_MESSAGE_STATS_BUTTON, "📩")]
  ],
  resize_keyboard: true,
  is_persistent: true,
  input_field_placeholder: "Admin panel: amalni tanlang"
};
const telegramSellerKeyboard = {
  keyboard: [
    [telegramButton(TELEGRAM_SELLER_PRODUCTS_BUTTON, "🛍", { style: TG_BRAND_STYLE })],
    [
      telegramButton(TELEGRAM_SELLER_PRODUCT_SEARCH_BUTTON, "🆔", { style: "success" }),
      telegramButton(TELEGRAM_SELLER_ORDER_SEARCH_BUTTON, "📦", { style: "success" })
    ],
    [telegramButton(TELEGRAM_SELLER_HOME_BUTTON, "🏪")]
  ],
  resize_keyboard: true,
  is_persistent: true,
  input_field_placeholder: "Sotuvchi kabineti"
};
const telegramCustomerKeyboard = {
  keyboard: [
    [telegramButton(TELEGRAM_CUSTOMER_PRODUCTS_BUTTON, "🛍", { style: TG_BRAND_STYLE })],
    [
      telegramButton(TELEGRAM_CUSTOMER_SEARCH_BUTTON, "🔎", { style: "success" }),
      telegramButton(TELEGRAM_CUSTOMER_ORDERS_BUTTON, "🚚", { style: "success" })
    ],
    [telegramButton(TELEGRAM_CUSTOMER_HELP_BUTTON, "💬")]
  ],
  resize_keyboard: true,
  is_persistent: true,
  input_field_placeholder: "Mahsulot nomini yozing yoki menyudan tanlang"
};
// Xodim chatining joriy bo'limi: "admin" | "seller"; yozuv yo'q bo'lsa — do'kon (xaridor menyusi).
// Server qayta ishga tushsa do'kon menyusidan boshlanadi; bo'lim tugmalari matni bo'yicha baribir taniladi.
const telegramChatModes = new Map();
const telegramSectionButtons = (isAdmin, isSeller) => [
  ...(isAdmin ? [telegramButton(TELEGRAM_ADMIN_SECTION_BUTTON, "📊")] : []),
  ...(isSeller ? [telegramButton(TELEGRAM_SELLER_SECTION_BUTTON, "🏪")] : [])
];
const telegramStaffKeyboards = new Map();
function telegramStaffKeyboard(section, isAdmin, isSeller) {
  const key = `${section}:${isAdmin}:${isSeller}`;
  if (telegramStaffKeyboards.has(key)) return telegramStaffKeyboards.get(key);
  const back = telegramButton(TELEGRAM_SHOP_MENU_BUTTON, "⬅️");
  let keyboard;
  if (section === "admin")
    keyboard = { ...telegramKeyboard, keyboard: [...telegramKeyboard.keyboard, [back, ...telegramSectionButtons(false, isSeller)]] };
  else if (section === "seller")
    keyboard = { ...telegramSellerKeyboard, keyboard: [...telegramSellerKeyboard.keyboard, [back, ...telegramSectionButtons(isAdmin, false)]] };
  else
    keyboard = { ...telegramCustomerKeyboard, keyboard: [...telegramCustomerKeyboard.keyboard, telegramSectionButtons(isAdmin, isSeller)] };
  telegramStaffKeyboards.set(key, keyboard);
  return keyboard;
}
async function defaultTelegramKeyboard(chatId, fallback) {
  const seller = await sellers.findOne({
    telegramChatId: String(chatId), status: "approved"
  }, { projection: { _id: 1 } });
  const isAdmin = String(chatId) === TG_ADMIN_ID;
  if (!isAdmin && !seller) return fallback;
  const mode = telegramChatModes.get(String(chatId));
  if (mode === "admin" && isAdmin) return telegramStaffKeyboard("admin", isAdmin, !!seller);
  if (mode === "seller" && seller) return telegramStaffKeyboard("seller", isAdmin, true);
  return telegramStaffKeyboard("shop", isAdmin, !!seller);
}
const telegramSend = async (chatId, text, replyMarkup = null) =>
  tgCall("sendMessage", {
    chat_id: chatId,
    text,
    reply_markup: replyMarkup || await defaultTelegramKeyboard(chatId, telegramCustomerKeyboard)
  });
const telegramSellerSend = async (chatId, text, replyMarkup = null) =>
  tgCall("sendMessage", {
    chat_id: chatId,
    text,
    reply_markup: replyMarkup || await defaultTelegramKeyboard(chatId, telegramSellerKeyboard)
  });
const telegramCustomerSearches = new Map();

function telegramShopEmoji(categoryId) {
  return ({
    elektronika: "🖥", texnika: "⚡️", kiyim: "⭐️", poyabzal: "🚚",
    uy: "🏬", gozallik: "😍", bolalar: "🎁", sport: "⚽️", oziq: "🪙"
  })[categoryId] || "🛒";
}

// Bosilmaydigan oraliq tugma (masalan, sahifa raqami): callback handleTelegramCallback boshida jim javob oladi
const telegramNoopButton = text => ({ text, callback_data: "noop" });
// Sahifalash qatori: ⬅️ Oldingi · 2/5 · Keyingi ➡️
function telegramPagerRow(page, pageCount, dataForPage) {
  if (pageCount <= 1) return null;
  return [
    page > 0 ? telegramButton("Oldingi", "⬅️", { callback_data: dataForPage(page - 1) }) : telegramNoopButton("·"),
    telegramNoopButton(`${page + 1} / ${pageCount}`),
    page + 1 < pageCount
      ? telegramButton("Keyingi", "➡️", { callback_data: dataForPage(page + 1), style: "success" })
      : telegramNoopButton("·")
  ];
}
const telegramShortText = (value, limit) => value.length > limit ? `${value.slice(0, limit - 1).trim()}…` : value;
// Mahsulot tugmasi: nom, narx va chegirma bitta qatorda; tugagan mahsulot belgilanadi
function telegramProductButton(product, callbackData) {
  const discount = product.old > product.price ? Math.round((1 - product.price / product.old) * 100) : 0;
  const label = `${telegramShortText(product.name, 26)} · ${fmtSum(product.price)}${discount ? ` −${discount}%` : ""}`;
  return telegramButton(label, product.stock > 0 ? telegramShopEmoji(product.cat) : "🚫", { callback_data: callbackData });
}

async function showTelegramCustomerCategories(chatId, messageId = null) {
  const available = new Set(await products.distinct("cat", { active: true }));
  const categories = CATEGORIES.filter(category => available.has(category.id));
  const keyboard = categories.length ? [[telegramButton("Barcha mahsulotlar", "🛍", {
    callback_data: "shop:category:all:0", style: TG_BRAND_STYLE
  })]] : [];
  for (let index = 0; index < categories.length; index += 2) {
    keyboard.push(categories.slice(index, index + 2).map(category =>
      telegramButton(category.name, telegramShopEmoji(category.id), {
        callback_data: `shop:category:${category.id}:0`
      })
    ));
  }
  if (SITE_BASE_URL) {
    keyboard.push([TELEGRAM_MINI_APP_URL
      ? telegramButton("Ilovada ochish", "🛒", { web_app: { url: TELEGRAM_MINI_APP_URL }, style: "success" })
      : telegramButton("Saytni ochish", "🌐", { url: SITE_BASE_URL, style: "success" })]);
  }
  const replyMarkup = keyboard.length || messageId ? { inline_keyboard: keyboard }
    : await defaultTelegramKeyboard(chatId, telegramCustomerKeyboard);
  const text = categories.length
    ? "🛍 <b>Katalog</b>\n\nQaysi bo'limni ko'ramiz? Bo'limni tanlang yoki barcha mahsulotlarni oching.\n\n" +
      "🚚 <i>Farg'ona bo'ylab 1 kunda yetkazamiz · 200 000 so'mdan bepul</i>"
    : "🛍 <b>Katalog</b>\n\nHozircha faol mahsulotlar yo'q. Tez orada qo'shiladi!";
  if (messageId) {
    await tgCall("editMessageText", { chat_id: chatId, message_id: messageId, text, reply_markup: replyMarkup });
  } else {
    await telegramSend(chatId, text, replyMarkup);
  }
}

async function showTelegramCustomerProducts(chatId, categoryId, page = 0, messageId = null) {
  if (categoryId !== "all" && !CATEGORIES.some(category => category.id === categoryId))
    throw new Error("Telegram katalog kategoriyasi noto'g'ri.");
  const filter = { active: true, ...(categoryId === "all" ? {} : { cat: categoryId }) };
  const pageSize = 8;
  const total = await products.countDocuments(filter);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.max(0, Math.min(Number(page) || 0, pageCount - 1));
  const list = await products.find(filter, { projection: PRODUCT_LIST_PROJECTION }).sort({ sold: -1, _id: 1 })
    .skip(currentPage * pageSize).limit(pageSize).toArray();
  const categoryName = CATEGORIES.find(category => category.id === categoryId)?.name || "Barcha mahsulotlar";
  const inStock = list.filter(product => product.stock > 0).length;
  const text = list.length
    ? `${telegramShopEmoji(categoryId)} <b>${tgEsc(categoryName)}</b>\n` +
      `<i>${total} ta mahsulot · ko'p sotilganlari tepada</i>\n\n` +
      "Mahsulotni tanlang — narxi, tavsifi va sotib olish tugmasi ochiladi." +
      (inStock < list.length ? "\n\n🚫 <i>— hozircha tugagan mahsulot</i>" : "")
    : `${telegramShopEmoji(categoryId)} <b>${tgEsc(categoryName)}</b>\n\nBu bo'limda hozircha mahsulot yo'q. Boshqa bo'limni ko'ring.`;
  const keyboard = list.map(product =>
    [telegramProductButton(product, `shop:product:${product._id}:${categoryId}:${currentPage}`)]);
  const pager = telegramPagerRow(currentPage, pageCount, target => `shop:category:${categoryId}:${target}`);
  if (pager) keyboard.push(pager);
  keyboard.push([telegramButton("Bo'limlar", "⬅️", { callback_data: "shop:categories" })]);
  const replyMarkup = { inline_keyboard: keyboard };
  if (messageId) {
    await tgCall("editMessageText", { chat_id: chatId, message_id: messageId, text, reply_markup: replyMarkup });
  } else {
    await telegramSend(chatId, text, replyMarkup);
  }
}

async function showTelegramCustomerProduct(chatId, productId, messageId = null, backCategory = null, backPage = 0) {
  const product = await products.findOne({ _id: Number(productId), active: true });
  if (!product) {
    const payload = {
      chat_id: chatId,
      text: "⚠️ <b>Mahsulot topilmadi</b>\n\nBu mahsulot sotuvdan olingan. Boshqa mahsulotlarni ko'ring.",
      reply_markup: { inline_keyboard: [[telegramButton("Katalog", "🛍", {
        callback_data: "shop:categories", style: TG_BRAND_STYLE
      })]] }
    };
    if (messageId) await tgCall("editMessageText", { ...payload, message_id: messageId });
    else await tgCall("sendMessage", payload);
    return;
  }
  const categoryName = CATEGORIES.find(category => category.id === product.cat)?.name || product.cat;
  const discount = product.old > product.price ? Math.round((1 - product.price / product.old) * 100) : 0;
  const text = `${telegramShopEmoji(product.cat)} <i>${tgEsc(categoryName)}</i>\n` +
    `<b>${tgEsc(product.name)}</b>\n\n` +
    `💸 <b>${fmtSum(product.price)}</b>` +
    (discount ? `  <s>${fmtSum(product.old)}</s>  · <b>−${discount}%</b>` : "") + "\n" +
    `⭐️ ${product.rating || "—"} · ${product.sold || 0} ta sotilgan\n` +
    (product.stock > 0 ? `✔️ Sotuvda bor · ${product.stock} dona` : "❌ <i>Hozircha tugagan</i>") +
    (product.descr ? `\n\n<blockquote expandable>${tgEsc(product.descr)}</blockquote>` : "") +
    `\n\n🚚 <i>1 kunda yetkazish · 200 000 so'mdan bepul</i>`;
  const keyboard = [];
  if (product.stock > 0 && SITE_BASE_URL) {
    keyboard.push([telegramButton("Sotib olish", "🛒", {
      ...(TELEGRAM_MINI_APP_URL
        ? { web_app: { url: telegramMiniAppUrl(`p=${product._id}`) } }
        : { url: telegramProductUrl(product._id) }),
      style: TG_BRAND_STYLE
    })]);
  }
  keyboard.push([
    telegramButton("Ortga", "⬅️", { callback_data: `shop:category:${backCategory || product.cat}:${backPage}` }),
    telegramButton("Bo'limlar", "🛍", { callback_data: "shop:categories" })
  ]);
  const payload = { chat_id: chatId, text, reply_markup: { inline_keyboard: keyboard } };
  if (messageId) await tgCall("editMessageText", { ...payload, message_id: messageId });
  else await tgCall("sendMessage", payload);
}

async function handleTelegramCustomerCallback(callback) {
  const chat = callback.message?.chat;
  const chatId = String(chat?.id || "");
  if (chat?.type !== "private" || String(callback.from?.id) !== chatId ||
      chatId === TG_ADMIN_ID) {
    await tgCall("answerCallbackQuery", {
      callback_query_id: callback.id, text: "Bu katalog tugmasidan foydalanishga ruxsat yo'q."
    });
    return;
  }
  const seller = await sellers.findOne({ telegramChatId: chatId, status: "approved" }, { projection: { _id: 1 } });
  if (seller) {
    await tgCall("answerCallbackQuery", {
      callback_query_id: callback.id, text: "Katalog tugmasi xaridorlar uchun."
    });
    return;
  }
  const parts = String(callback.data || "").split(":");
  const validCategory = parts[1] === "category" && parts.length === 4 &&
    /^\d+$/.test(parts[3]) &&
    (parts[2] === "all" || CATEGORIES.some(category => category.id === parts[2]));
  const validProduct = parts[1] === "product" && /^\d{1,12}$/.test(parts[2]) &&
    (parts.length === 3 || (parts.length === 5 && /^\d{1,6}$/.test(parts[4]) &&
      (parts[3] === "all" || CATEGORIES.some(category => category.id === parts[3]))));
  const validStaticAction = ["categories", "home", "orders", "help"].includes(parts[1]) && parts.length === 2;
  const validOrder = parts[1] === "order" && parts.length === 3 && /^XR\d{7}$/.test(parts[2]);
  const validInfo = parts[1] === "info" && parts.length === 3 && ["delivery", "pay"].includes(parts[2]);
  if (validOrder || validInfo || (validStaticAction && ["orders", "help"].includes(parts[1]))) {
    await tgCall("answerCallbackQuery", { callback_query_id: callback.id });
    const messageId = callback.message.message_id;
    if (parts[1] === "orders") return showTelegramCustomerOrders(chatId, messageId);
    if (parts[1] === "help") return showTelegramCustomerHelp(chatId, messageId);
    if (validInfo) return showTelegramCustomerInfo(chatId, parts[2], messageId);
    return showTelegramCustomerOrder(chatId, parts[2], messageId);
  }
  if (!validCategory && !validProduct && !validStaticAction) {
    await tgCall("answerCallbackQuery", {
      callback_query_id: callback.id, text: "Bu katalog tugmasi eskirgan."
    });
    return;
  }
  await tgCall("answerCallbackQuery", { callback_query_id: callback.id });
  if (parts[1] === "categories" && parts.length === 2) {
    return showTelegramCustomerCategories(chatId, callback.message.message_id);
  }
  if (parts[1] === "category" && parts.length === 4 && /^\d+$/.test(parts[3])) {
    return showTelegramCustomerProducts(chatId, parts[2], Number(parts[3]), callback.message.message_id);
  }
  if (validProduct) {
    return showTelegramCustomerProduct(chatId, parts[2], callback.message.message_id, parts[3], Number(parts[4]) || 0);
  }
  if (parts[1] === "home" && parts.length === 2) {
    return tgCall("editMessageText", {
      chat_id: chatId,
      message_id: callback.message.message_id,
      text: TELEGRAM_CUSTOMER_WELCOME,
      reply_markup: { inline_keyboard: [[telegramButton("Katalogni ochish", "🛍", {
        callback_data: "shop:categories", style: TG_BRAND_STYLE
      })]] }
    });
  }
}

const PHONE_VERIFY_TTL_MS = 10 * 60 * 1000;
const maskPhone = phone => `${phone.slice(0, 6)} *** ** ${phone.slice(-2)}`;
const telegramSiteButton = (text = "Saytga o'tish") => SITE_BASE_URL
  ? { inline_keyboard: [[telegramButton(text, "🌐", { url: SITE_BASE_URL, style: TG_BRAND_STYLE })]] }
  : null;
const TELEGRAM_CUSTOMER_WELCOME =
  "🛍 <b>Xaridor — onlayn bozor</b>\n" +
  "<i>Farg'ona bo'ylab 1 kunda yetkazamiz · 200 000 so'mdan bepul</i>\n\n" +
  "🛍 <b>Mahsulotlar</b> — katalogni ko'rish\n" +
  "🔎 <b>Qidirish</b> — mahsulotni nomi bilan topish\n" +
  "🚚 <b>Buyurtmalarim</b> — holatini kuzatish\n" +
  "💬 <b>Yordam</b> — operator bilan bog'lanish\n\n" +
  "ℹ️ <i>Mahsulot nomini shunchaki yozib yuborsangiz ham qidirib beraman.</i>";

// Saytdagi havola bilan kelgan chatni akkauntga bog'laydi; raqam faqat kontakt ulashilgach tasdiqlanadi
async function startPhoneVerification(message, token) {
  const chatId = String(message.chat.id);
  const user = await users.findOneAndUpdate(
    {
      phoneVerifyTokenHash: crypto.createHash("sha256").update(token).digest("hex"),
      phoneVerifyExpiresAt: { $gt: new Date() }, role: "user", blockedAt: { $exists: false }
    },
    {
      $set: { phoneVerifyChatId: chatId, phoneVerifyExpiresAt: new Date(Date.now() + PHONE_VERIFY_TTL_MS) },
      $unset: { phoneVerifyTokenHash: "" }
    },
    { returnDocument: "after" }
  );
  if (!user) return telegramSend(chatId,
    "⚠️ <b>Havola eskirgan</b>\n\nTasdiqlash havolasi ishlatilgan yoki muddati tugagan. Saytdagi <b>Profil</b> bo'limidan yangi havola oling.");
  // Bitta chatda faqat oxirgi boshlangan tasdiqlash amal qiladi
  await users.updateMany(
    { phoneVerifyChatId: chatId, _id: { $ne: user._id } },
    { $unset: { phoneVerifyChatId: "", phoneVerifyExpiresAt: "" } }
  );
  return telegramSend(chatId,
    "📞 <b>Telefon raqamini tasdiqlash</b>\n\n" +
    `👤 Akkaunt: <b>${tgEsc(user.name)}</b>\n` +
    `📞 Raqam: <code>${maskPhone(user.phone)}</code>\n\n` +
    "Pastdagi <b>«Raqamni ulashish»</b> tugmasini bosing — 10 daqiqa ichida.\n\n" +
    "⚠️ <i>Bu akkauntni saytda o'zingiz ochmagan bo'lsangiz, raqamni ulashmang.</i>",
    {
      keyboard: [[telegramButton("Raqamni ulashish", "📞", { request_contact: true, style: "success" })]],
      resize_keyboard: true, one_time_keyboard: true,
      input_field_placeholder: "Pastdagi tugmani bosing"
    });
}

async function finishPhoneVerification(message) {
  const chatId = String(message.chat.id);
  // Birovning kontaktini yuborib tasdiqlab bo'lmaydi: raqam yuboruvchining o'ziniki bo'lishi shart
  if (!message.contact.user_id || String(message.contact.user_id) !== String(message.from?.id))
    return tgCall("sendMessage", { chat_id: chatId,
      text: "⚠️ Faqat <b>o'zingizning</b> raqamingizni «Raqamni ulashish» tugmasi orqali yuboring." });
  const user = await users.findOne({
    phoneVerifyChatId: chatId, phoneVerifyExpiresAt: { $gt: new Date() }, role: "user", blockedAt: { $exists: false }
  });
  if (!user) return linkTelegramCustomer(message);
  if (normPhone(message.contact.phone_number) !== user.phone)
    return telegramSend(chatId,
      `❌ <b>Raqam mos kelmadi</b>\n\nTelegram raqamingiz saytdagi raqamga (<code>${maskPhone(user.phone)}</code>) to'g'ri kelmadi. ` +
      "Saytda shu Telegram ochilgan raqam bilan ro'yxatdan o'ting.");
  await users.updateMany({ telegramChatId: chatId, _id: { $ne: user._id } }, { $unset: { telegramChatId: "" } });
  await users.updateOne({ _id: user._id }, {
    $set: { phoneVerifiedAt: user.phoneVerifiedAt || new Date(), telegramChatId: chatId },
    $unset: { phoneVerifyChatId: "", phoneVerifyExpiresAt: "" }
  });
  await telegramSend(chatId,
    "✔️ <b>Raqamingiz tasdiqlandi!</b>\n\n" +
    "🔔 Buyurtmangiz holati o'zgarsa, shu yerga darhol xabar keladi.\n" +
    "🚚 <b>Buyurtmalarim</b> tugmasi orqali ularni istalgan payt ko'rasiz.");
  const site = telegramSiteButton("Xaridni davom ettirish");
  if (site) await tgCall("sendMessage", { chat_id: chatId, text: "🛍 Saytga qaytib, xaridni davom ettiring:", reply_markup: site });
}

// Mini App dagi «Raqamni ulashish»: Telegram raqam shu odamniki ekanini tasdiqlaydi (contact.user_id == from.id,
// buni finishPhoneVerification tekshiradi). Shu raqamli akkaunt bo'lsa unga ulanadi, bo'lmasa yangi xaridor ochiladi.
async function linkTelegramCustomer(message) {
  const chatId = String(message.chat.id);
  const phone = normPhone(message.contact.phone_number);
  if (!phone) return telegramSend(chatId,
    "⚠️ <b>Raqamni qabul qilib bo'lmadi</b>\n\nHozircha faqat <code>+998</code> raqamlar qo'llab-quvvatlanadi.");
  let user = await users.findOne({ phone });
  if (user && user.role !== "user")
    return telegramSend(chatId, "⚠️ Bu raqam xodim akkauntiga tegishli. Xaridor sifatida boshqa raqamdan foydalaning.");
  if (user?.blockedAt)
    return telegramSend(chatId, "🔒 Akkauntingiz bloklangan. Yordam uchun operatorga yozing.");
  await users.updateMany({ telegramChatId: chatId, phone: { $ne: phone } }, { $unset: { telegramChatId: "" } });
  if (user) {
    await users.updateOne({ _id: user._id }, {
      $set: { telegramChatId: chatId, phoneVerifiedAt: user.phoneVerifiedAt || new Date() },
      $unset: { phoneVerifyChatId: "", phoneVerifyExpiresAt: "" }
    });
  } else {
    const name = [message.from?.first_name, message.from?.last_name].filter(Boolean).join(" ").trim().slice(0, 80) || "Xaridor";
    // Saytga parol bilan kirish kerak bo'lsa, operator vaqtinchalik parol beradi; Mini App parolsiz ishlaydi
    const doc = {
      name, phone, role: "user", created: new Date(), telegramChatId: chatId, phoneVerifiedAt: new Date(),
      passHash: await bcrypt.hash(crypto.randomBytes(24).toString("hex"), 10), source: "telegram"
    };
    for (let attempt = 0; attempt < 5 && !user; attempt++) {
      doc.userCode = await nextUserCode();
      try { await users.insertOne(doc); user = doc; }
      catch (error) {
        if (error.code === 11000 && error.keyPattern?.userCode) continue;
        if (error.code === 11000 && error.keyPattern?.phone) return linkTelegramCustomer(message);
        throw error;
      }
    }
  }
  return telegramSend(chatId,
    `✔️ <b>Raqamingiz tasdiqlandi!</b>\n\n👤 ${tgEsc(user.name)}\n📞 <code>${maskPhone(phone)}</code>\n\n` +
    "🛍 Mini ilovaga qayting — endi buyurtma berishingiz mumkin.",
    telegramMiniAppButton("Do'konni ochish") || null);
}

// Mini App faqat HTTPS manzilda ochiladi (Telegram talabi)
const TELEGRAM_MINI_APP_URL = /^https:\/\//.test(SITE_BASE_URL) ? `${SITE_BASE_URL}/tg/` : "";
const telegramMiniAppUrl = (params = "") => TELEGRAM_MINI_APP_URL && `${TELEGRAM_MINI_APP_URL}${params ? `?${params}` : ""}`;
const telegramMiniAppButton = (text = "Do'konni ochish", params = "") => TELEGRAM_MINI_APP_URL
  ? { inline_keyboard: [[telegramButton(text, "🛍", { web_app: { url: telegramMiniAppUrl(params) }, style: TG_BRAND_STYLE })]] }
  : null;

// Xaridorga Telegram xabari: yuborilmasa ham buyurtma jarayoni to'xtamaydi
async function notifyCustomer(userId, text) {
  if (!userId) return;
  const user = await users.findOne({ _id: userId }, { projection: { telegramChatId: 1 } });
  if (!user?.telegramChatId) return;
  try {
    const site = telegramSiteButton();
    await tgCall("sendMessage", { chat_id: user.telegramChatId, text, ...(site ? { reply_markup: site } : {}) });
  } catch (error) {
    // 403: xaridor botni bloklagan. Uni saytdan qayta ulashi mumkin, raqami tasdiqlanganicha qoladi
    if (error.tgStatus === 403)
      await users.updateOne({ _id: userId, telegramChatId: user.telegramChatId }, { $unset: { telegramChatId: "" } });
    throw error;
  }
}
const notifyCustomerSoon = (userId, text) =>
  notifyCustomer(userId, text).catch(error => console.warn("Xaridorga Telegram xabari yuborilmadi:", error.message));

// Tahrir qilinadigan xabar (callback) yoki yangi xabar: bir xil ekranni ikkala holatda ko'rsatadi
async function telegramShow(chatId, messageId, text, replyMarkup) {
  if (messageId) return tgCall("editMessageText", { chat_id: chatId, message_id: messageId, text, reply_markup: replyMarkup });
  return telegramSend(chatId, text, replyMarkup);
}

// Buyurtma bosqichlari: o'tganlari ✔️, joriysi qalin, keyingilari kulrang
function telegramOrderTimeline(status) {
  if (status === "Bekor qilindi") return "❌ <b>Buyurtma bekor qilingan</b>";
  const steps = STATUSES.filter(step => step !== "Bekor qilindi");
  const current = steps.indexOf(status);
  return steps.map((step, index) => index < current
    ? `✔️ ${step}`
    : index === current
      ? `${TELEGRAM_STATUS_ICONS[step]} <b>${step}</b>  ← hozir`
      : `⏰ <i>${step}</i>`).join("\n");
}

async function telegramCustomerUser(chatId) {
  return users.findOne({ telegramChatId: String(chatId), role: "user" }, { projection: { _id: 1 } });
}

async function showTelegramCustomerOrders(chatId, messageId = null) {
  const user = await telegramCustomerUser(chatId);
  if (!user) return telegramShow(chatId, messageId,
    "🚚 <b>Buyurtmalarim</b>\n\nBuyurtmalaringizni shu yerda kuzatish uchun saytdagi <b>Profil</b> bo'limida " +
    "«Telegram orqali tasdiqlash» tugmasini bosing — bu bepul va bir daqiqa oladi.", telegramSiteButton());
  const list = await orders.find({ userId: user._id }).sort({ created: -1 }).limit(8).toArray();
  if (!list.length) return telegramShow(chatId, messageId,
    "🚚 <b>Buyurtmalarim</b>\n\nHozircha buyurtmangiz yo'q. Katalogdan birinchi xaridingizni tanlang!",
    { inline_keyboard: [[telegramButton("Katalogni ochish", "🛍", { callback_data: "shop:categories", style: TG_BRAND_STYLE })]] });
  const active = list.filter(order => !["Yetkazildi", "Bekor qilindi"].includes(order.status)).length;
  return telegramShow(chatId, messageId,
    `🚚 <b>Buyurtmalarim</b>\n<i>So'nggi ${list.length} ta${active ? ` · ${active} tasi yo'lda yoki tayyorlanmoqda` : ""}</i>\n\n` +
    "Batafsil ko'rish va holatini kuzatish uchun buyurtmani tanlang.",
    { inline_keyboard: list.map(order => [telegramButton(
      `${order._id} · ${order.status} · ${fmtSum(order.total)}`,
      TELEGRAM_STATUS_ICONS[order.status] || "📦",
      { callback_data: `shop:order:${order._id}`, ...(["Yetkazildi", "Bekor qilindi"].includes(order.status) ? {} : { style: "success" }) }
    )]) });
}

async function showTelegramCustomerOrder(chatId, orderId, messageId) {
  const user = await telegramCustomerUser(chatId);
  const order = user && await orders.findOne({ _id: orderId, userId: user._id });
  if (!order) return telegramShow(chatId, messageId, "⚠️ <b>Buyurtma topilmadi</b>",
    { inline_keyboard: [[telegramButton("Buyurtmalarim", "⬅️", { callback_data: "shop:orders" })]] });
  const lines = order.items.map(telegramOrderLine);
  const text = `📦 <b>Buyurtma</b> · <code>${order._id}</code>\n<i>${telegramDate(order.created)}</i>\n\n` +
    `${telegramOrderTimeline(order.status)}\n\n` +
    `🛍 <b>Mahsulotlar</b>\n${fitOrderLines(lines, 2500)}\n\n` +
    `📍 ${tgEsc(order.city)}, ${tgEsc(order.addr)}\n💳 ${tgEsc(order.pay)}\n` +
    `💸 Jami: <b>${fmtSum(order.total)}</b>`;
  return telegramShow(chatId, messageId, text, { inline_keyboard: [
    [telegramButton("Savol berish", "💬", { url: TELEGRAM_CUSTOMER_SUPPORT_URL })],
    [telegramButton("Buyurtmalarim", "⬅️", { callback_data: "shop:orders" })]
  ] });
}

async function showTelegramCustomerHelp(chatId, messageId = null) {
  return telegramShow(chatId, messageId,
    "💬 <b>Yordam markazi</b>\n\n" +
    "Buyurtma, yetkazish yoki to'lov bo'yicha savolingiz bormi? Avval quyidagi bo'limlarni ko'ring yoki operatorga yozing.\n\n" +
    "🔓 <i>Parolni unutgan bo'lsangiz ham operatorga yozing.</i>",
    { inline_keyboard: [
      [telegramButton("Operatorga yozish", "💬", { url: TELEGRAM_CUSTOMER_SUPPORT_URL, style: "success" })],
      [
        telegramButton("Yetkazish", "🚚", { callback_data: "shop:info:delivery" }),
        telegramButton("To'lov", "💳", { callback_data: "shop:info:pay" })
      ],
      ...(SITE_BASE_URL ? [[telegramButton("Saytga o'tish", "🌐", { url: SITE_BASE_URL })]] : [])
    ] });
}

async function showTelegramCustomerInfo(chatId, topic, messageId) {
  const text = topic === "delivery"
    ? "🚚 <b>Yetkazib berish</b>\n\n" +
      "📍 Farg'ona bo'ylab <b>1 kunda</b> yetkazamiz.\n" +
      `🎁 ${fmtSum(FREE_SHIP)}dan yuqori buyurtma — <b>bepul</b>.\n` +
      `💸 Undan kam bo'lsa — <b>${fmtSum(SHIP)}</b>.\n\n` +
      "🔔 <i>Holati o'zgarganda shu botga xabar keladi (telefon raqamingiz tasdiqlangan bo'lsa).</i>"
    : "💳 <b>To'lov usullari</b>\n\n" +
      PAYS.map(pay => `✔️ ${tgEsc(pay)}`).join("\n") +
      "\n\n<i>To'lov usulini saytda buyurtma berayotganda tanlaysiz.</i>";
  return telegramShow(chatId, messageId, text, { inline_keyboard: [
    [telegramButton("Yordam", "⬅️", { callback_data: "shop:help" })]
  ] });
}

// Bot qidiruvi ham OpenAI ishlatadi: bir chatdan daqiqasiga 12 tadan ortiq so'rov qabul qilinmaydi
const telegramSearchHits = new Map();
function telegramSearchAllowed(chatId) {
  const now = Date.now();
  const hits = (telegramSearchHits.get(chatId) || []).filter(time => now - time < 60000);
  if (hits.length >= 12) return false;
  hits.push(now);
  telegramSearchHits.set(chatId, hits);
  if (telegramSearchHits.size > 5000) telegramSearchHits.delete(telegramSearchHits.keys().next().value);
  return true;
}
async function telegramCustomerSearch(query) {
  try {
    const result = await runProductSearch(query);
    return { results: result.results.slice(0, 8), correctedQuery: result.correctedQuery };
  } catch (error) {
    console.warn("Bot qidiruvi oddiy rejimda ishladi:", error.message);
    const escapedQuery = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const results = await products.find({ active: true, name: { $regex: escapedQuery, $options: "i" } },
      { projection: PRODUCT_LIST_PROJECTION }).sort({ sold: -1 }).limit(8).toArray();
    return { results, correctedQuery: null };
  }
}

async function handleTelegramCustomerMessage(message, command, text) {
  const chatId = String(message.chat.id);
  // Klaviatura berilmasa telegramSend chatga mos menyuni qo'yadi (xodimda — oxirida bo'lim tugmasi bilan)
  const reply = (body, markup = null) =>
    telegramSend(chatId, body, markup);
  if (["start", "help"].includes(command)) {
    telegramCustomerSearches.delete(chatId);
    await reply(TELEGRAM_CUSTOMER_WELCOME);
    const app = telegramMiniAppButton("Do'konni ochish");
    if (app) await tgCall("sendMessage", { chat_id: chatId,
      text: "🛍 <b>Xaridor ilovasi</b> — katalog, savat va buyurtma berish shu yerning o'zida, saytga o'tmasdan.", reply_markup: app });
    return;
  }
  if (command === "cancel") {
    telegramCustomerSearches.delete(chatId);
    return reply("Bekor qilindi. Menyudan kerakli bo'limni tanlang.");
  }
  if (text === TELEGRAM_CUSTOMER_PRODUCTS_BUTTON || command === "products") {
    telegramCustomerSearches.delete(chatId);
    return showTelegramCustomerCategories(chatId);
  }
  if ([TELEGRAM_CUSTOMER_SEARCH_BUTTON, "Mahsulot qidirish"].includes(text) || command === "search") {
    telegramCustomerSearches.set(chatId, Date.now() + 10 * 60 * 1000);
    return reply("🔎 <b>Qidiruv</b>\n\nMahsulot nomini yozing. Masalan: <i>krossovka</i>, <i>telefon</i>, <i>choynak</i>.\n\n" +
      "<i>Bekor qilish: /cancel</i>");
  }
  if (text === TELEGRAM_CUSTOMER_ORDERS_BUTTON || command === "orders") {
    telegramCustomerSearches.delete(chatId);
    return showTelegramCustomerOrders(chatId);
  }
  if (text === TELEGRAM_CUSTOMER_HELP_BUTTON || command === "support") {
    telegramCustomerSearches.delete(chatId);
    return showTelegramCustomerHelp(chatId);
  }
  // Qidiruv rejimi yoqilmagan bo'lsa ham oddiy matn mahsulot qidiruvi deb qabul qilinadi
  telegramCustomerSearches.delete(chatId);
  if (command || !text)
    return reply("Menyudan kerakli bo'limni tanlang yoki mahsulot nomini yozing.");
  const query = text.trim().slice(0, 80);
  if (query.length < 2)
    return reply("🔎 Kamida 2 ta harfdan iborat mahsulot nomini yozing.");
  if (!telegramSearchAllowed(chatId))
    return reply("⏰ Juda ko'p so'rov yuborildi. Bir daqiqadan keyin qayta urinib ko'ring.");
  const { results, correctedQuery } = await telegramCustomerSearch(query);
  if (!results.length) return reply(
    `🔎 «<b>${tgEsc(query)}</b>» bo'yicha hech narsa topilmadi.\n\nBoshqa so'z bilan yozib ko'ring yoki katalogni oching.`,
    { inline_keyboard: [[telegramButton("Katalogni ochish", "🛍", { callback_data: "shop:categories", style: TG_BRAND_STYLE })]] });
  const keyboard = results.map(product => [telegramProductButton(product, `shop:product:${product._id}`)]);
  keyboard.push([telegramButton("Katalog", "🛍", { callback_data: "shop:categories" })]);
  return reply(`🔎 <b>Qidiruv natijalari</b>\n<i>«${tgEsc(correctedQuery || query)}» · ${results.length} ta mahsulot</i>\n\n` +
    "Mahsulotni tanlang — narxi va sotib olish tugmasi ochiladi.", { inline_keyboard: keyboard });
}

async function showTelegramSellerMenu(chatId, seller) {
  const keyboard = await defaultTelegramKeyboard(chatId, telegramSellerKeyboard);
  const [total, active] = await Promise.all([
    products.countDocuments({ sellerId: seller._id }),
    products.countDocuments({ sellerId: seller._id, active: true })
  ]);
  return telegramSellerSend(chatId,
    `🏪 <b>${tgEsc(seller.storeName)}</b>\n<i>Sotuvchi kabineti</i>\n\n` +
    `🛍 Mahsulotlar: <b>${total}</b> · faol: <b>${active}</b>\n\n` +
    "🛍 <b>Mahsulotlarim</b> — ro'yxat, narx va ombor\n" +
    "🆔 <b>Mahsulot ID</b> — mahsulotni raqami bilan topish\n" +
    "📦 <b>Buyurtma ID</b> — buyurtmani XR raqami bilan topish\n\n" +
    "🔔 <i>Yangi buyurtmalar shu chatga avtomatik keladi.</i>",
    keyboard);
}

async function showTelegramSellerProducts(chatId, seller, messageId = null, page = 0) {
  const pageSize = 10;
  const total = await products.countDocuments({ sellerId: seller._id });
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  page = Math.max(0, Math.min(page, pageCount - 1));
  const list = await products.find({ sellerId: seller._id }, { projection: PRODUCT_LIST_PROJECTION }).sort({ _id: -1 })
    .skip(page * pageSize).limit(pageSize).toArray();
  const text = list.length
    ? `🛍 <b>Mahsulotlarim</b> · ${tgEsc(seller.storeName)}\n<i>${total} ta mahsulot${pageCount > 1 ? ` · ${page + 1}/${pageCount}-sahifa` : ""}</i>\n\n` +
      "Narx, ombor, rasm yoki ko'rinishini o'zgartirish uchun mahsulotni tanlang.\n\n" +
      "👁 <i>saytda ko'rinadi</i> · 🙈 <i>yashirin</i>"
    : `🛍 <b>Mahsulotlarim</b>\n\n${tgEsc(seller.storeName)} do'konida hali mahsulot yo'q. Mahsulotni saytdagi sotuvchi kabinetidan qo'shing.`;
  const keyboard = list.map(product => [
    telegramButton(`${telegramShortText(product.name, 24)} · ${fmtSum(product.price)} · ${product.stock} dona`,
      product.active ? "👁" : "🙈", { callback_data: `sp:${product._id}:open` })
  ]);
  const pager = telegramPagerRow(page, pageCount, target => `sp:${target}:page`);
  if (pager) keyboard.push(pager);
  const replyMarkup = list.length
    ? { inline_keyboard: keyboard }
    : await defaultTelegramKeyboard(chatId, telegramSellerKeyboard);
  if (messageId) {
    await tgCall("editMessageText", { chat_id: chatId, message_id: messageId, text, reply_markup: replyMarkup });
  } else {
    await tgCall("sendMessage", { chat_id: chatId, text, reply_markup: replyMarkup });
  }
}

async function showTelegramSellerProduct(chatId, seller, product, messageId = null) {
  const category = CATEGORIES.find(item => item.id === product.cat)?.name || product.cat;
  const text = `${product.active ? "👁 <b>Saytda ko'rinadi</b>" : "🙈 <b>Yashirin</b> — xaridorlar ko'rmaydi"}\n\n` +
    `<b>${tgEsc(product.name)}</b>\n` +
    `🆔 <code>${product._id}</code> · ${telegramShopEmoji(product.cat)} ${tgEsc(category)}\n\n` +
    `💸 Narx: <b>${fmtSum(product.price)}</b>${product.old > product.price ? `  <s>${fmtSum(product.old)}</s>` : ""}\n` +
    `📦 Ombor: <b>${product.stock}</b> dona${product.stock <= 0 ? " · ⚠️ <i>tugagan</i>" : ""}\n` +
    `🖼 Rasm: ${product.image ? "bor" : "<i>yo'q</i>"}\n\n` +
    (product.descr ? `<blockquote expandable>${tgEsc(product.descr)}</blockquote>` : "<i>Tavsif kiritilmagan</i>");
  const replyMarkup = { inline_keyboard: [
    [telegramButton(product.active ? "Yashirish" : "Saytda ko'rsatish", product.active ? "🙈" : "👁",
      { callback_data: `sp:${product._id}:toggle`, ...(product.active ? {} : { style: "success" }) })],
    [
      telegramButton("Ombor", "📦", { callback_data: `sp:${product._id}:stock`, style: TG_BRAND_STYLE }),
      telegramButton("Rasm", "🖼", { callback_data: `sp:${product._id}:image` })
    ],
    [telegramButton("Barcha ma'lumotni tahrirlash", "✏️", { callback_data: `sp:${product._id}:edit` })],
    [telegramButton("Mahsulotlarim", "⬅️", { callback_data: "sp:0:page" })]
  ] };
  if (messageId) {
    await tgCall("editMessageText", { chat_id: chatId, message_id: messageId, text, reply_markup: replyMarkup });
  } else {
    await tgCall("sendMessage", { chat_id: chatId, text, reply_markup: replyMarkup });
  }
}

async function findSellerOrder(seller, orderId) {
  const order = await orders.findOne({ _id: orderId });
  if (!order) return null;
  const legacyItems = order.items.filter(item => !item.sellerId);
  let ownedIds = new Set();
  if (legacyItems.length) {
    const owned = await products.find({
      _id: { $in: legacyItems.map(item => item.id) }, sellerId: seller._id
    }, { projection: { _id: 1 } }).toArray();
    ownedIds = new Set(owned.map(product => product._id));
  }
  const sellerItems = order.items.filter(item =>
    String(item.sellerId || "") === String(seller._id) || ownedIds.has(item.id)
  );
  return sellerItems.length ? { order, items: sellerItems } : null;
}

function orderMapLink(order) {
  const { location } = order;
  if (!location || !Number.isFinite(location.lat) || !Number.isFinite(location.lng)) return "";
  const { lat, lng } = location;
  return ` · <a href="https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}">xaritada</a>`;
}

function sellerOrderDetails(seller, result) {
  const { order, items } = result;
  const subtotal = items.reduce((sum, item) => sum + item.price * item.q, 0);
  return {
    text: `📦 <b>Buyurtma</b> · <code>${order._id}</code>\n` +
      `🏪 ${tgEsc(seller.storeName)} · 📅 ${telegramDate(order.created)}\n` +
      `Holati: <b>${telegramStatus(order.status)}</b>\n\n` +
      `${telegramOrderCustomer({ ...order, promo: null })}\n\n` +
      `🛍 <b>Sizning mahsulotlaringiz</b>\n${fitOrderLines(items.map(telegramOrderLine), 2600)}\n` +
      `💸 Jami: <b>${fmtSum(subtotal)}</b>\n\n` +
      "ℹ️ <i>Holatni o'zgartirsangiz, butun buyurtma holati o'zgaradi.</i>",
    replyMarkup: orderStatusKeyboard("so", order)
  };
}

function sellerOrderOut(order, items) {
  return {
    id: order._id,
    name: order.name,
    phone: order.phone,
    city: order.city,
    addr: order.addr,
    location: order.location || null,
    pay: order.pay,
    total: items.reduce((sum, item) => sum + item.price * item.q, 0),
    status: order.status,
    created: order.created.toISOString(),
    items: items.map(({ id, name, icon, q, price }) => ({ id, name, icon, q, price }))
  };
}

async function showTelegramSellerOrder(chatId, seller, orderId, messageId = null) {
  const found = await findSellerOrder(seller, orderId);
  const text = found
    ? sellerOrderDetails(seller, found)
    : {
      text: "⚠️ <b>Buyurtma topilmadi</b>\n\nBu raqam bo'yicha sizga tegishli buyurtma yo'q. Raqam <code>XR1234567</code> ko'rinishida bo'ladi.",
      replyMarkup: await defaultTelegramKeyboard(chatId, telegramSellerKeyboard)
    };
  if (messageId) {
    await tgCall("editMessageText", {
      chat_id: chatId, message_id: messageId, text: text.text, reply_markup: text.replyMarkup
    });
  } else {
    await tgCall("sendMessage", {
      chat_id: chatId,
      text: text.text,
      reply_markup: text.replyMarkup
    });
  }
}

async function telegramSellerProductImage(message) {
  const photo = message.photo?.[message.photo.length - 1];
  const document = message.document;
  const fileId = photo?.file_id || document?.file_id;
  if (!fileId) throw new Error("Rasm sifatida JPG, PNG yoki WebP yuboring.");
  if (document && !["image/jpeg", "image/png", "image/webp"].includes(document.mime_type))
    throw new Error("JPG, PNG yoki WebP rasm yuboring.");
  if ((photo?.file_size || document?.file_size || 0) > MAX_PRODUCT_IMAGE_BYTES)
    throw new Error("Rasm hajmi 5 MB dan oshmasligi kerak.");
  const file = await tgCall("getFile", { file_id: fileId });
  if (!file.result?.file_path) throw new Error("Telegram rasm faylini topib bo'lmadi.");
  const response = await fetch(`https://api.telegram.org/file/bot${TG_TOKEN}/${file.result.file_path}`, {
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error("Telegram rasm faylini yuklab bo'lmadi.");
  if (Number(response.headers.get("content-length")) > MAX_PRODUCT_IMAGE_BYTES)
    throw new Error("Rasm hajmi 5 MB dan oshmasligi kerak.");
  const data = Buffer.from(await response.arrayBuffer());
  if (!data.length || data.length > MAX_PRODUCT_IMAGE_BYTES)
    throw new Error("Rasm hajmi 5 MB dan oshmasligi kerak.");
  let contentType;
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) contentType = "image/jpeg";
  else if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) contentType = "image/png";
  else if (data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP") contentType = "image/webp";
  else throw new Error("Rasm faylining formati noto'g'ri.");
  return readProductImage(`data:${contentType};base64,${data.toString("base64")}`);
}

function telegramPeriodRange(period, now = new Date()) {
  const offset = 5 * 60 * 60 * 1000;
  const localNow = new Date(now.getTime() + offset);
  const localStart = new Date(Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate()));
  if (period === "week") localStart.setUTCDate(localStart.getUTCDate() - ((localStart.getUTCDay() + 6) % 7));
  if (period === "month") localStart.setUTCDate(1);
  return {
    start: new Date(localStart.getTime() - offset),
    end: now,
    label: period === "today" ? "Bugun" : period === "week" ? "Shu hafta" : "Shu oy"
  };
}

async function showTelegramReport(chatId, period, messageId = null) {
  if (!["today", "week", "month"].includes(period))
    return telegramSend(chatId, "⚠️ Hisobot davri noto'g'ri. Foydalanish: <code>/report today</code>, <code>week</code> yoki <code>month</code>");
  const range = telegramPeriodRange(period);
  const match = { created: { $gte: range.start, $lte: range.end }, status: { $ne: "Bekor qilindi" } };
  const [summary, topProducts] = await Promise.all([
    orders.aggregate([
      { $match: match },
      { $group: { _id: null, orders: { $sum: 1 }, revenue: { $sum: "$total" } } }
    ]).toArray(),
    orders.aggregate([
      { $match: match }, { $unwind: "$items" },
      { $group: { _id: "$items.name", quantity: { $sum: "$items.q" }, revenue: { $sum: { $multiply: ["$items.price", "$items.q"] } } } },
      { $sort: { quantity: -1 } }, { $limit: 5 }
    ]).toArray()
  ]);
  const totals = summary[0] || { orders: 0, revenue: 0 };
  const productsText = topProducts.length
    ? topProducts.map((product, index) =>
      `<b>${index + 1}.</b> ${tgEsc(product._id)} — <b>${product.quantity}</b> dona · ${fmtSum(product.revenue)}`).join("\n")
    : "<i>Bu davrda sotuv bo'lmadi.</i>";
  const average = totals.orders ? totals.revenue / totals.orders : 0;
  const reportText =
    `📊 <b>Savdo hisoboti · ${range.label}</b>\n<i>${telegramDate(range.start)} — ${telegramDate(range.end)}</i>\n\n` +
    `📦 Buyurtmalar: <b>${totals.orders}</b>\n` +
    `💸 Tushum: <b>${fmtSum(totals.revenue)}</b>\n` +
    `🪙 O'rtacha chek: <b>${fmtSum(average)}</b>\n\n` +
    `⭐️ <b>Eng ko'p sotilganlar</b>\n${productsText}\n\n<i>Bekor qilingan buyurtmalar hisobga olinmagan.</i>`;
  const reportMarkup = { inline_keyboard: [[
      telegramButton("Bugun", "⏰", { callback_data: "report:today", ...(period === "today" ? { style: "success" } : {}) }),
      telegramButton("Hafta", "📅", { callback_data: "report:week", ...(period === "week" ? { style: "success" } : {}) }),
      telegramButton("Oy", "📊", { callback_data: "report:month", ...(period === "month" ? { style: "success" } : {}) })
    ]] };
  if (messageId) await tgCall("editMessageText", { chat_id: chatId, message_id: messageId, text: reportText, reply_markup: reportMarkup });
  else await telegramSend(chatId, reportText, reportMarkup);
}

async function showTelegramReportMenu(chatId) {
  await telegramSend(chatId, "📊 <b>Savdo hisoboti</b>\n\nQaysi davr uchun hisobot kerak?", {
    inline_keyboard: [[
      telegramButton("Bugun", "⏰", { callback_data: "report:today", style: TG_BRAND_STYLE }),
      telegramButton("Hafta", "📅", { callback_data: "report:week", style: "success" }),
      telegramButton("Oy", "📊", { callback_data: "report:month", style: "success" })
    ]]
  });
}

async function showTelegramMessageStats(chatId) {
  const campaigns = await messageCampaigns.find().sort({ created: -1 }).limit(10).toArray();
  if (!campaigns.length) return telegramSend(chatId, "📩 <b>Xabar statistikasi</b>\n\nHozircha ommaviy xabar yuborilmagan. Birinchisini <b>Ommaviy xabar</b> tugmasi bilan yuboring.");
  const lines = await Promise.all(campaigns.map(async campaign => {
    const [stats] = await messages.aggregate([
      { $match: { campaignId: campaign._id } },
      { $group: { _id: null, delivered: { $sum: 1 }, read: { $sum: { $cond: [{ $ne: ["$readAt", null] }, 1, 0] } } } }
    ]).toArray();
    const delivered = stats?.delivered || 0;
    const read = stats?.read || 0;
    const percent = delivered ? Math.round(read / delivered * 100) : 0;
    return `📣 <b>${tgEsc(campaign.title)}</b>\n<i>${telegramDate(campaign.created)}</i>\n` +
      `📩 Yetkazildi: <b>${delivered}/${campaign.recipientCount}</b> · 👁 O'qildi: <b>${read}</b> (${percent}%)`;
  }));
  await telegramSend(chatId, `📩 <b>Xabar statistikasi</b>\n<i>So'nggi ${campaigns.length} ta ommaviy xabar</i>\n\n${lines.join("\n\n")}`);
}

async function sendTelegramBroadcast(chatId, draft) {
  const campaignId = new ObjectId();
  let recipients = [];
  let campaignCreated = false;
  try {
    recipients = await users.find({ role: "user" }, { projection: { _id: 1 } }).toArray();
    if (!recipients.length) return telegramSend(chatId, "⚠️ Xabar yuborilmadi: saytda foydalanuvchilar yo'q.");
    await messageCampaigns.insertOne({
      _id: campaignId, title: draft.title, body: draft.body,
      recipientCount: recipients.length, sentCount: 0, status: "sending",
      created: new Date(), senderTelegramId: String(chatId)
    });
    campaignCreated = true;
    for (let offset = 0; offset < recipients.length; offset += 500) {
      const created = new Date();
      const batch = recipients.slice(offset, offset + 500).map(user => ({
        _id: new ObjectId(), userId: user._id, type: "admin",
        title: draft.title, body: draft.body, campaignId,
        readAt: null, created
      }));
      await messages.insertMany(batch);
      await messageCampaigns.updateOne({ _id: campaignId }, { $set: { sentCount: offset + batch.length } });
    }
    await messageCampaigns.updateOne({ _id: campaignId }, { $set: { status: "sent", sentAt: new Date() } });
  } catch (error) {
    const delivered = campaignCreated ? await messages.countDocuments({ campaignId }) : 0;
    if (campaignCreated) await messageCampaigns.updateOne({ _id: campaignId }, {
      $set: { status: delivered ? "partial" : "failed", sentCount: delivered, error: error.message.slice(0, 300) }
    });
    console.error("Telegram ommaviy xabari to'liq yuborilmadi:", error);
    await telegramSend(chatId, campaignCreated
      ? `⚠️ <b>Qisman yuborildi</b>: ${delivered}/${recipients.length}\n\nHolatni <b>Xabar statistikasi</b> bo'limida tekshiring.`
      : "❌ <b>Ommaviy xabar yuborilmadi</b>\n\nServer logini tekshiring va qayta urinib ko'ring.");
    return;
  }
  await telegramSend(chatId,
    `✔️ <b>Ommaviy xabar yuborildi!</b>\n\n📩 Yetkazildi: <b>${recipients.length}/${recipients.length}</b>\n🆔 <code>${String(campaignId)}</code>\n\n<i>Necha kishi o'qiganini «Xabar statistikasi» da ko'ring.</i>`);
}

function telegramPromoDetails(p) {
  const discount = p.type === "percent" ? `−${p.value}%` : `−${fmtSum(p.value)}`;
  const expired = p.expiresAt && new Date(p.expiresAt) < new Date();
  const expiry = p.expiresAt ? `${telegramDate(p.expiresAt, false)} gacha${expired ? " (muddati o'tgan)" : ""}` : "muddatsiz";
  const totalLimit = p.maxUses == null ? `${p.usedCount || 0} marta ishlatilgan` : `${p.usedCount || 0}/${p.maxUses} ishlatilgan`;
  const userLimit = p.perUserLimit == null ? "" : ` · 1 kishiga ${p.perUserLimit} marta`;
  const threshold = p.minOrderAmount ? ` · ${fmtSum(p.minOrderAmount)}dan` : "";
  return `${p.active && !expired ? "✔️" : "🚫"} <code>${tgEsc(p.code)}</code> <b>${discount}</b>${p.firstOrderOnly || p.code === "XARID10" ? " · <i>1-xarid uchun</i>" : ""}\n` +
    `     <i>${totalLimit}${userLimit}${threshold} · ${expiry}</i>`;
}

async function showTelegramPromos(chatId, messageId) {
  const list = await promos.find().sort({ created: -1 }).limit(20).toArray();
  const total = await promos.countDocuments();
  const text = list.length
    ? `🏷 <b>Promokodlar</b>\n<i>${total > list.length ? `So'nggi ${list.length} tasi · jami ${total}` : `Jami ${total} ta`}</i>\n\n` +
      "Boshqarish uchun kodni tanlang.\n\n✔️ <i>ishlaydi</i> · 🚫 <i>o'chiq yoki muddati o'tgan</i>"
    : "🏷 <b>Promokodlar</b>\n\nHozircha promokod yo'q. Birinchisini yarating.";
  const replyMarkup = { inline_keyboard: [
    ...telegramButtonRows(list.map(p => {
      const live = p.active && !(p.expiresAt && new Date(p.expiresAt) < new Date());
      return telegramButton(`${p.code} · ${p.type === "percent" ? `−${p.value}%` : `−${fmtSum(p.value)}`}`,
        live ? "✔️" : "🚫", { callback_data: `promo:${p.code}:open` });
    }), 2),
    [telegramButton("Yangi promokod", "➕", { callback_data: "padd", style: TG_BRAND_STYLE })]
  ] };
  if (messageId) {
    await tgCall("editMessageText", { chat_id: chatId, message_id: messageId, text, reply_markup: replyMarkup });
  } else {
    await telegramSend(chatId, text, replyMarkup);
  }
}

const TELEGRAM_ADD_PROMO_PROMPT =
  "➕ <b>Yangi promokod</b>\n\nBitta qatorda, bo'sh joy bilan ajratib yuboring:\n" +
  "<code>KOD TUR MIQDOR SANA JAMI USER MIN</code>\n\n" +
  "• <b>TUR</b>: <code>percent</code> (foiz) yoki <code>fixed</code> (so'm)\n" +
  "• <b>SANA</b>: tugash sanasi <code>2027-03-31</code>\n" +
  "• <b>JAMI</b>: umumiy foydalanish soni\n" +
  "• <b>USER</b>: bir kishiga necha marta\n" +
  "• <b>MIN</b>: minimal xarid summasi\n" +
  "<i>Cheklov kerak bo'lmasa, o'rniga <code>-</code> yozing.</i>\n\n" +
  "Misol (bosib nusxalang):\n<code>BAHOR10 percent 10 2027-03-31 100 1 200000</code>\n\n<i>Bekor qilish: /cancel</i>";

async function showTelegramPromo(chatId, code, messageId) {
  const promo = await promos.findOne({ code });
  if (!promo) return showTelegramPromos(chatId, messageId);
  const uses = promo.usedCount || 0;
  return tgCall("editMessageText", {
    chat_id: chatId, message_id: messageId,
    text: `🏷 <b>Promokod</b>\n\n${telegramPromoDetails(promo)}\n\n` +
      `<i>Tahrirlash: </i><code>/editpromo ${promo.code} ${promo.type} ${promo.value} ` +
      `${promo.expiresAt ? new Date(promo.expiresAt).toISOString().slice(0, 10) : "-"} ${promo.maxUses ?? "-"} ` +
      `${promo.perUserLimit ?? "-"} ${promo.minOrderAmount || "-"}</code>` +
      (uses ? `\n\n📊 ${uses} marta ishlatilgan` : ""),
    reply_markup: { inline_keyboard: [
      [promo.active
        ? telegramButton("To'xtatish", "🚫", { callback_data: `promo:${promo.code}:toggle` })
        : telegramButton("Yoqish", "✔️", { callback_data: `promo:${promo.code}:toggle`, style: "success" }),
      telegramButton("O'chirish", "🗑", { callback_data: `promo:${promo.code}:delete`, style: "danger" })],
      [telegramButton("Barcha promokodlar", "⬅️", { callback_data: `promo:${promo.code}:back` })]
    ] }
  });
}

async function findTelegramUser(query) {
  const phone = normPhone(query);
  const code = query.toUpperCase();
  if (!phone && !USER_CODE_PATTERN.test(code)) return null;
  const user = await users.findOne(
    { role: "user", ...(phone ? { phone } : { userCode: code }) },
    { projection: { userCode: 1, name: 1, phone: 1, role: 1, created: 1, blockedAt: 1, phoneVerifiedAt: 1 } }
  );
  if (!user) return null;
  const [totalOrders, recentOrders] = await Promise.all([
    orders.countDocuments({ userId: user._id }),
    orders.find({ userId: user._id }).sort({ created: -1 }).limit(10).toArray()
  ]);
  const orderInfo = recentOrders.length
    ? recentOrders.map(order => {
      const items = order.items.map(item => `${item.name} × ${item.q}`).join(", ");
      return `${TELEGRAM_STATUS_ICONS[order.status] || "🔔"} <code>${order._id}</code> · <b>${fmtSum(order.total)}</b> · ${telegramDate(order.created, false)}\n` +
        `     <i>${tgEsc(items.length > 90 ? `${items.slice(0, 89)}…` : items)}</i>`;
    }).join("\n")
    : "<i>Hali buyurtma bermagan.</i>";
  const moreOrders = totalOrders > recentOrders.length ? `\n<i>So'nggi ${recentOrders.length} tasi ko'rsatildi.</i>` : "";
  return {
    user,
    text: `👤 <b>${tgEsc(user.name)}</b>${user.blockedAt ? "  · 🔒 <b>bloklangan</b>" : ""}\n\n` +
      `🆔 <code>${user.userCode}</code>\n` +
      `📞 <code>${tgEsc(user.phone)}</code> · ${user.phoneVerifiedAt ? "✔️ tasdiqlangan" : "<i>tasdiqlanmagan</i>"}\n` +
      `📅 Ro'yxatdan o'tgan: ${user.created ? telegramDate(user.created) : "noma'lum"}\n` +
      `📦 Jami buyurtmalar: <b>${totalOrders}</b>\n\n` +
      `<b>So'nggi buyurtmalar</b>\n${orderInfo}${moreOrders}`,
    replyMarkup: {
      inline_keyboard: [
        [
          telegramButton("Xabar yuborish", "📩", { callback_data: `usr:${user.userCode}:message`, style: "success" }),
          telegramButton("Yangi parol", "🔓", { callback_data: `usr:${user.userCode}:reset` })
        ],
        [user.blockedAt
          ? telegramButton("Blokdan chiqarish", "🔓", { callback_data: `usr:${user.userCode}:unblock`, style: "success" })
          : telegramButton("Saytdan bloklash", "🔒", { callback_data: `usr:${user.userCode}:block`, style: "danger" })]
      ]
    }
  };
}

async function findTelegramOrder(query) {
  const id = query.trim().toUpperCase();
  if (!/^XR\d{7}$/.test(id)) return null;
  const order = await orders.findOne({ _id: id });
  if (!order) return null;
  const header = `📦 <b>Buyurtma</b> · <code>${order._id}</code>\n📅 ${telegramDate(order.created)}\n` +
    `Holati: <b>${telegramStatus(order.status)}</b>\n\n${telegramOrderCustomer(order)}\n\n🛍 <b>Mahsulotlar</b>\n`;
  const items = fitOrderLines(order.items.map(telegramOrderLine), 3500 - header.length);
  return {
    order,
    text: `${header}${items}\n\n💸 Jami: <b>${fmtSum(order.total)}</b>`,
    replyMarkup: orderStatusKeyboard("ord", order)
  };
}

async function setUserBlocked(userCode, blocked) {
  const update = blocked ? { $set: { blockedAt: new Date() } } : { $unset: { blockedAt: "" } };
  const result = await users.updateOne({
    userCode, role: "user", blockedAt: blocked ? { $exists: false } : { $exists: true }
  }, update);
  return result.matchedCount > 0;
}

async function reviewSellerApplication(id, status, reviewedBy, telegramMessage = null) {
  if (!ObjectId.isValid(id)) return null;
  const selector = { _id: new ObjectId(id), status: "pending" };
  if (status === "approved") selector.emailVerifiedAt = { $exists: true, $ne: null };
  if (telegramMessage) {
    selector.telegramApplicationChatId = String(telegramMessage.chat.id);
    selector.telegramApplicationMessageId = telegramMessage.message_id;
  }
  return sellers.findOneAndUpdate(
    selector,
    { $set: { status, reviewedAt: new Date(), reviewedBy } },
    { returnDocument: "after" }
  );
}

// Bloklash sotuvchining sessiyalarini, bot huquqlarini va mahsulotlari sotuvini to'xtatadi
async function setSellerBlocked(id, blocked, changedBy) {
  if (!ObjectId.isValid(id)) return null;
  const seller = await sellers.findOneAndUpdate(
    { _id: new ObjectId(id), status: { $in: ["approved", "blocked"] } },
    blocked
      ? {
        $set: { status: "blocked", blockedAt: new Date(), blockedBy: changedBy },
        $unset: { telegramLinkTokenHash: "", telegramLinkExpiresAt: "" },
        $inc: { tokenVersion: 1 }
      }
      : { $set: { status: "approved" }, $unset: { blockedAt: "", blockedBy: "" } },
    { returnDocument: "after" }
  );
  if (!seller) return null;
  // Sotuvchi o'zi yashirgan mahsulotlar blokdan chiqarilganda ochilib ketmasligi uchun belgilab qo'yiladi
  if (blocked)
    await products.updateMany({ sellerId: seller._id, active: true }, { $set: { active: false, hiddenBySellerBlock: true } });
  else
    await products.updateMany({ sellerId: seller._id, hiddenBySellerBlock: true }, { $set: { active: true }, $unset: { hiddenBySellerBlock: "" } });
  return seller;
}

async function handleTelegramSellerMessage(message, seller, command, text) {
  const chatId = String(message.chat.id);
  const reply = text => telegramSellerSend(message.chat.id, text);
  if (["start", "help"].includes(command) || text === TELEGRAM_SELLER_HOME_BUTTON) {
    telegramSellerFlows.delete(chatId);
    return showTelegramSellerMenu(message.chat.id, seller);
  }
  if (command === "cancel") {
    telegramSellerFlows.delete(chatId);
    return reply("Amal bekor qilindi. Menyudan kerakli bo'limni tanlang.");
  }
  if (command === "products" || command === "mahsulotlar" || text === TELEGRAM_SELLER_PRODUCTS_BUTTON) {
    telegramSellerFlows.delete(chatId);
    return showTelegramSellerProducts(message.chat.id, seller);
  }
  const productSearch = ["product", "mahsulot"].includes(command) || text === TELEGRAM_SELLER_PRODUCT_SEARCH_BUTTON;
  const orderSearch = ["order", "buyurtma"].includes(command) || text === TELEGRAM_SELLER_ORDER_SEARCH_BUTTON;
  if (productSearch || orderSearch) {
    const action = productSearch ? "searchProduct" : "searchOrder";
    if (message.text && command && message.text.trim().split(/\s+/).length > 1) {
      const id = message.text.trim().split(/\s+/).slice(1).join(" ");
      if (action === "searchProduct") {
        if (!/^\d{1,12}$/.test(id)) return reply("🆔 Mahsulot ID raqamini yuboring. Masalan: <code>125</code>");
        const product = await products.findOne({ _id: Number(id), sellerId: seller._id });
        if (!product) return reply("⚠️ Bu ID bo'yicha sizga tegishli mahsulot topilmadi.");
        telegramSellerFlows.delete(chatId);
        return showTelegramSellerProduct(message.chat.id, seller, product);
      }
      const orderId = id.toUpperCase();
      if (!/^XR\d{7}$/.test(orderId)) return reply("📦 Buyurtma raqamini <code>XR1234567</code> ko'rinishida yuboring.");
      telegramSellerFlows.delete(chatId);
      return showTelegramSellerOrder(message.chat.id, seller, orderId);
    }
    telegramSellerFlows.set(chatId, { action, expiresAt: Date.now() + 10 * 60 * 1000 });
    return reply(action === "searchProduct"
      ? "🆔 <b>Mahsulotni topish</b>\n\nMahsulot ID raqamini yuboring. Masalan: <code>125</code>\n\n<i>Bekor qilish: /cancel</i>"
      : "📦 <b>Buyurtmani topish</b>\n\nBuyurtma raqamini yuboring. Masalan: <code>XR1234567</code>\n\n<i>Bekor qilish: /cancel</i>");
  }
  const flow = telegramSellerFlows.get(chatId);
  if (!flow || command) return reply("Kerakli amalni pastdagi menyudan tanlang.");
  if (Date.now() > flow.expiresAt) {
    telegramSellerFlows.delete(chatId);
    return reply("⏰ Kutish vaqti tugadi. <b>Mahsulotlarim</b> menyusidan qaytadan boshlang.");
  }
  if (flow.action === "searchProduct") {
    if (!/^\d{1,12}$/.test(text)) return reply("🆔 Mahsulot ID faqat raqamlardan iborat. Masalan: <code>125</code>");
    const found = await products.findOne({ _id: Number(text), sellerId: seller._id });
    telegramSellerFlows.delete(chatId);
    if (!found) return reply("⚠️ Bu ID bo'yicha sizga tegishli mahsulot topilmadi.");
    return showTelegramSellerProduct(message.chat.id, seller, found);
  }
  if (flow.action === "searchOrder") {
    const orderId = text.toUpperCase();
    if (!/^XR\d{7}$/.test(orderId)) return reply("📦 Buyurtma raqamini <code>XR1234567</code> ko'rinishida yuboring.");
    telegramSellerFlows.delete(chatId);
    return showTelegramSellerOrder(message.chat.id, seller, orderId);
  }
  const product = await products.findOne({ _id: flow.productId, sellerId: seller._id });
  if (!product) {
    telegramSellerFlows.delete(chatId);
    return reply("⚠️ Mahsulot topilmadi yoki sizga tegishli emas.");
  }
  if (flow.action === "stock") {
    if (!/^\d{1,6}$/.test(text))
      return reply("📦 Ombor sonini 0 dan 999 999 gacha butun son bilan yuboring. Masalan: <code>25</code>\n\n<i>Bekor qilish: /cancel</i>");
    const stock = Number(text);
    const result = await products.updateOne(
      { _id: product._id, sellerId: seller._id },
      { $set: { stock } }
    );
    if (!result.modifiedCount && product.stock !== stock)
      return reply("⚠️ Ombor sonini saqlab bo'lmadi. Qayta urinib ko'ring.");
    telegramSellerFlows.delete(chatId);
    return reply(`✔️ <b>Ombor yangilandi</b>\n\n${tgEsc(product.name)}: <b>${stock}</b> dona`);
  }
  if (flow.action === "image") {
    if (!message.photo?.length && !message.document)
      return reply("🖼 Mahsulot uchun JPG, PNG yoki WebP rasm yuboring.\n\n<i>Bekor qilish: /cancel</i>");
    let image;
    try { image = await telegramSellerProductImage(message); }
    catch (error) { return reply(`⚠️ ${tgEsc(error.message)}\n\nBoshqa rasm yuboring yoki /cancel bosing.`); }
    const result = await products.updateOne(
      { _id: product._id, sellerId: seller._id },
      { $set: { image } }
    );
    if (!result.matchedCount) return reply("⚠️ Mahsulot topilmadi yoki rasm saqlanmadi.");
    telegramSellerFlows.delete(chatId);
    return reply(`✔️ <b>Rasm yangilandi</b>\n\n${tgEsc(product.name)}`);
  }
  if (flow.action === "edit") {
    const fields = text.split("|").map(value => value.trim());
    if (fields.length < 6 || !fields[0] || !fields[1] || !fields[2] || !fields[3] || !fields[4])
      return reply("⚠️ <b>Format noto'g'ri</b>\n\n<code>Nomi | Kategoriya ID | Narxi | Eski narxi | Ombor | Tavsif | Teglar</code>\n\n<i>Teglar ixtiyoriy. Bekor qilish: /cancel</i>");
    if (!/^\d{1,12}$/.test(fields[2]) || !/^\d{1,12}$/.test(fields[3]) ||
        !/^\d{1,6}$/.test(fields[4]) ||
        !Number.isSafeInteger(Number(fields[2])) || !Number.isSafeInteger(Number(fields[3])))
      return reply("⚠️ Narx va omborni butun son bilan kiriting.\n\n<code>Nomi | Kategoriya ID | Narxi | Eski narxi | Ombor | Tavsif | Teglar</code>");
    let updatedProduct;
    try {
      updatedProduct = readProduct({
        ...product,
        name: fields[0],
        cat: fields[1],
        price: fields[2],
        old: fields[3],
        stock: fields[4],
        desc: fields.slice(5, fields.length > 6 ? 6 : undefined).join(" | "),
        tags: fields.length > 6 ? fields.slice(6).join(" | ") : product.tags || [],
        active: product.active
      });
    } catch (error) {
      return reply(`⚠️ ${tgEsc(error.message)}\n\nQayta yuboring:\n<code>Nomi | Kategoriya ID | Narxi | Eski narxi | Ombor | Tavsif | Teglar</code>`);
    }
    const indexedProduct = await attachProductEmbedding({ ...product, ...updatedProduct });
    const result = await products.updateOne(
      { _id: product._id, sellerId: seller._id },
      { $set: {
        name: indexedProduct.name,
        cat: indexedProduct.cat,
        price: indexedProduct.price,
        old: indexedProduct.old,
        stock: indexedProduct.stock,
        descr: indexedProduct.descr,
        tags: indexedProduct.tags,
        searchEmbedding: indexedProduct.searchEmbedding
      } }
    );
    if (!result.matchedCount)
      return reply("⚠️ Mahsulot o'zgarmadi yoki saqlashda xatolik yuz berdi.");
    telegramSellerFlows.delete(chatId);
    return reply(`✔️ <b>Mahsulot yangilandi</b>\n\n${tgEsc(updatedProduct.name)} · <b>${fmtSum(updatedProduct.price)}</b>`);
  }
  telegramSellerFlows.delete(chatId);
  return reply("⚠️ Amal topilmadi. <b>Mahsulotlarim</b> menyusidan qaytadan boshlang.");
}

async function resetUserPassword(userCode) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const temporaryPassword = Array.from({ length: 14 }, () => alphabet[crypto.randomInt(alphabet.length)]).join("");
  const result = await users.updateOne(
    { userCode, role: "user" },
    {
      $set: { passHash: await bcrypt.hash(temporaryPassword, 10), mustChangePassword: true },
      $inc: { tokenVersion: 1 }
    }
  );
  return result.matchedCount ? temporaryPassword : null;
}

async function changeOrderStatus(id, status) {
  if (!STATUSES.includes(status)) return { error: "Noto'g'ri holat.", statusCode: 400 };
  const order = await orders.findOne({ _id: id });
  if (!order) return { error: "Buyurtma topilmadi.", statusCode: 404 };
  if (order.status === "Bekor qilindi" && status !== order.status)
    return { error: "Bekor qilingan buyurtmani qayta ochib bo'lmaydi.", statusCode: 400 };
  if (order.status === status) return { order };
  const notification = order.userId ? {
    _id: new ObjectId(), userId: order.userId, type: "order",
    title: "Buyurtma holati yangilandi",
    body: `${order._id} raqamli buyurtmangiz holati: ${status}.`,
    orderId: order._id, readAt: null, created: new Date()
  } : null;
  if (notification) await messages.insertOne(notification);
  let updated;
  try {
    updated = await orders.findOneAndUpdate(
      { _id: order._id, status: order.status },
      { $set: { status } },
      { returnDocument: "after" }
    );
  } catch (error) {
    if (notification) await messages.deleteOne({ _id: notification._id });
    throw error;
  }
  if (!updated) {
    if (notification) await messages.deleteOne({ _id: notification._id });
    return { error: "Buyurtma holati boshqa joyda o'zgartirildi. Qayta yuklang.", statusCode: 409 };
  }
  if (status === "Bekor qilindi")
    for (const item of order.items)
      await products.updateOne({ _id: item.id }, { $inc: { stock: item.q, sold: -item.q } });
  const statusNotes = {
    "Yig'ilmoqda": "Buyurtmangizni yig'ishni boshladik.",
    "Yo'lda": "Kuryer yo'lda — telefoningiz yoningizda bo'lsin.",
    "Yetkazildi": "Xaridingiz uchun rahmat! Mahsulotga saytda baho qoldirishingiz mumkin.",
    "Bekor qilindi": "Savollar bo'lsa, «Yordam» bo'limi orqali yozing."
  };
  notifyCustomerSoon(order.userId,
    `🔔 <b>Buyurtma holati yangilandi</b>\n\n🆔 <code>${order._id}</code>\n<b>${telegramStatus(status)}</b>` +
    (statusNotes[status] ? `\n\n<i>${statusNotes[status]}</i>` : ""));
  return { order: updated };
}

// Qaytarib bo'lmaydigan amallar ikkinchi tugma bilan tasdiqlanadi
async function askTelegramConfirm(callback, question, confirmData, backData) {
  await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: question });
  await tgCall("editMessageReplyMarkup", {
    chat_id: callback.message.chat.id, message_id: callback.message.message_id,
    reply_markup: { inline_keyboard: [
      [telegramButton(question, "⚠️", { callback_data: confirmData, style: "danger" })],
      [telegramButton("Yo'q, ortga", "⬅️", { callback_data: backData })]
    ] }
  });
}
const CANCEL_STATUS_INDEX = STATUSES.indexOf("Bekor qilindi");

async function handleTelegramCallback(callback) {
  if (callback.data === "noop") {
    await tgCall("answerCallbackQuery", { callback_query_id: callback.id });
    return;
  }
  if (String(callback.data || "").startsWith("shop:")) {
    await handleTelegramCustomerCallback(callback);
    return;
  }
  const [type, id, action, confirmed] = String(callback.data || "").split(":");
  const validStatus = action === "back" || (/^\d$/.test(action) && Number(action) < STATUSES.length);
  const needsCancelConfirm = Number(action) === CANCEL_STATUS_INDEX && confirmed !== "yes";
  if (type === "sp" && (action === "page" || (/^\d+$/.test(id) && ["open", "toggle", "edit", "stock", "image"].includes(action)))) {
    const chatId = String(callback.message?.chat?.id || "");
    const seller = await sellers.findOne({ telegramChatId: chatId, status: "approved" });
    if (!seller || String(callback.from?.id) !== String(seller.telegramChatId)) {
      await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: "Bu amal faqat mahsulot egasiga ruxsat etilgan." });
      return;
    }
    if (action === "page" && /^\d+$/.test(id)) {
      await tgCall("answerCallbackQuery", { callback_query_id: callback.id });
      await showTelegramSellerProducts(chatId, seller, callback.message.message_id, Number(id));
      return;
    }
    const productId = Number(id);
    if (!Number.isSafeInteger(productId)) {
      await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: "Mahsulot ID noto'g'ri." });
      return;
    }
    const product = await products.findOne({ _id: productId, sellerId: seller._id });
    if (!product) {
      await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: "Mahsulot topilmadi." });
      return;
    }
    if (action === "open") {
      await tgCall("answerCallbackQuery", { callback_query_id: callback.id });
      await showTelegramSellerProduct(chatId, seller, product, callback.message.message_id);
      return;
    }
    if (action === "toggle") {
      const active = !product.active;
      const updated = await products.updateOne(
        { _id: productId, sellerId: seller._id, active: !!product.active },
        { $set: { active } }
      );
      if (!updated.modifiedCount) {
        await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: "Mahsulot holati o'zgargan. Ro'yxatni yangilang." });
        return;
      }
      await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: active ? "Mahsulot faollashtirildi." : "Mahsulot yashirildi." });
      const updatedProduct = await products.findOne({ _id: productId, sellerId: seller._id });
      if (updatedProduct)
        await showTelegramSellerProduct(chatId, seller, updatedProduct, callback.message.message_id);
      else
        await showTelegramSellerProducts(chatId, seller, callback.message.message_id);
      return;
    }
    // Tugallanmagan admin amali (masalan, ommaviy xabar) sotuvchi javobini o'ziga olib qo'ymasin
    clearTelegramAdminFlows(chatId);
    if (action === "image") {
      telegramSellerFlows.set(chatId, {
        productId, action, expiresAt: Date.now() + 10 * 60 * 1000
      });
      await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: "Rasm yuboring." });
      await telegramSellerSend(callback.message.chat.id,
        `🖼 <b>Rasmni almashtirish</b>\n\n${tgEsc(product.name)} uchun JPG, PNG yoki WebP rasm yuboring (5 MB gacha).\n\n<i>Bekor qilish: /cancel</i>`);
      return;
    }
    telegramSellerFlows.set(chatId, {
      productId,
      action,
      expiresAt: Date.now() + 10 * 60 * 1000
    });
    await tgCall("answerCallbackQuery", {
      callback_query_id: callback.id,
      text: action === "edit" ? "Mahsulotni tahrirlash" : "Omborni o'zgartirish"
    });
    await telegramSellerSend(callback.message.chat.id, action === "edit"
      ? `✏️ <b>Mahsulotni tahrirlash</b>\n\nYangi ma'lumotni bitta xabarda shu tartibda yuboring:\n<code>Nomi | Kategoriya ID | Narxi | Eski narxi | Ombor | Tavsif</code>\n\n` +
        `Hozirgi qiymat — bosib nusxalang va o'zgartiring:\n<code>${tgEsc(`${product.name} | ${product.cat} | ${product.price} | ${product.old} | ${product.stock} | ${product.descr || ""}`)}</code>\n\n` +
        `Kategoriya ID lari:\n${CATEGORIES.map(category => `<code>${category.id}</code> — ${tgEsc(category.name)}`).join("\n")}\n\n<i>Bekor qilish: /cancel</i>`
      : `📦 <b>Omborni o'zgartirish</b>\n\n${tgEsc(product.name)}\nHozir: <b>${product.stock}</b> dona\n\nYangi sonni yuboring (0–999 999).\n\n<i>Bekor qilish: /cancel</i>`);
    return;
  }
  if (type === "so" && /^XR\d{7}$/.test(id) && validStatus) {
    const chatId = String(callback.message?.chat?.id || "");
    const seller = await sellers.findOne({ telegramChatId: chatId, status: "approved" });
    if (!seller || String(callback.from?.id) !== String(seller.telegramChatId)) {
      await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: "Bu amal faqat buyurtmadagi sotuvchiga ruxsat etilgan." });
      return;
    }
    const found = await findSellerOrder(seller, id);
    if (!found) {
      await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: "Buyurtma topilmadi yoki sizga tegishli emas." });
      return;
    }
    if (action === "back") {
      await tgCall("answerCallbackQuery", { callback_query_id: callback.id });
      return showTelegramSellerOrder(chatId, seller, id, callback.message.message_id);
    }
    if (needsCancelConfirm)
      return askTelegramConfirm(callback, "Ha, butun buyurtma bekor qilinsin", `so:${id}:${action}:yes`, `so:${id}:back`);
    const result = await changeOrderStatus(id, STATUSES[Number(action)]);
    await tgCall("answerCallbackQuery", {
      callback_query_id: callback.id, text: result.error || "Butun buyurtma holati yangilandi."
    });
    if (result.order && callback.message)
      await showTelegramSellerOrder(chatId, seller, id, callback.message.message_id);
    return;
  }
  if (type === "seller" && ObjectId.isValid(id) && ["approve", "reject"].includes(action)) {
    if (String(callback.from?.id) !== TG_ADMIN_ID || String(callback.message?.chat?.id) !== String(TG_CHAT)) {
      await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: "Ruxsat yo'q." });
      return;
    }
    const status = action === "approve" ? "approved" : "rejected";
    const seller = await reviewSellerApplication(id, status, String(callback.from.id), callback.message);
    if (!seller) {
      await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: "Ariza topilmadi yoki allaqachon ko'rib chiqilgan." });
      return;
    }
    await tgCall("answerCallbackQuery", {
      callback_query_id: callback.id,
      text: status === "approved" ? "Sotuvchi tasdiqlandi." : "Ariza rad etildi."
    });
    await tgCall("editMessageText", {
      chat_id: callback.message.chat.id,
      message_id: callback.message.message_id,
      text: telegramSellerApplicationText(seller, status === "approved" ? "✔️ <b>Tasdiqlandi</b>" : "❌ <b>Rad etildi</b>"),
      reply_markup: { inline_keyboard: [] }
    });
    return;
  }
  // Buyurtma tugmalari admin guruhida ham ishlaydi, lekin faqat adminning o'zi bosa oladi
  const inAdminGroup = type === "ord" && String(callback.message?.chat?.id) === String(TG_CHAT);
  if (String(callback.from?.id) !== TG_ADMIN_ID || (callback.message?.chat?.type !== "private" && !inAdminGroup)) {
    await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: "Ruxsat yo'q." });
    return;
  }
  if (type === "usr" && USER_CODE_PATTERN.test(id) && action === "message") {
    const chatId = String(callback.message.chat.id);
    clearTelegramAdminFlows(chatId);
    telegramMessageFlows.set(chatId, id);
    await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: "Xabar yuborish rejimi yoqildi." });
    await telegramSend(callback.message.chat.id,
      `📩 <b>Shaxsiy xabar</b> · <code>${id}</code>\n\nXabarni bitta qatorda shu tartibda yozing:\n<code>Sarlavha | Xabar matni</code>\n\nXabar saytdagi «Xabarlar» bo'limiga tushadi.\n\n<i>Bekor qilish: /cancel</i>`);
    return;
  }
  if (type === "usr" && USER_CODE_PATTERN.test(id) && action === "back") {
    await tgCall("answerCallbackQuery", { callback_query_id: callback.id });
    const info = await findTelegramUser(id);
    if (info) await tgCall("editMessageText", {
      chat_id: callback.message.chat.id, message_id: callback.message.message_id,
      text: info.text, reply_markup: info.replyMarkup
    });
    return;
  }
  if (type === "usr" && USER_CODE_PATTERN.test(id) && action === "reset") {
    if (confirmed !== "yes")
      return askTelegramConfirm(callback, "Ha, eski parol bekor qilinsin", `usr:${id}:reset:yes`, `usr:${id}:back`);
    const temporaryPassword = await resetUserPassword(id);
    if (!temporaryPassword) {
      await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: "Foydalanuvchi topilmadi." });
      return;
    }
    await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: "Parol yangilandi." });
    await telegramSend(callback.message.chat.id,
      `🔓 <b>Vaqtinchalik parol</b> · <code>${id}</code>\n\n<code>${temporaryPassword}</code>\n\n<i>Bosib nusxalang va foydalanuvchiga maxfiy yuboring. U shu parol bilan kirgach, darhol yangisini o'rnatadi.</i>`);
    const info = await findTelegramUser(id);
    if (info) await tgCall("editMessageText", {
      chat_id: callback.message.chat.id,
      message_id: callback.message.message_id,
      text: info.text,
      reply_markup: info.replyMarkup
    });
    return;
  }
  if (type === "usr" && USER_CODE_PATTERN.test(id) && ["block", "unblock"].includes(action)) {
    const blocked = action === "block";
    const updated = await setUserBlocked(id, blocked);
    await tgCall("answerCallbackQuery", {
      callback_query_id: callback.id,
      text: updated ? (blocked ? "Foydalanuvchi bloklandi." : "Blokdan chiqarildi.") : "Foydalanuvchi topilmadi."
    });
    if (updated && callback.message) {
      const info = await findTelegramUser(id);
      if (info) await tgCall("editMessageText", {
        chat_id: callback.message.chat.id,
        message_id: callback.message.message_id,
        text: info.text,
        reply_markup: info.replyMarkup
      });
    }
    return;
  }
  if (type === "ord" && /^XR\d{7}$/.test(id) && validStatus) {
    if (needsCancelConfirm)
      return askTelegramConfirm(callback, "Ha, buyurtma bekor qilinsin", `ord:${id}:${action}:yes`, `ord:${id}:back`);
    const result = action === "back" ? { order: true } : await changeOrderStatus(id, STATUSES[Number(action)]);
    await tgCall("answerCallbackQuery", {
      callback_query_id: callback.id,
      ...(action === "back" ? {} : { text: result.error || "Buyurtma holati yangilandi." })
    });
    if (result.order && callback.message) {
      const details = await findTelegramOrder(id);
      if (details) await tgCall("editMessageText", {
        chat_id: callback.message.chat.id,
        message_id: callback.message.message_id,
        text: details.text,
        reply_markup: details.replyMarkup
      });
    }
    return;
  }
  if (type === "report" && ["today", "week", "month"].includes(id)) {
    await tgCall("answerCallbackQuery", { callback_query_id: callback.id });
    await showTelegramReport(callback.message.chat.id, id, callback.message.message_id);
    return;
  }
  if (type === "bc" && ["confirm", "cancel"].includes(id)) {
    const chatId = String(callback.message.chat.id);
    const draft = telegramBroadcastDrafts.get(chatId);
    if (!draft || draft.status !== "ready") {
      await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: "Tasdiqlash oynasi eskirgan." });
      return;
    }
    if (Date.now() - draft.created > 10 * 60 * 1000) {
      telegramBroadcastDrafts.delete(chatId);
      await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: "Tasdiqlash vaqti tugadi." });
      await telegramSend(chatId, "⏰ Tasdiqlash muddati tugadi. <b>Ommaviy xabar</b> tugmasi bilan qaytadan boshlang.");
      return;
    }
    if (id === "cancel") {
      telegramBroadcastDrafts.delete(chatId);
      await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: "Bekor qilindi." });
      await telegramSend(chatId, "❌ Ommaviy xabar bekor qilindi.");
      return;
    }
    draft.status = "sending";
    await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: "Yuborish boshlandi." });
    telegramBroadcastDrafts.delete(chatId);
    await sendTelegramBroadcast(chatId, draft);
    return;
  }
  if (type === "padd") {
    const chatId = String(callback.message.chat.id);
    clearTelegramAdminFlows(chatId);
    telegramPromoFlows.add(chatId);
    await tgCall("answerCallbackQuery", { callback_query_id: callback.id });
    await telegramSend(chatId, TELEGRAM_ADD_PROMO_PROMPT);
    return;
  }
  if (type === "promo" && /^[A-Z0-9_-]{3,24}$/.test(id) && action === "open") {
    await tgCall("answerCallbackQuery", { callback_query_id: callback.id });
    await showTelegramPromo(callback.message.chat.id, id, callback.message.message_id);
    return;
  }
  if (type === "promo" && /^[A-Z0-9_-]{3,24}$/.test(id) && ["toggle", "delete", "back"].includes(action)) {
    if (action === "delete" && confirmed !== "yes")
      return askTelegramConfirm(callback, `Ha, ${id} o'chirilsin`, `promo:${id}:delete:yes`, `promo:${id}:open`);
    if (action === "back") {
      await tgCall("answerCallbackQuery", { callback_query_id: callback.id });
    } else if (action === "delete") {
      const result = await promos.deleteOne({ code: id });
      await tgCall("answerCallbackQuery", {
        callback_query_id: callback.id,
        text: result.deletedCount ? `${id} o'chirildi.` : "Promokod topilmadi."
      });
    } else {
      const promo = await promos.findOne({ code: id });
      if (!promo) {
        await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: "Promokod topilmadi." });
      } else {
        await promos.updateOne({ code: id }, { $set: { active: !promo.active } });
        await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: promo.active ? "Promokod to'xtatildi." : "Promokod yoqildi." });
        await showTelegramPromo(callback.message.chat.id, id, callback.message.message_id);
        return;
      }
    }
    await showTelegramPromos(callback.message.chat.id, callback.message.message_id);
    return;
  }
  await tgCall("answerCallbackQuery", { callback_query_id: callback.id, text: "Bu tugma eskirgan." });
}

function clearTelegramAdminFlows(chatId) {
  for (const flow of [telegramSearches, telegramPromoFlows, telegramMessageFlows,
    telegramBroadcastFlows, telegramBroadcastDrafts, telegramSellerFlows]) flow.delete(String(chatId));
}

async function handleTelegramUpdate(update) {
  if (update.callback_query) {
    await handleTelegramCallback(update.callback_query);
    return;
  }
  const message = update.message;
  if (!message || message.chat?.type !== "private") return;
  const reply = text => telegramSend(message.chat.id, text);
  const text = String(message.text || "").trim();
  const match = text.match(/^\/([a-z]+)(?:@\w+)?(?:\s+([\s\S]+))?$/i);
  const command = match?.[1].toLowerCase();
  const inlineQuery = match?.[2]?.trim();
  if (command === "start" && /^verify_[a-f0-9]{48}$/.test(inlineQuery || ""))
    return startPhoneVerification(message, inlineQuery.slice(7));
  if (message.contact) return finishPhoneVerification(message);
  if (command === "start" && /^link_[a-f0-9]{48}$/.test(inlineQuery || "")) {
    const sellerReply = (text, replyMarkup = { remove_keyboard: true }) =>
      tgCall("sendMessage", { chat_id: message.chat.id, text, reply_markup: replyMarkup });
    const tokenHash = crypto.createHash("sha256").update(inlineQuery.slice(5)).digest("hex");
    try {
      const seller = await sellers.findOneAndUpdate(
        {
          telegramLinkTokenHash: tokenHash,
          telegramLinkExpiresAt: { $gt: new Date() },
          status: "approved",
          telegramChatId: { $exists: false }
        },
        {
          $set: { telegramChatId: String(message.chat.id), telegramLinkedAt: new Date() },
          $unset: { telegramLinkTokenHash: "", telegramLinkExpiresAt: "" }
        },
        { returnDocument: "after" }
      );
      if (!seller) return sellerReply("⚠️ <b>Havola ishlamadi</b>\n\nUlash kodi eskirgan, ishlatilgan yoki arizangiz hali tasdiqlanmagan. Saytdagi sotuvchi kabinetidan yangi havola oling.");
      return sellerReply(
        (telegramChatModes.set(String(message.chat.id), "seller"),
        `✔️ <b>Telegram ulandi!</b>\n\n🏪 ${tgEsc(seller.storeName)} do'konining yangi buyurtmalari endi shu chatga keladi.\n\nPastdagi menyu orqali mahsulot va buyurtmalaringizni boshqaring. Oddiy xaridor menyusi — «${TELEGRAM_SHOP_MENU_BUTTON}» tugmasida.`),
        await defaultTelegramKeyboard(message.chat.id, telegramSellerKeyboard)
      );
    } catch (error) {
      if (error.code === 11000) return sellerReply("⚠️ Bu Telegram akkaunti boshqa sotuvchiga ulangan.");
      throw error;
    }
  }
  const linkedSeller = await sellers.findOne({
    telegramChatId: String(message.from?.id),
    status: "approved"
  });
  const isTelegramAdmin = String(message.from?.id) === TG_ADMIN_ID;
  const chatId = String(message.chat.id);
  if (!linkedSeller && !isTelegramAdmin) {
    telegramChatModes.delete(chatId);
    return handleTelegramCustomerMessage(message, command, text);
  }
  // Xodim: do'kon menyusi (oddiy xaridor kabi) + menyu oxirida "Admin bo'limi" / "Sotuvchi bo'limi"
  const sellerButton = [
    TELEGRAM_SELLER_PRODUCTS_BUTTON,
    TELEGRAM_SELLER_PRODUCT_SEARCH_BUTTON,
    TELEGRAM_SELLER_ORDER_SEARCH_BUTTON,
    TELEGRAM_SELLER_HOME_BUTTON
  ].includes(text);
  const adminButton = [
    TELEGRAM_USER_BUTTON,
    TELEGRAM_ORDER_BUTTON,
    TELEGRAM_PROMOS_BUTTON,
    TELEGRAM_ADD_PROMO_BUTTON,
    TELEGRAM_REPORT_BUTTON,
    TELEGRAM_MESSAGE_STATS_BUTTON,
    TELEGRAM_BROADCAST_BUTTON
  ].includes(text);
  const adminCommand = [
    "report", "messagestats", "xabarstatistika", "broadcast", "promos", "promokodlar",
    "addpromo", "promokod", "editpromo", "promo", "user", "qidir", "buyurtma"
  ].includes(command);
  const sellerCommand = ["product", "mahsulot", "mahsulotlar", "order"].includes(command);
  const sellerFlowPending = telegramSellerFlows.has(chatId);
  const adminFlowPending = telegramSearches.has(chatId) || telegramPromoFlows.has(chatId) ||
    telegramMessageFlows.has(chatId) || telegramBroadcastFlows.has(chatId);
  let mode = telegramChatModes.get(chatId);
  if ((mode === "admin" && !isTelegramAdmin) || (mode === "seller" && !linkedSeller)) {
    telegramChatModes.delete(chatId);
    mode = undefined;
  }
  if (command === "cancel") {
    clearTelegramAdminFlows(chatId);
    telegramCustomerSearches.delete(chatId);
    return reply("❌ Joriy amal bekor qilindi.");
  }
  const shopAction = command === "start" || text === TELEGRAM_SHOP_MENU_BUTTON || [
    TELEGRAM_CUSTOMER_PRODUCTS_BUTTON, TELEGRAM_CUSTOMER_SEARCH_BUTTON, "Mahsulot qidirish",
    TELEGRAM_CUSTOMER_ORDERS_BUTTON, TELEGRAM_CUSTOMER_HELP_BUTTON
  ].includes(text);
  if (shopAction) {
    clearTelegramAdminFlows(chatId);
    telegramChatModes.delete(chatId);
    if (text === TELEGRAM_SHOP_MENU_BUTTON)
      return reply("🛍 <b>Do'kon menyusi</b>\n\nMahsulotlarni ko'ring, qidiring va buyurtma bering — oddiy xaridor kabi.\n\n" +
        `<i>Boshqaruvga qaytish uchun menyu oxiridagi «${isTelegramAdmin ? TELEGRAM_ADMIN_SECTION_BUTTON : TELEGRAM_SELLER_SECTION_BUTTON}» tugmasini bosing.</i>`);
    return handleTelegramCustomerMessage(message, command, text);
  }
  let section = mode;
  if (isTelegramAdmin && (text === TELEGRAM_ADMIN_SECTION_BUTTON || adminButton || adminCommand)) section = "admin";
  else if (linkedSeller && (text === TELEGRAM_SELLER_SECTION_BUTTON || sellerButton || sellerCommand)) section = "seller";
  else if (!command && isTelegramAdmin && adminFlowPending) section = "admin";
  else if (!command && linkedSeller && sellerFlowPending) section = "seller";
  if (section) telegramChatModes.set(chatId, section);
  // Do'kon rejimi: oddiy matn — mahsulot qidiruvi, /help /products /search /orders /support — xaridor menyusi
  if (!section) return handleTelegramCustomerMessage(message, command, text);
  if (section === "seller") {
    if (text === TELEGRAM_SELLER_SECTION_BUTTON) {
      clearTelegramAdminFlows(chatId);
      return handleTelegramSellerMessage(message, linkedSeller, "start", text);
    }
    if (isTelegramAdmin && (sellerButton || sellerCommand)) clearTelegramAdminFlows(chatId);
    return handleTelegramSellerMessage(message, linkedSeller, command, text);
  }
  // Yangi buyruq yoki menyu tugmasi tugallanmagan amalni bekor qiladi; aks holda tugma matni o'sha amalga tushib qoladi
  if (command || adminButton || text === TELEGRAM_ADMIN_SECTION_BUTTON) clearTelegramAdminFlows(chatId);
  if (command === "help" || text === TELEGRAM_ADMIN_SECTION_BUTTON) {
    await reply(
      "📊 <b>Xaridor · Admin bo'limi</b>\n<i>Pastdagi tugmalar yoki buyruqlar orqali boshqaring.</i>\n\n" +
      "<b>Qidiruv</b>\n" +
      "👤 /user — foydalanuvchi (telefon yoki ID)\n" +
      "📦 /buyurtma — buyurtma (XR raqami)\n\n" +
      "<b>Savdo</b>\n" +
      "📊 /report — hisobot: bugun, hafta, oy\n" +
      "🏷 /promos — promokodlar ro'yxati\n" +
      "➕ /addpromo — yangi promokod\n" +
      "✏️ /editpromo — promokodni tahrirlash\n\n" +
      "<b>Xabarlar</b>\n" +
      "📣 /broadcast — barcha foydalanuvchilarga xabar\n" +
      "📩 /messagestats — yetkazilgan va o'qilganlar\n\n" +
      "❌ /cancel — joriy amalni bekor qilish\n" +
      `⬅️ «${TELEGRAM_SHOP_MENU_BUTTON}» — oddiy xaridor menyusiga qaytish`);
    return;
  }
  if (command === "cancel") {
    telegramSellerFlows.delete(chatId);
    telegramSearches.delete(chatId);
    telegramPromoFlows.delete(chatId);
    telegramMessageFlows.delete(chatId);
    telegramBroadcastFlows.delete(chatId);
    telegramBroadcastDrafts.delete(chatId);
    return reply("❌ Joriy amal bekor qilindi.");
  }
  if (command === "report" || text === TELEGRAM_REPORT_BUTTON) {
    telegramSearches.delete(chatId);
    telegramPromoFlows.delete(chatId);
    telegramMessageFlows.delete(chatId);
    telegramBroadcastFlows.delete(chatId);
    telegramBroadcastDrafts.delete(chatId);
    if (inlineQuery) return showTelegramReport(chatId, inlineQuery.toLowerCase());
    return showTelegramReportMenu(chatId);
  }
  if (["messagestats", "xabarstatistika"].includes(command) || text === TELEGRAM_MESSAGE_STATS_BUTTON) {
    telegramSearches.delete(chatId);
    telegramPromoFlows.delete(chatId);
    telegramMessageFlows.delete(chatId);
    telegramBroadcastFlows.delete(chatId);
    telegramBroadcastDrafts.delete(chatId);
    return showTelegramMessageStats(chatId);
  }
  if (command === "broadcast" || text === TELEGRAM_BROADCAST_BUTTON) {
    telegramSearches.delete(chatId);
    telegramPromoFlows.delete(chatId);
    telegramMessageFlows.delete(chatId);
    telegramBroadcastDrafts.delete(chatId);
    telegramBroadcastFlows.add(chatId);
    return reply("📣 <b>Ommaviy xabar</b>\n\nBarcha foydalanuvchilarga boradigan xabarni shu tartibda yozing:\n<code>Sarlavha | Xabar matni</code>\n\nYuborishdan oldin matn va qabul qiluvchilar sonini ko'rib, tasdiqlaysiz.\n\n<i>Bekor qilish: /cancel</i>");
  }
  if (telegramBroadcastFlows.has(chatId) && !command) {
    const separator = text.indexOf("|");
    const title = separator < 0 ? "" : text.slice(0, separator).trim();
    const body = separator < 0 ? "" : text.slice(separator + 1).trim();
    if (!title || !body || title.length > 100 || body.length > 2000)
      return reply("⚠️ <b>Format noto'g'ri yoki matn juda uzun</b>\n\nSarlavha 100, matn 2000 belgigacha:\n<code>Sarlavha | Xabar matni</code>");
    const recipientCount = await users.countDocuments({ role: "user" });
    if (!recipientCount) {
      telegramBroadcastFlows.delete(chatId);
      return reply("⚠️ Xabar yuborilmadi: saytda foydalanuvchilar yo'q.");
    }
    telegramBroadcastFlows.delete(chatId);
    telegramBroadcastDrafts.set(chatId, { title, body, recipientCount, status: "ready", created: Date.now() });
    return telegramSend(chatId,
      `📣 <b>Ommaviy xabarni tasdiqlang</b>\n👤 Qabul qiluvchilar: <b>${recipientCount}</b> kishi\n\n<blockquote><b>${tgEsc(title)}</b>\n${tgEsc(body)}</blockquote>\n\n<i>Xabar saytdagi «Xabarlar» bo'limiga tushadi. Yuborilgach, qaytarib bo'lmaydi.</i>`,
      { inline_keyboard: [
        [telegramButton(`Yuborish · ${recipientCount} kishi`, "📣", { callback_data: "bc:confirm", style: "success" })],
        [telegramButton("Bekor qilish", "❌", { callback_data: "bc:cancel", style: "danger" })]
      ] });
  }
  if (telegramMessageFlows.has(chatId) && !command) {
    const userCode = telegramMessageFlows.get(chatId);
    const separator = text.indexOf("|");
    const title = separator < 0 ? "" : text.slice(0, separator).trim();
    const body = separator < 0 ? "" : text.slice(separator + 1).trim();
    if (!title || !body || title.length > 100 || body.length > 2000)
      return reply("⚠️ <b>Format noto'g'ri yoki matn juda uzun</b>\n\nSarlavha 100, matn 2000 belgigacha:\n<code>Sarlavha | Xabar matni</code>");
    const user = await users.findOne({ userCode, role: "user" }, { projection: { _id: 1 } });
    if (!user) {
      telegramMessageFlows.delete(chatId);
      return reply("⚠️ Foydalanuvchi topilmadi. Qidiruvni qayta boshlang.");
    }
    try {
      await messages.insertOne({
        _id: new ObjectId(), userId: user._id, type: "admin", title, body,
        readAt: null, created: new Date()
      });
    } catch (error) {
      console.warn("Telegram orqali xabar saqlanmadi:", error.message);
      return reply("⚠️ Xabarni saqlab bo'lmadi. Qayta urinib ko'ring.");
    }
    telegramMessageFlows.delete(chatId);
    return reply(`✔️ <b>Xabar yuborildi</b>\n\n👤 <code>${userCode}</code> uni saytdagi «Xabarlar» bo'limida ko'radi.`);
  }
  if (["promos", "promokodlar"].includes(command) || text === TELEGRAM_PROMOS_BUTTON) {
    telegramMessageFlows.delete(chatId);
    telegramBroadcastFlows.delete(chatId);
    telegramBroadcastDrafts.delete(chatId);
    telegramSearches.delete(String(message.chat.id));
    telegramPromoFlows.delete(String(message.chat.id));
    return showTelegramPromos(message.chat.id);
  }
  if (["addpromo", "promokod"].includes(command) || text === TELEGRAM_ADD_PROMO_BUTTON) {
    telegramMessageFlows.delete(chatId);
    telegramBroadcastFlows.delete(chatId);
    telegramBroadcastDrafts.delete(chatId);
    telegramSearches.delete(chatId);
    telegramSearches.delete(String(message.chat.id));
    telegramPromoFlows.add(String(message.chat.id));
    return reply(TELEGRAM_ADD_PROMO_PROMPT);
  }
  if (command === "editpromo") {
    telegramSearches.delete(String(message.chat.id));
    telegramPromoFlows.delete(String(message.chat.id));
    const parts = (inlineQuery || "").split(/\s+/);
    if (![5, 7].includes(parts.length)) return reply("✏️ <b>Promokodni tahrirlash</b>\n\n<code>/editpromo KOD TUR MIQDOR SANA JAMI USER MIN</code>\n\nMisol:\n<code>/editpromo BAHOR10 percent 15 2027-04-30 200 1 -</code>");
    const [code, type, rawValue, rawExpiry, rawLimit, rawUserLimit = "-", rawMinOrder = "-"] = parts;
    const current = await promos.findOne({ code: code.toUpperCase() });
    if (!current) return reply("⚠️ Promokod topilmadi.");
    const expiresAt = telegramPromoExpiry(rawExpiry);
    let updated;
    try {
      updated = readPromo({
        code, type, value: rawValue, expiresAt, maxUses: rawLimit === "-" ? null : rawLimit,
        perUserLimit: rawUserLimit === "-" ? null : rawUserLimit,
        minOrderAmount: rawMinOrder === "-" ? 0 : rawMinOrder
      });
    } catch (e) { return reply(`⚠️ ${tgEsc(e.message)}`); }
    if (updated.maxUses !== null && updated.maxUses < (current.usedCount || 0))
      return reply("⚠️ Umumiy limit allaqachon ishlatilganlar sonidan kam bo'lmasligi kerak.");
    if (updated.perUserLimit !== null && code.toUpperCase() !== "XARID10" &&
        updated.perUserLimit < await highestPromoUserUses(code.toUpperCase()))
      return reply("⚠️ Bir kishiga limit oldin ishlatilgan miqdordan kam bo'lmasligi kerak.");
    await promos.updateOne({ code: current.code }, { $set: {
      type: updated.type, value: updated.value, expiresAt: updated.expiresAt,
      maxUses: updated.maxUses, perUserLimit: updated.perUserLimit,
      minOrderAmount: updated.minOrderAmount, firstOrderOnly: updated.firstOrderOnly
    } });
    return reply(`✔️ <b>Promokod yangilandi</b>\n\n${telegramPromoDetails({ ...current, ...updated })}`);
  }
  if (command === "promo") {
    telegramSearches.delete(String(message.chat.id));
    telegramPromoFlows.delete(String(message.chat.id));
    const [code, action] = (inlineQuery || "").toUpperCase().split(/\s+/);
    if (!/^[A-Z0-9_-]{3,24}$/.test(code || "") || !["ON", "OFF", "DELETE"].includes(action))
      return reply("Foydalanish: <code>/promo KOD on</code>, <code>off</code> yoki <code>delete</code>");
    if (action === "DELETE") {
      const result = await promos.deleteOne({ code });
      return reply(result.deletedCount ? `🗑 <code>${code}</code> o'chirildi.` : "⚠️ Promokod topilmadi.");
    }
    const result = await promos.updateOne({ code }, { $set: { active: action === "ON" } });
    return reply(result.matchedCount ? `${action === "ON" ? "✔️" : "🚫"} <code>${code}</code> ${action === "ON" ? "yoqildi" : "to'xtatildi"}.` : "⚠️ Promokod topilmadi.");
  }
  if (telegramPromoFlows.has(chatId)) {
    const parts = text.split(/\s+/);
    if (![5, 7].includes(parts.length)) return reply("⚠️ <b>Format noto'g'ri</b>\n\n7 ta maydonni bitta qatorda yuboring:\n<code>BAHOR10 percent 10 2027-03-31 100 1 200000</code>\n\n<i>Bekor qilish: /cancel</i>");
    const [code, type, rawValue, rawExpiry, rawLimit, rawUserLimit = "-", rawMinOrder = "-"] = parts;
    const expiresAt = telegramPromoExpiry(rawExpiry);
    let promo;
    try {
      promo = readPromo({
        code, type, value: rawValue, expiresAt, maxUses: rawLimit === "-" ? null : rawLimit,
        perUserLimit: rawUserLimit === "-" ? null : rawUserLimit,
        minOrderAmount: rawMinOrder === "-" ? 0 : rawMinOrder
      });
    } catch (e) { return reply(`⚠️ ${tgEsc(e.message)}`); }
    if (await promos.findOne({ code: promo.code }, { projection: { _id: 1 } }))
      return reply("⚠️ Bu promokod avvaldan mavjud. Boshqa nom tanlang.");
    await promos.insertOne({ ...promo, active: true, usedCount: 0, created: new Date() });
    telegramPromoFlows.delete(chatId);
    return reply(`✔️ <b>Promokod qo'shildi</b>\n\n${telegramPromoDetails({ ...promo, active: true, usedCount: 0 })}`);
  }
  if (["user", "search", "qidir"].includes(command)) {
    telegramSearches.set(String(message.chat.id), "user");
    if (!inlineQuery) return reply("👤 <b>Foydalanuvchini qidirish</b>\n\nTelefon raqami yoki 7 belgili ID ni yuboring.\nMasalan: <code>+998901234567</code> yoki <code>AB12CD3</code>\n\n<i>Bekor qilish: /cancel</i>");
  } else if (command === "buyurtma") {
    telegramSearches.set(String(message.chat.id), "order");
    if (!inlineQuery) return reply("📦 <b>Buyurtmani qidirish</b>\n\nBuyurtma raqamini yuboring.\nMasalan: <code>XR1234567</code>\n\n<i>Bekor qilish: /cancel</i>");
  } else if (text === TELEGRAM_USER_BUTTON) {
    telegramSearches.set(String(message.chat.id), "user");
    return reply("👤 <b>Foydalanuvchini qidirish</b>\n\nTelefon raqami yoki 7 belgili ID ni yuboring.\nMasalan: <code>+998901234567</code> yoki <code>AB12CD3</code>\n\n<i>Bekor qilish: /cancel</i>");
  } else if (text === TELEGRAM_ORDER_BUTTON) {
    telegramSearches.set(String(message.chat.id), "order");
    return reply("📦 <b>Buyurtmani qidirish</b>\n\nBuyurtma raqamini yuboring.\nMasalan: <code>XR1234567</code>\n\n<i>Bekor qilish: /cancel</i>");
  }
  const searchType = command ? (["user", "search", "qidir"].includes(command) ? "user" : command === "buyurtma" ? "order" : null)
    : telegramSearches.get(String(message.chat.id));
  if (!searchType) {
    await reply("Kerakli amalni pastdagi menyudan tanlang yoki /help ni bosing.");
    return;
  }
  const query = inlineQuery || text;
  telegramSearches.delete(String(message.chat.id));
  if (searchType === "user") {
    const phone = normPhone(query), code = query.toUpperCase();
    if (!phone && !USER_CODE_PATTERN.test(code)) {
      await reply("⚠️ Telefon raqami yoki ID noto'g'ri. <b>Foydalanuvchini qidirish</b> tugmasini qayta bosing.");
      return;
    }
    const result = await findTelegramUser(query);
    await telegramSend(message.chat.id, result ? result.text : "⚠️ <b>Foydalanuvchi topilmadi</b>\n\nRaqam yoki ID ni tekshirib, qayta qidiring.",
      result ? result.replyMarkup : null);
    return;
  }
  const result = await findTelegramOrder(query);
  await telegramSend(message.chat.id, result ? result.text : "⚠️ <b>Buyurtma topilmadi</b>\n\nRaqam <code>XR1234567</code> ko'rinishida bo'lishi kerak.",
    result ? result.replyMarkup : null);
}

let stopping = false;
let telegramBusy = false;
async function pollTelegram() {
  let offset = 0;
  while (!stopping) {
    try {
      if (!telegramBotUsername) await connectTelegram();
      const { result } = await tgCall("getUpdates", { offset, timeout: 25, allowed_updates: ["message", "callback_query"] }, 35000);
      for (const update of result) {
        if (stopping) break;
        telegramBusy = true;
        offset = update.update_id + 1;
        try { await handleTelegramUpdate(update); }
        catch (e) {
          console.warn("Telegram buyruq bajarilmadi:", e.message);
          if (update.callback_query) await tgCall("answerCallbackQuery", {
            callback_query_id: update.callback_query.id,
            text: "Xatolik yuz berdi. Qayta urinib ko'ring."
          }).catch(error => console.warn("Telegram tugmasiga javob yuborilmadi:", error.message));
        }
      }
      // Server to'xtayotgan bo'lsa, bajarilgan buyruq qayta kelmasligi uchun Telegramga tasdiqlab qo'yiladi
      if (stopping && telegramBusy) await tgCall("getUpdates", { offset, limit: 1, timeout: 0 }, 3000);
      telegramBusy = false;
    } catch (e) {
      telegramBusy = false;
      if (stopping) return;
      console.warn("Telegram bot buyruqlarini tekshirib bo'lmadi:", e.message);
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
  }
}

// ---- Yordamchilar ----
const sign = u => jwt.sign({ id: String(u._id), role: u.role, ver: u.tokenVersion || 0 }, SECRET, { expiresIn: "30d" });
// Admin tokeni faqat Telegram kodi tasdiqlangach beriladi (mfa belgisi) va 12 soat amal qiladi
const signAdmin = u => jwt.sign({ id: String(u._id), role: u.role, ver: u.tokenVersion || 0, mfa: true }, SECRET, { expiresIn: "12h" });
const ADMIN_CODE_TTL_MS = 5 * 60 * 1000;
const ADMIN_CODE_ATTEMPTS = 5;
const ADMIN_CODE_MAX_ACTIVE = 5;
const adminLoginChallenges = new Map();
const hashAdminCode = (challengeId, code) =>
  crypto.createHmac("sha256", SECRET).update(`${challengeId}:${code}`).digest();
async function startAdminLogin(user) {
  const now = Date.now();
  for (const [id, challenge] of adminLoginChallenges)
    if (challenge.expiresAt <= now) adminLoginChallenges.delete(id);
  const userId = String(user._id);
  if ([...adminLoginChallenges.values()].filter(item => item.userId === userId).length >= ADMIN_CODE_MAX_ACTIVE)
    return { error: "Juda ko'p kod so'raldi. 5 daqiqadan keyin qayta urinib ko'ring.", statusCode: 429 };
  const challengeId = crypto.randomBytes(24).toString("hex");
  const code = String(crypto.randomInt(100000000)).padStart(8, "0");
  adminLoginChallenges.set(challengeId, {
    userId, tokenVersion: user.tokenVersion || 0, codeHash: hashAdminCode(challengeId, code),
    attempts: 0, expiresAt: now + ADMIN_CODE_TTL_MS
  });
  try {
    await tgCall("sendMessage", {
      chat_id: TG_ADMIN_ID,
      text: `🔒 <b>Admin panelga kirish kodi</b>\n\n<code>${code}</code>\n\n⏰ 5 daqiqa amal qiladi. Kodni hech kimga bermang.\n⚠️ <i>Agar hozir siz kirmayotgan bo'lsangiz, parolingiz boshqalarga ma'lum — uni darhol almashtiring.</i>`
    });
  } catch (error) {
    adminLoginChallenges.delete(challengeId);
    console.error("Admin kirish kodi Telegramga yuborilmadi:", error.message);
    return { error: "Kirish kodini Telegramga yuborib bo'lmadi. Botga /start yozganingizni va TG_ADMIN_ID ni tekshiring.", statusCode: 503 };
  }
  return { challengeId };
}
const publicUser = u => ({
  id: u.userCode, name: u.name, phone: u.phone, role: u.role, mustChangePassword: !!u.mustChangePassword,
  phoneVerified: !!u.phoneVerifiedAt, telegramLinked: !!u.telegramChatId
});
const sellerOut = seller => ({
  id: String(seller._id), name: seller.name, phone: seller.phone, email: seller.email,
  storeName: seller.storeName, address: seller.address, status: seller.status,
  emailVerified: !!seller.emailVerifiedAt, telegramLinked: !!seller.telegramChatId
});
function readSellerProfile(body, defaultName) {
  const name = String(body.name || defaultName || "").trim().slice(0, 80);
  const phone = normPhone(body.phone);
  const storeName = String(body.storeName || "").trim().slice(0, 100);
  const address = String(body.address || "").trim().slice(0, 250);
  if (name.length < 2) throw new Error("Ism-familiyani kiriting.");
  if (!phone) throw new Error("Telefon raqami noto'g'ri.");
  if (!storeName) throw new Error("Do'kon nomini kiriting.");
  if (address.length < 5) throw new Error("Do'kon manzilini to'liq kiriting.");
  return { name, phone, storeName, address };
}
function searchConfidence(result) {
  if (!result) return 0;
  return Math.max(
    result.fuzzyScore,
    result.semanticConfidence ?? (result.semanticScore > 0 ? (result.semanticScore - SEARCH_SEMANTIC_THRESHOLD) / (1 - SEARCH_SEMANTIC_THRESHOLD) : 0)
  );
}
async function rankProductQuery(query, allProducts, queryVector, categoryHint = null, fuzzyResults = null) {
  return hybridRank(allProducts, query, queryVector, {
    categories: CATEGORIES,
    semanticThreshold: SEARCH_SEMANTIC_THRESHOLD,
    categoryHint,
    fuzzyResults
  });
}
async function runProductSearch(query, { suggestionsOnly = false } = {}) {
  const allProducts = await loadActiveProducts();
  if (suggestionsOnly) {
    const fuzzy = await rankProductQuery(query, allProducts, null);
    return { results: fuzzy.slice(0, 6).map(item => item.product), correctedQuery: null, suggestions: [] };
  }

  let semanticUnavailable = false;
  const [fuzzyResults, queryVector] = await Promise.all([
    Promise.resolve().then(() => fuzzyRank(allProducts, query, CATEGORIES)),
    cachedQueryEmbedding(query).catch(error => {
      semanticUnavailable = true;
      console.warn("Semantik qidiruv vaqtincha ishlamayapti:", error.message);
      return null;
    })
  ]);
  const vector = queryVector;
  let ranked = await rankProductQuery(query, allProducts, vector, null, fuzzyResults);
  let correctedQuery = null;
  let suggestions = [];
  const top = ranked[0];
  if ((!top || searchConfidence(top) < 0.42) && AI_PROVIDER) {
    const cacheId = searchQueryCacheId(query);
    try {
      let correction = await searchCache.findOne(
        { _id: cacheId, correctedQuery: { $type: "string" } },
        { projection: { correctedQuery: 1, correctedCategory: 1 } }
      );
      if (!correction) {
        const fuzzyCandidates = (await rankProductQuery(query, allProducts, null))
          .slice(0, 20).map(item => item.product);
        const suggested = await correctSearchQuery(query, fuzzyCandidates);
        correction = { correctedQuery: suggested.query, correctedCategory: suggested.category };
        await searchCache.updateOne(
          { _id: cacheId },
          {
            $set: {
              correctedQuery: correction.correctedQuery,
              correctedCategory: correction.correctedCategory,
              correctedAt: new Date(),
              expiresAt: new Date(Date.now() + 30 * 86400000)
            }
          },
          { upsert: true }
        );
      }
      if (canonicalQuery(correction.correctedQuery) !== canonicalQuery(query)) {
        let correctedVector = null;
        try { correctedVector = await cachedQueryEmbedding(correction.correctedQuery); }
        catch (error) {
          semanticUnavailable = true;
          console.warn("Tuzatilgan so'rov embeddingi olinmadi:", error.message);
        }
        const correctedRanked = await rankProductQuery(
          correction.correctedQuery, allProducts, correctedVector, correction.correctedCategory
        );
        if (correctedRanked.length &&
            (!ranked.length || searchConfidence(correctedRanked[0]) > searchConfidence(ranked[0]))) {
          ranked = correctedRanked;
          correctedQuery = correction.correctedQuery;
        }
      }
    } catch (error) {
      console.warn("LLM qidiruv so'rovini tuzatolmadi:", error.message);
    }
  }
  if (!ranked.length) {
    suggestions = [...new Map(allProducts
      .map(product => ({
        product,
        score: fuzzyScore(product, query, CATEGORIES)
      }))
      .filter(item => item.score >= 0.06)
      .sort((left, right) => right.score - left.score ||
        (Number(right.product.sold) || 0) - (Number(left.product.sold) || 0))
      .map(item => [item.product.name, item])).values()]
      .slice(0, 3)
      .map(item => item.product.name);
  }
  return {
    results: ranked.slice(0, SEARCH_RESULT_LIMIT).map(item => item.product),
    correctedQuery,
    suggestions: correctedQuery ? [correctedQuery] : suggestions,
    semanticUnavailable,
    debug: {
      stats: ranked.stats || null,
      scores: ranked.slice(0, SEARCH_RESULT_LIMIT).map(item => ({ id: item.product._id, fuzzy: item.fuzzyScore,
        semantic: item.semanticScore, confidence: item.semanticConfidence, rrf: item.rrfScore }))
    }
  };
}
const productOut = p => ({ id: p._id, name: p.name, cat: p.cat, price: p.price, old: p.old, rating: p.rating,
  sold: p.sold, tags: p.tags || [], icon: p.icon, color: p.color, image: imageUrl("products", p._id, p.image),
  desc: p.descr, stock: p.stock, active: !!p.active, sellerStoreName: p.sellerStoreName || null });
async function publicProductListOut(list) {
  const sellerIds = [...new Map(list.filter(product => product.sellerId && !product.sellerStoreName)
    .map(product => [String(product.sellerId), product.sellerId])).values()];
  const storeNames = sellerIds.length
    ? new Map((await sellers.find({ _id: { $in: sellerIds } }, { projection: { storeName: 1 } }).toArray())
      .map(seller => [String(seller._id), seller.storeName]))
    : new Map();
  return list.map(product => ({
    ...productOut(product),
    sellerStoreName: product.sellerStoreName || storeNames.get(String(product.sellerId)) || null
  }));
}
const orderOut = o => ({ id: o._id, name: o.name, phone: o.phone, city: o.city, addr: o.addr,
  location: o.location || null, pay: o.pay,
  total: o.total, promo: o.promo, status: o.status,
  items: o.items.map(({ id, name, icon, q, price }) => ({ id, name, icon, q, price })),
  created: o.created.toISOString(), tgSent: !!o.tgSent, phoneVerified: !!o.phoneVerified });

function readProductImage(value) {
  if (typeof value !== "string") throw new Error("Mahsulot rasmi noto'g'ri.");
  const match = value.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) throw new Error("JPG, PNG yoki WebP rasm tanlang.");
  const data = Buffer.from(match[2], "base64");
  if (!data.length || data.length > MAX_PRODUCT_IMAGE_BYTES || data.toString("base64") !== match[2])
    throw new Error("Rasm hajmi 5 MB dan oshmasligi kerak.");
  const validSignature = match[1] === "image/jpeg"
    ? data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff
    : match[1] === "image/png"
      ? data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      : data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP";
  if (!validSignature) throw new Error("Rasm faylining formati noto'g'ri.");
  return { contentType: match[1], data: match[2], v: imageVersion(match[2]) };
}

function auth(required = true) {
  return ah(async (req, res, next) => {
    const h = req.headers.authorization || "";
    if (h.startsWith("Bearer ")) {
      try {
        const t = jwt.verify(h.slice(7), SECRET);
        const isSellerToken = t.role === "seller";
        if (isSellerToken && !req.originalUrl.startsWith("/api/seller/")) {
          if (required) return res.status(403).json({ error: "Bu sahifaga sotuvchi akkaunti bilan kirib bo'lmaydi." });
          return next();
        }
        const u = await (isSellerToken ? sellers : users).findOne({ _id: new ObjectId(t.id) });
        if (u && (t.ver || 0) !== (u.tokenVersion || 0))
          return res.status(401).json({ error: "Sessiya muddati tugagan. Qayta kiring." });
        if (u?.role === "admin" && t.mfa !== true) {
          if (required) return res.status(401).json({ error: "Admin sifatida Telegram kodi bilan qayta kiring." });
          return next();
        }
        if (u && u.blockedAt) return res.status(403).json({ error: "Akkauntingiz bloklangan." });
        if (u?.mustChangePassword && !["/api/me", "/api/auth/change-password"].includes(req.path))
          return res.status(403).json({ error: "Davom etish uchun vaqtinchalik parolni yangilang." });
        if (u) req.user = u;
      } catch {}
    }
    if (required && !req.user) return res.status(401).json({ error: "Avval tizimga kiring." });
    next();
  });
}
const adminOnly = (req, res, next) =>
  req.user && req.user.role === "admin" ? next() : res.status(403).json({ error: "Ruxsat yo'q." });
const sellerOnly = (req, res, next) =>
  req.user && req.user.role === "seller" ? next() : res.status(403).json({ error: "Sotuvchi akkaunti talab qilinadi." });

// ---- Express ----
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1); // Render/Railway orqasida haqiqiy IP ni ko'rish uchun
// Render oldida Cloudflare turadi: req.ip uning manzili bo'lib qolsa, hamma xaridor bitta limitga tushib qoladi
const clientIp = req => {
  const ip = process.env.RENDER ? String(req.headers["cf-connecting-ip"] || "").trim() : "";
  return net.isIP(ip) ? ip : req.ip;
};
app.use(compression());
// Katta so'rov (rasm) faqat admin/sotuvchi routerlarida, token tekshirilgandan keyin o'qiladi
const smallJson = express.json({ limit: "100kb" });
const imageJson = express.json({ limit: "7mb" });
app.use((req, res, next) =>
  /^\/api\/(?:admin|seller)(?:\/|$)/i.test(req.path) ? next() : smallJson(req, res, next));
app.use((req, res, next) => {
  res.set({ "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin" });
  // Mini App ni Telegram Web/Desktop iframe ichida ochadi: faqat /tg/ sahifasi Telegram domenlariga ruxsat beradi
  if (/^\/tg(?:\/|$)/.test(req.path))
    res.set("Content-Security-Policy", "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org");
  else
    res.set("X-Frame-Options", "DENY");
  next();
});
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIp,
  message: { error: "Juda ko'p urinish. 15 daqiqadan keyin qayta urinib ko'ring." } });
const sellerAuthLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIp,
  message: { error: "Juda ko'p urinish. Bir soatdan keyin qayta urinib ko'ring." } });
const orderLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIp,
  message: { error: "Juda ko'p buyurtma. Keyinroq urinib ko'ring." } });
const productSearchLimiter = rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIp,
  message: { error: "Qidiruv so'rovlari limiti tugadi. Birozdan keyin qayta urinib ko'ring." } });

const isImagePath = req => /^\/(?:products|slides)\/[^/]+\/image\/?$/i.test(req.path);
const apiLimiter = rateLimit({ windowMs: 60 * 1000, limit: 600, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIp,
  skip: req => req.path === "/health" || isImagePath(req),
  message: { error: "Juda ko'p so'rov. Bir daqiqadan keyin qayta urinib ko'ring." } });
const imageLimiter = rateLimit({ windowMs: 60 * 1000, limit: 1200, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIp,
  skip: req => !isImagePath(req),
  message: { error: "Juda ko'p so'rov. Bir daqiqadan keyin qayta urinib ko'ring." } });
app.use("/api", apiLimiter, imageLimiter, (req, res, next) => {
  // Mahsulot yoki ombor o'zgargan bo'lishi mumkin: keshni yangilash
  if (req.method !== "GET" && /^\/(?:admin|seller|orders)(?:\/|$)/i.test(req.path))
    res.on("finish", () => { if (res.statusCode < 400) clearActiveProductsCache(); });
  next();
});

// ---- Ochiq API ----
// Cron (cron-job.org, UptimeRobot) shu manzilni chaqirib saytni uyg'oq saqlaydi; baza ishlamasa 503 qaytadi
let healthCheck = null;
function databaseHealthy() {
  if (healthCheck && healthCheck.expiresAt > Date.now()) return healthCheck.promise;
  const promise = Promise.race([
    db.command({ ping: 1 }).then(() => true, () => false),
    new Promise(resolve => setTimeout(() => resolve(false), 5000).unref())
  ]);
  healthCheck = { promise, expiresAt: Date.now() + 10000 };
  return promise;
}
app.get("/api/health", ah(async (req, res) => {
  const ok = !stopping && await databaseHealthy();
  res.set("Cache-Control", "no-store").status(ok ? 200 : 503).json({ ok });
}));
app.get("/api/categories", (req, res) => res.json(CATEGORIES));
app.get("/api/slides", ah(async (req, res) =>
  res.json((await slides.find({}, { projection: { "image.data": 0 } }).sort({ created: 1, _id: 1 }).toArray()).map(s => ({
    id: String(s._id), title: s.title, description: s.description, category: s.category || null,
    icon: s.icon || "sparkles", bg: s.bg || "linear-gradient(120deg,#F2A900,#17807A)",
    image: imageUrl("slides", s._id, s.image)
  })))));
app.get("/api/slides/:id/image", ah(async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) return res.status(404).end();
  await sendImage(req, res, slides, "slides", new ObjectId(req.params.id));
}));
app.get("/api/promos/:code", ah(async (req, res) => {
  const code = String(req.params.code || "").trim().toUpperCase();
  const promo = await promos.findOne(promoFilter(code));
  if (!promo) return res.status(400).json({ error: "Promokod noto'g'ri, muddati tugagan yoki limiti to'lgan." });
  res.json(promoOut(promo));
}));
app.get("/api/search", productSearchLimiter, ah(async (req, res) => {
  const startedAt = performance.now();
  const query = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
  if (!query) return res.status(400).json({ error: "Qidiruv so'rovini kiriting." });
  const suggestionsOnly = req.query.suggest === "1";
  const result = await runProductSearch(query, { suggestionsOnly });
  if (!suggestionsOnly && !result.results.length) {
    const now = new Date();
    const day = now.toISOString().slice(0, 10);
    await searchQueries.updateOne(
      { normalized: canonicalQuery(query), day },
      {
        $set: { query, lastSeen: now, expireAt: new Date(now.getTime() + 90 * 86400000) },
        $setOnInsert: { firstSeen: now },
        $inc: { count: 1 }
      },
      { upsert: true }
    );
  }
  res.json({
    query,
    correctedQuery: result.correctedQuery,
    suggestions: result.suggestions,
    results: await publicProductListOut(result.results),
    semanticUnavailable: !!result.semanticUnavailable,
    ...(req.query.debug === "1" && result.debug ? { debug: result.debug } : {}),
    durationMs: Math.round(performance.now() - startedAt)
  });
}));
app.get("/api/products", ah(async (req, res) =>
  res.json(await publicProductListOut(await loadActiveProducts()))));
app.get("/api/products/:id/reviews", auth(false), ah(async (req, res) => {
  const productId = Number(req.params.id);
  if (!Number.isSafeInteger(productId)) return res.status(404).json({ error: "Mahsulot topilmadi." });
  const product = await products.findOne({ _id: productId, active: true }, { projection: { _id: 1 } });
  if (!product) return res.status(404).json({ error: "Mahsulot topilmadi." });
  const [list, totals, myReview, eligible] = await Promise.all([
    reviews.find({ productId, status: "approved", purchaseVerified: true }).sort({ created: -1 }).limit(50).toArray(),
    reviews.aggregate([
      { $match: { productId, status: "approved", purchaseVerified: true } },
      { $group: { _id: null, count: { $sum: 1 }, average: { $avg: "$rating" } } }
    ]).toArray(),
    req.user?.role === "user" ? reviews.findOne({ productId, userId: req.user._id, purchaseVerified: true }) : null,
    req.user?.role === "user" ? orders.findOne({
      userId: req.user._id, status: "Yetkazildi", "items.id": productId
    }, { projection: { _id: 1 } }) : null
  ]);
  const average = totals[0] ? Math.round(totals[0].average * 10) / 10 : 0;
  res.json({
    count: totals[0]?.count || 0, average,
    reviews: list.map(review => ({
      id: String(review._id), name: review.userName, rating: review.rating,
      body: review.body, created: review.created
    })),
    myReview: myReview ? { status: myReview.status, rating: myReview.rating, body: myReview.body } : null,
    eligible: !!eligible
  });
}));
app.post("/api/products/:id/reviews", auth(), ah(async (req, res) => {
  const productId = Number(req.params.id);
  const rating = Number(req.body.rating);
  const body = String(req.body.body || "").trim();
  if (!Number.isSafeInteger(productId)) return res.status(404).json({ error: "Mahsulot topilmadi." });
  if (req.user.role !== "user") return res.status(403).json({ error: "Sharhni faqat foydalanuvchi akkaunti bilan yuborish mumkin." });
  if (!Number.isInteger(rating) || rating < 1 || rating > 5)
    return res.status(400).json({ error: "Bahoni 1 dan 5 gacha tanlang." });
  if (body.length < 5 || body.length > 1000)
    return res.status(400).json({ error: "Sharh 5 dan 1000 belgigacha bo'lishi kerak." });
  const product = await products.findOne({ _id: productId, active: true }, { projection: { _id: 1 } });
  if (!product) return res.status(404).json({ error: "Mahsulot topilmadi." });
  const eligible = await orders.findOne({
    userId: req.user._id, status: "Yetkazildi", "items.id": productId
  }, { projection: { _id: 1 } });
  if (!eligible)
    return res.status(403).json({ error: "Sharh faqat shu mahsulot buyurtmangizda bo'lib, holati «Yetkazildi» bo'lganda yoziladi." });
  const existing = await reviews.findOne({ productId, userId: req.user._id });
  if (existing) {
    if (!existing.purchaseVerified) {
      await reviews.updateOne({ _id: existing._id }, {
        $set: { rating, body, status: "pending", purchaseVerified: true, updated: new Date() }
      });
      return res.json({ ok: true, status: "pending" });
    }
    if (existing.status !== "pending")
      return res.status(409).json({ error: "Bu mahsulotga sharh allaqachon yuborilgan." });
    await reviews.updateOne({ _id: existing._id, status: "pending" }, {
      $set: { rating, body, purchaseVerified: true, updated: new Date() }
    });
    return res.json({ ok: true, status: "pending" });
  }
  try {
    await reviews.insertOne({
      _id: new ObjectId(), productId, userId: req.user._id,
      userCode: req.user.userCode, userName: req.user.name,
      rating, body, status: "pending", purchaseVerified: true, created: new Date()
    });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: "Bu mahsulotga sharh allaqachon yuborilgan." });
    throw error;
  }
  res.json({ ok: true, status: "pending" });
}));
app.get("/api/products/:id/image", ah(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id)) return res.status(404).end();
  await sendImage(req, res, products, "products", id);
}));

app.get("/api/seller/google-config", (req, res) => {
  if (!GOOGLE_CLIENT_ID) return res.status(503).json({ error: "Google orqali kirish sozlanmagan." });
  res.json({ clientId: GOOGLE_CLIENT_ID });
});

app.post("/api/seller/google", sellerAuthLimiter, smallJson, ah(async (req, res) => {
  if (!GOOGLE_CLIENT_ID) return res.status(503).json({ error: "Google orqali kirish sozlanmagan." });
  const credential = typeof req.body.credential === "string" ? req.body.credential : "";
  if (!credential || credential.length > 10000)
    return res.status(400).json({ error: "Google tokeni noto'g'ri." });
  let googleUser;
  try {
    const ticket = await googleOAuthClient.verifyIdToken({ idToken: credential, audience: GOOGLE_CLIENT_ID });
    const payload = ticket.getPayload();
    if (!payload?.sub || !payload.email || payload.email_verified !== true)
      return res.status(401).json({ error: "Google akkaunt emaili tasdiqlanmagan." });
    googleUser = {
      sub: payload.sub,
      email: payload.email.trim().toLowerCase(),
      name: String(payload.name || "").trim().slice(0, 80)
    };
  } catch {
    return res.status(401).json({ error: "Google orqali tasdiqlash amalga oshmadi. Qayta urinib ko'ring." });
  }

  let seller = await sellers.findOne({ email: googleUser.email });
  if (seller?.blockedAt) return res.status(403).json({ error: "Sotuvchi akkauntingiz bloklangan." });
  const profileSubmitted = req.body.profileSubmitted === true;
  if (!seller) {
    if (!profileSubmitted) {
      return res.json({
        needsProfile: true, email: googleUser.email, name: googleUser.name
      });
    }
    let profile;
    try { profile = readSellerProfile(req.body, googleUser.name); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    const doc = {
      _id: new ObjectId(), role: "seller", ...profile, email: googleUser.email,
      googleSub: googleUser.sub, emailVerifiedAt: new Date(),
      status: "pending", tokenVersion: 0, created: new Date()
    };
    try {
      await sellers.insertOne(doc);
      seller = doc;
    } catch (error) {
      if (error.code === 11000)
        return res.status(409).json({ error: "Bu telefon raqami allaqachon sotuvchi akkauntida ishlatilgan." });
      throw error;
    }
    notifySellerApplication(seller).catch(error =>
      console.warn("Telegramga sotuvchi arizasi yuborilmadi:", error.message));
    const token = jwt.sign({ id: String(seller._id), role: "seller", ver: seller.tokenVersion || 0 }, SECRET, { expiresIn: "30d" });
    return res.status(201).json({ token, seller: sellerOut(seller) });
  } else {
    if (seller.googleSub && seller.googleSub !== googleUser.sub)
      return res.status(401).json({ error: "Google akkaunt mos kelmadi." });
    let updates = {};
    if (!seller.googleSub) updates.googleSub = googleUser.sub;
    if (!seller.emailVerifiedAt) updates.emailVerifiedAt = new Date();
    if (!seller.phone || !seller.storeName || !seller.address) {
      if (!profileSubmitted)
        return res.json({ needsProfile: true, email: seller.email, name: seller.name || googleUser.name });
      try { updates = { ...updates, ...readSellerProfile(req.body, googleUser.name) }; }
      catch (error) { return res.status(400).json({ error: error.message }); }
    }
    if (Object.keys(updates).length) {
      await sellers.updateOne({ _id: seller._id }, { $set: updates });
      seller = { ...seller, ...updates };
    }
  }

  const token = jwt.sign({ id: String(seller._id), role: "seller", ver: seller.tokenVersion || 0 }, SECRET, { expiresIn: "30d" });
  res.json({ token, seller: sellerOut(seller) });
}));

app.post("/api/auth/register", authLimiter, ah(async (req, res) => {
  const name = String(req.body.name || "").trim().slice(0, 80);
  const phone = normPhone(req.body.phone);
  const pass = String(req.body.pass || "");
  if (name.length < 2) return res.status(400).json({ error: "Ismni kiriting." });
  if (!phone) return res.status(400).json({ error: "Telefon raqami noto'g'ri." });
  if (pass.length < 6 || pass.length > 100) return res.status(400).json({ error: "Parol kamida 6 belgi bo'lsin." });
  const doc = { name, phone, passHash: await bcrypt.hash(pass, 10), role: "user", created: new Date() };
  for (let attempt = 0; attempt < 5; attempt++) {
    doc.userCode = await nextUserCode();
    try { await users.insertOne(doc); break; }
    catch (e) {
      if (e.code === 11000 && e.keyPattern?.userCode && attempt < 4) continue;
      if (e.code === 11000 && e.keyPattern?.phone) return res.status(409).json({ error: "Bu raqam ro'yxatdan o'tgan." });
      throw e;
    }
  }
  res.json({ token: sign(doc), user: publicUser(doc) });
}));

app.post("/api/auth/login", authLimiter, ah(async (req, res) => {
  const phone = normPhone(req.body.phone);
  const u = phone && await users.findOne({ phone });
  if (!u || !(await bcrypt.compare(String(req.body.pass || ""), u.passHash)))
    return res.status(401).json({ error: "Telefon yoki parol noto'g'ri." });
  if (u.blockedAt) return res.status(403).json({ error: "Akkauntingiz bloklangan." });
  if (u.role === "admin") {
    const result = await startAdminLogin(u);
    if (result.error) return res.status(result.statusCode).json({ error: result.error });
    return res.json({ mfaRequired: true, challengeId: result.challengeId });
  }
  res.json({ token: sign(u), user: publicUser(u) });
}));

app.post("/api/auth/verify-admin", authLimiter, ah(async (req, res) => {
  const challengeId = String(req.body.challengeId || "");
  const code = String(req.body.code || "").trim();
  const challenge = adminLoginChallenges.get(challengeId);
  if (!challenge || challenge.expiresAt <= Date.now()) {
    adminLoginChallenges.delete(challengeId);
    return res.status(401).json({ error: "Kod eskirgan. Qaytadan kiring.", restart: true });
  }
  challenge.attempts++;
  if (!crypto.timingSafeEqual(challenge.codeHash, hashAdminCode(challengeId, code))) {
    // Urinishlar tugagan so'rov muddati o'tguncha saqlanadi, shunda u faol so'rovlar limitiga kiradi
    if (challenge.attempts >= ADMIN_CODE_ATTEMPTS) challenge.codeHash = crypto.randomBytes(32);
    return res.status(401).json(challenge.attempts >= ADMIN_CODE_ATTEMPTS
      ? { error: "Urinishlar tugadi. Qaytadan kiring.", restart: true }
      : { error: "Kod noto'g'ri." });
  }
  adminLoginChallenges.delete(challengeId);
  const user = await users.findOne({ _id: new ObjectId(challenge.userId), role: "admin" });
  if (!user || user.blockedAt || (user.tokenVersion || 0) !== challenge.tokenVersion)
    return res.status(401).json({ error: "Qaytadan kiring.", restart: true });
  res.json({ token: signAdmin(user), user: publicUser(user) });
}));

app.post("/api/auth/change-password", auth(), ah(async (req, res) => {
  const pass = String(req.body.pass || "");
  if (!req.user.mustChangePassword || req.user.role !== "user")
    return res.status(403).json({ error: "Parolni yangilash uchun vaqtinchalik parol bilan kiring." });
  if (pass.length < 8 || pass.length > 100)
    return res.status(400).json({ error: "Yangi parol 8 dan 100 tagacha belgi bo'lishi kerak." });
  const result = await users.updateOne(
    { _id: req.user._id, mustChangePassword: true, tokenVersion: req.user.tokenVersion || 0 },
    {
      $set: { passHash: await bcrypt.hash(pass, 10) },
      $unset: { mustChangePassword: "" },
      $inc: { tokenVersion: 1 }
    }
  );
  if (!result.modifiedCount) return res.status(409).json({ error: "Parol yangilanmadi. Qayta kiring." });
  const user = await users.findOne({ _id: req.user._id });
  res.json({ token: sign(user), user: publicUser(user) });
}));

app.post("/api/auth/telegram-verify", auth(), ah(async (req, res) => {
  if (req.user.role !== "user") return res.status(400).json({ error: "Tasdiqlash faqat xaridor akkaunti uchun." });
  if (req.user.phoneVerifiedAt && req.user.telegramChatId)
    return res.status(409).json({ error: "Raqamingiz allaqachon tasdiqlangan." });
  if (!telegramBotUsername)
    return res.status(503).json({ error: "Telegram bot hozircha tayyor emas. Birozdan so'ng qayta urinib ko'ring." });
  const rawToken = crypto.randomBytes(24).toString("hex");
  await users.updateOne({ _id: req.user._id }, { $set: {
    phoneVerifyTokenHash: crypto.createHash("sha256").update(rawToken).digest("hex"),
    phoneVerifyExpiresAt: new Date(Date.now() + PHONE_VERIFY_TTL_MS)
  } });
  res.json({ botUrl: `https://t.me/${telegramBotUsername}?start=verify_${rawToken}` });
}));

app.get("/api/me", auth(), (req, res) => res.json(publicUser(req.user)));

// ---- Telegram Mini App (faqat xaridorlar) ----
// initData Telegram imzosi bilan keladi: hash bot tokenidan olingan kalit bilan tekshiriladi (core.telegram.org/bots/webapps)
function verifyTelegramInitData(initData) {
  const params = new URLSearchParams(String(initData || "").slice(0, 4096));
  const hash = params.get("hash") || "";
  if (!/^[a-f0-9]{64}$/.test(hash)) return null;
  params.delete("hash");
  const checkString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`).join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(TG_TOKEN).digest();
  const expected = crypto.createHmac("sha256", secret).update(checkString).digest();
  if (!crypto.timingSafeEqual(expected, Buffer.from(hash, "hex"))) return null;
  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || Date.now() / 1000 - authDate > 24 * 60 * 60) return null;
  try {
    const user = JSON.parse(params.get("user") || "null");
    return user && Number.isSafeInteger(user.id) ? user : null;
  } catch {
    return null;
  }
}
const miniAppLimiter = rateLimit({ windowMs: 60 * 1000, limit: 40, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIp,
  message: { error: "Juda ko'p urinish. Birozdan keyin qayta urinib ko'ring." } });
const MINI_APP_CONFIG = { pays: PAYS, freeShip: FREE_SHIP, ship: SHIP, supportUrl: TELEGRAM_CUSTOMER_SUPPORT_URL };

app.post("/api/tg/session", miniAppLimiter, ah(async (req, res) => {
  const telegramUser = verifyTelegramInitData(req.body?.initData);
  if (!telegramUser) return res.status(401).json({ error: "Mini ilovani Telegram ichida qayta oching." });
  const user = await users.findOne({ telegramChatId: String(telegramUser.id), role: "user" });
  if (!user) return res.json({ linked: false, config: MINI_APP_CONFIG, firstName: String(telegramUser.first_name || "").slice(0, 40) });
  if (user.blockedAt) return res.status(403).json({ error: "Akkauntingiz bloklangan. Yordam uchun operatorga yozing." });
  res.json({ linked: true, token: sign(user), user: publicUser(user), config: MINI_APP_CONFIG });
}));

// ---- Buyurtmalar ----
app.post("/api/orders", orderLimiter, auth(), ah(async (req, res) => {
  const b = req.body || {};
  const name = String(b.name || "").trim().slice(0, 80);
  const phone = normPhone(b.phone);
  const city = String(b.city || "").trim().slice(0, 40);
  const addr = String(b.addr || "").trim().slice(0, 300);
  const lat = Number(b.lat), lng = Number(b.lng);
  const coordinatesProvided = b.lat !== undefined && b.lat !== null && String(b.lat).trim() !== "" &&
    b.lng !== undefined && b.lng !== null && String(b.lng).trim() !== "";
  const location = coordinatesProvided && Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
    Number.isFinite(lng) && lng >= -180 && lng <= 180 ? { lat, lng } : null;
  const pay = PAYS.includes(b.pay) ? b.pay : null;
  if (name.length < 2 || !city || addr.length < 3 || !pay || !location)
    return res.status(400).json({ error: "Barcha maydonlarni to'ldiring va xaritada manzilni tanlang." });
  if (!phone) return res.status(400).json({ error: "Telefon raqami noto'g'ri." });
  if (!Array.isArray(b.items) || !b.items.length || b.items.length > 50) return res.status(400).json({ error: "Savat bo'sh." });

  const qty = new Map();
  for (const it of b.items) {
    const id = Number(it.id), q = Number(it.q);
    if (!Number.isInteger(id) || !Number.isInteger(q) || q < 1 || q > 99) return res.status(400).json({ error: "Savat ma'lumoti noto'g'ri." });
    qty.set(id, (qty.get(id) || 0) + q);
  }
  const ids = [...qty.keys()];
  const found = await products.find({ _id: { $in: ids }, active: true }, { projection: PRODUCT_LIST_PROJECTION }).toArray();
  if (found.length !== ids.length) return res.status(400).json({ error: "Mahsulot topilmadi yoki sotuvdan olingan." });
  const promoCode = String(b.promo || "").trim().toUpperCase();
  const selectedPromo = promoCode ? await promos.findOne(promoFilter(promoCode)) : null;
  if (promoCode && !selectedPromo) return res.status(400).json({ error: "Promokod noto'g'ri, muddati tugagan yoki limiti to'lgan." });
  const items = found.map(p => ({
    id: p._id, name: p.name, icon: p.icon, q: qty.get(p._id), price: p.price,
    ...(p.sellerId ? {
      sellerId: String(p.sellerId),
      sellerStoreName: p.sellerStoreName || null
    } : {})
  }));
  try { await orderTelegramTargets({ items }); }
  catch (error) { return res.status(409).json({ error: "Buyurtmani qabul qilib bo'lmadi. " + error.message }); }
  const sub = items.reduce((s, i) => s + i.price * i.q, 0);
  if (selectedPromo?.minOrderAmount && sub < selectedPromo.minOrderAmount)
    return res.status(400).json({ error: `Bu promokod ${fmtSum(selectedPromo.minOrderAmount)} yoki undan yuqori xaridga amal qiladi.` });
  if ((selectedPromo?.firstOrderOnly || selectedPromo?.code === "XARID10") &&
      await orders.countDocuments({ userId: req.user._id }) > 0)
    return res.status(400).json({ error: "XARID10 faqat birinchi xarid uchun amal qiladi." });

  // Omborni kamaytirish (har biri alohida, shartli); xato bo'lsa qaytariladi
  const done = [];
  const rollback = () => Promise.all(done.map(([id, q]) => products.updateOne({ _id: id }, { $inc: { stock: q, sold: -q } })));
  for (const p of found) {
    const q = qty.get(p._id);
    const r = await products.updateOne({ _id: p._id, active: true, stock: { $gte: q } }, { $inc: { stock: -q, sold: q } });
    if (!r.modifiedCount) {
      await rollback();
      return res.status(400).json({ error: `«${p.name}» omborda yetarli emas.` });
    }
    done.push([p._id, q]);
  }

  const discount = selectedPromo
    ? selectedPromo.type === "percent" ? Math.round(sub * selectedPromo.value / 100) : Math.min(sub, selectedPromo.value)
    : 0;
  let promoTotalReserved = false, promoUserReserved = false;
  if (selectedPromo) {
    let claimed;
    try { claimed = await promos.updateOne(promoFilter(selectedPromo.code), { $inc: { usedCount: 1 } }); }
    catch (e) { await rollback(); throw e; }
    if (!claimed.modifiedCount) {
      await rollback();
      return res.status(400).json({ error: "Promokod limiti tugadi yoki endi amal qilmaydi." });
    }
    promoTotalReserved = true;
    try {
      promoUserReserved = await reservePromoUserUse(selectedPromo, req.user._id);
    } catch (e) {
      await promos.updateOne({ code: selectedPromo.code, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } });
      await rollback();
      throw e;
    }
    if (!promoUserReserved) {
      await promos.updateOne({ code: selectedPromo.code, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } });
      await rollback();
      return res.status(400).json({ error: selectedPromo.code === "XARID10"
        ? "XARID10 faqat birinchi xarid uchun va bir marta ishlatiladi."
        : "Bu promokod uchun foydalanish limitingiz tugagan." });
    }
  }
  const total = sub - discount + (sub - discount < FREE_SHIP ? SHIP : 0);

  let order;
  try {
    for (let k = 0; k < 5 && !order; k++) {
      const doc = { _id: "XR" + crypto.randomInt(1000000, 9999999), userId: req.user._id, name, phone, city, addr, location, pay,
        total, promo: selectedPromo?.code || null, status: STATUSES[0], items,
        phoneVerified: !!req.user.phoneVerifiedAt && phone === req.user.phone, created: new Date(), tgSent: false };
      try { await orders.insertOne(doc); order = doc; }
      catch (e) { if (e.code !== 11000) throw e; }
    }
    if (!order) throw new Error("Buyurtma raqamini yaratib bo'lmadi.");
  } catch (e) {
    await rollback();
    if (selectedPromo && promoTotalReserved)
      await promos.updateOne({ code: selectedPromo.code, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } });
    if (selectedPromo && promoUserReserved) await releasePromoUserUse(selectedPromo, req.user._id);
    throw e;
  }
  sendOrderToTelegram(order).catch(e => console.warn("Telegram (qayta uriniladi):", e.message));
  notifyCustomerSoon(order.userId,
    `✔️ <b>Buyurtmangiz qabul qilindi!</b>\n\n🆔 <code>${order._id}</code>\n💸 Jami: <b>${fmtSum(order.total)}</b>\n\n🔔 <i>Holati o'zgarsa, shu yerga darhol yozamiz.</i>`);
  res.json(orderOut(order));
}));

app.get("/api/orders/my", auth(), ah(async (req, res) =>
  res.json((await orders.find({ userId: req.user._id }).sort({ created: -1 }).toArray()).map(orderOut))));

app.get("/api/messages", auth(), ah(async (req, res) => {
  const [list, unreadCount] = await Promise.all([
    messages.find({ userId: req.user._id }).sort({ created: -1 }).limit(100).toArray(),
    messages.countDocuments({ userId: req.user._id, readAt: null })
  ]);
  res.json({
    unreadCount,
    messages: list.map(m => ({
      id: String(m._id), type: m.type, title: m.title, body: m.body,
      orderId: m.orderId || null, read: !!m.readAt, created: m.created
    }))
  });
}));

app.post("/api/messages/read", auth(), ah(async (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
  if (ids.length > 100 || ids.some(id => typeof id !== "string" || !ObjectId.isValid(id)))
    return res.status(400).json({ error: "Xabarlar ro'yxati noto'g'ri." });
  await messages.updateMany(
    { _id: { $in: ids.map(id => new ObjectId(id)) }, userId: req.user._id, readAt: null },
    { $set: { readAt: new Date() } }
  );
  res.json({ ok: true, unreadCount: await messages.countDocuments({ userId: req.user._id, readAt: null }) });
}));

// ---- Admin ----
const admin = express.Router();
admin.use(auth(), adminOnly, imageJson);

admin.get("/sellers", ah(async (req, res) => {
  const status = req.query.status === undefined ? "pending" : req.query.status;
  if (!["pending", "approved", "blocked"].includes(status))
    return res.status(400).json({ error: "Sotuvchi holati noto'g'ri." });
  const list = await sellers.find({ status }).sort({ created: 1 }).limit(status === "pending" ? 200 : 1000).toArray();
  res.json(list.map(sellerOut));
}));

admin.patch("/sellers/:id/block", ah(async (req, res) => {
  if (typeof req.body.blocked !== "boolean") return res.status(400).json({ error: "Bloklash holati noto'g'ri." });
  const seller = await setSellerBlocked(req.params.id, req.body.blocked, req.user._id);
  if (!seller) return res.status(404).json({ error: "Tasdiqlangan sotuvchi topilmadi." });
  res.json(sellerOut(seller));
}));

admin.patch("/sellers/:id", ah(async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: "Sotuvchi ID noto'g'ri." });
  if (!["approved", "rejected"].includes(req.body.status))
    return res.status(400).json({ error: "Sotuvchi holati noto'g'ri." });
  const result = await reviewSellerApplication(req.params.id, req.body.status, req.user._id);
  if (!result) return res.status(409).json({ error: "Sotuvchi topilmadi yoki email hali tasdiqlanmagan." });
  res.json(sellerOut(result));
}));

admin.get("/stats", ah(async (req, res) => {
  const tz = 5 * 3600e3; // Toshkent UTC+5
  const dayStart = new Date(Math.floor((Date.now() + tz) / 864e5) * 864e5 - tz);
  const sum = async match => (await orders.aggregate([{ $match: match }, { $group: { _id: null, s: { $sum: "$total" } } }]).toArray())[0]?.s || 0;
  res.json({
    orders: await orders.countDocuments(),
    newOrders: await orders.countDocuments({ status: STATUSES[0] }),
    revenue: await sum({ status: { $ne: "Bekor qilindi" } }),
    today: await sum({ status: { $ne: "Bekor qilindi" }, created: { $gte: dayStart } }),
    users: await users.countDocuments({ role: "user" }),
    products: await products.countDocuments(),
    telegramPending: await orders.countDocuments({ tgSent: false }),
    lowStock: (await products.find({ active: true, stock: { $lte: 5 } }, { projection: { name: 1, stock: 1 } }).sort({ stock: 1 }).limit(10).toArray())
      .map(p => ({ id: p._id, name: p.name, stock: p.stock }))
  });
}));

admin.post("/telegram-test", ah(async (req, res) => {
  try { await tgCall("sendMessage", { chat_id: TG_CHAT, text: "✔️ <b>Xaridor</b>: Telegram ulanishi ishlayapti." }); res.json({ ok: true }); }
  catch (e) { res.status(400).json({ error: e.message }); }
}));

admin.get("/users", ah(async (req, res) => {
  const query = String(req.query.q || "").trim();
  if (query.length < 2) return res.json([]);
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(escaped, "i");
  const list = await users.find({
    role: "user",
    $or: [{ name: regex }, { phone: regex }, { userCode: regex }]
  }, { projection: { userCode: 1, name: 1, phone: 1 } }).sort({ name: 1 }).limit(20).toArray();
  res.json(list.map(user => ({ id: user.userCode, name: user.name, phone: user.phone })));
}));

admin.post("/messages", ah(async (req, res) => {
  const userCode = String(req.body.userCode || "").trim().toUpperCase();
  const title = String(req.body.title || "").trim().slice(0, 100);
  const body = String(req.body.body || "").trim().slice(0, 2000);
  if (!USER_CODE_PATTERN.test(userCode)) return res.status(400).json({ error: "Foydalanuvchini tanlang." });
  if (title.length < 2) return res.status(400).json({ error: "Xabar sarlavhasini kiriting." });
  if (body.length < 2) return res.status(400).json({ error: "Xabar matnini kiriting." });
  const user = await users.findOne({ userCode, role: "user" }, { projection: { _id: 1 } });
  if (!user) return res.status(404).json({ error: "Foydalanuvchi topilmadi." });
  await messages.insertOne({
    userId: user._id, type: "admin", title, body, readAt: null, created: new Date()
  });
  res.json({ ok: true });
}));

admin.get("/reviews", ah(async (req, res) => {
  const list = await reviews.find({ status: "pending", purchaseVerified: true }).sort({ created: 1 }).limit(200).toArray();
  const productIds = [...new Set(list.map(review => review.productId))];
  const productList = await products.find({ _id: { $in: productIds } }, { projection: { name: 1 } }).toArray();
  const names = new Map(productList.map(product => [product._id, product.name]));
  res.json(list.map(review => ({
    id: String(review._id), productId: review.productId,
    productName: names.get(review.productId) || "O'chirilgan mahsulot",
    userName: review.userName, userCode: review.userCode,
    rating: review.rating, body: review.body, created: review.created
  })));
}));

admin.patch("/reviews/:id", ah(async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: "Sharh ID noto'g'ri." });
  if (req.body.status !== "approved") return res.status(400).json({ error: "Sharh holati noto'g'ri." });
  const result = await reviews.updateOne(
    { _id: new ObjectId(req.params.id), status: "pending", purchaseVerified: true },
    { $set: { status: "approved", moderatedAt: new Date() } }
  );
  if (!result.modifiedCount) return res.status(404).json({ error: "Tasdiqlanmagan sharh topilmadi." });
  res.json({ ok: true });
}));

admin.delete("/reviews/:id", ah(async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: "Sharh ID noto'g'ri." });
  const result = await reviews.deleteOne({ _id: new ObjectId(req.params.id), status: "pending", purchaseVerified: true });
  if (!result.deletedCount) return res.status(404).json({ error: "Tasdiqlanmagan sharh topilmadi." });
  res.json({ ok: true });
}));

admin.get("/slides", ah(async (req, res) =>
  res.json((await slides.find({}, { projection: { "image.data": 0 } }).sort({ created: 1, _id: 1 }).toArray()).map(s => ({
    id: String(s._id), title: s.title, description: s.description, category: s.category || "",
    image: imageUrl("slides", s._id, s.image)
  })))));

admin.post("/slides", ah(async (req, res) => {
  let slide, image;
  try {
    slide = readSlide(req.body);
    image = readSlideImage(req.body.image);
  } catch (e) { return res.status(400).json({ error: e.message }); }
  const doc = { _id: new ObjectId(), ...slide, image, created: new Date() };
  await slides.insertOne(doc);
  res.json({ id: String(doc._id) });
}));

admin.put("/slides/:id", ah(async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: "Slayd ID noto'g'ri." });
  let slide, image;
  try {
    slide = readSlide(req.body);
    if (req.body.image) image = readSlideImage(req.body.image);
  } catch (e) { return res.status(400).json({ error: e.message }); }
  const removeImage = req.body.removeImage === true || req.body.removeImage === "true" || req.body.removeImage === "on";
  const update = { $set: slide };
  if (image) update.$set.image = image;
  else if (removeImage) update.$unset = { image: "" };
  const result = await slides.updateOne({ _id: new ObjectId(req.params.id) }, update);
  if (!result.matchedCount) return res.status(404).json({ error: "Slayd topilmadi." });
  res.json({ ok: true });
}));

admin.delete("/slides/:id", ah(async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: "Slayd ID noto'g'ri." });
  await slides.deleteOne({ _id: new ObjectId(req.params.id) });
  res.json({ ok: true });
}));

admin.get("/promos", ah(async (req, res) =>
  res.json((await promos.find().sort({ created: -1 }).toArray()).map(promoOut))));

admin.post("/promos", ah(async (req, res) => {
  let promo;
  try { promo = readPromo(req.body); }
  catch (e) { return res.status(400).json({ error: e.message }); }
  try {
    const doc = { ...promo, active: true, usedCount: 0, created: new Date() };
    await promos.insertOne(doc);
    res.json(promoOut(doc));
  } catch (e) {
    if (e.code === 11000) return res.status(409).json({ error: "Bu promokod avvaldan mavjud." });
    throw e;
  }
}));

admin.put("/promos/:code", ah(async (req, res) => {
  const code = String(req.params.code || "").toUpperCase();
  let promo;
  try { promo = readPromo({ ...req.body, code }); }
  catch (e) { return res.status(400).json({ error: e.message }); }
  const existing = await promos.findOne({ code }, { projection: { usedCount: 1 } });
  if (!existing) return res.status(404).json({ error: "Promokod topilmadi." });
  if (promo.maxUses !== null && promo.maxUses < (existing.usedCount || 0))
    return res.status(400).json({ error: "Foydalanish limiti ishlatilgan kodlar sonidan kam bo'lmasligi kerak." });
  if (promo.perUserLimit !== null && code !== "XARID10") {
    const highestUseCount = await highestPromoUserUses(code);
    if (promo.perUserLimit < highestUseCount)
      return res.status(400).json({ error: "Har bir user limiti oldin ishlatilgan miqdordan kam bo'lmasligi kerak." });
  }
  const result = await promos.findOneAndUpdate(
    { code },
    { $set: {
      type: promo.type, value: promo.value, expiresAt: promo.expiresAt, maxUses: promo.maxUses,
      perUserLimit: promo.perUserLimit, minOrderAmount: promo.minOrderAmount, firstOrderOnly: promo.firstOrderOnly
    } },
    { returnDocument: "after" }
  );
  res.json(promoOut(result));
}));

admin.patch("/promos/:code", ah(async (req, res) => {
  const code = String(req.params.code || "").toUpperCase();
  if (typeof req.body.active !== "boolean") return res.status(400).json({ error: "Promokod holati noto'g'ri." });
  const result = await promos.findOneAndUpdate({ code }, { $set: { active: req.body.active } }, { returnDocument: "after" });
  if (!result) return res.status(404).json({ error: "Promokod topilmadi." });
  res.json(promoOut(result));
}));

admin.delete("/promos/:code", ah(async (req, res) => {
  const code = String(req.params.code || "").toUpperCase();
  const result = await promos.deleteOne({ code });
  if (!result.deletedCount) return res.status(404).json({ error: "Promokod topilmadi." });
  res.json({ ok: true });
}));

admin.get("/orders/search", ah(async (req, res) => {
  const id = String(req.query.id || "").trim().toUpperCase();
  if (!id) return res.status(400).json({ error: "Buyurtma raqamini kiriting." });
  const order = await orders.findOne({ _id: id });
  res.json(order ? [orderOut(order)] : []);
}));

admin.get("/orders", ah(async (req, res) =>
  res.json((await orders.find().sort({ created: -1 }).limit(500).toArray()).map(orderOut))));

admin.patch("/orders/:id", ah(async (req, res) => {
  const result = await changeOrderStatus(req.params.id, req.body.status);
  if (result.error) return res.status(result.statusCode).json({ error: result.error });
  res.json(orderOut(result.order));
}));

admin.get("/products", ah(async (req, res) =>
  res.json((await products.find({}, { projection: PRODUCT_LIST_PROJECTION }).sort({ _id: -1 }).toArray()).map(productOut))));

function readProduct(b) {
  const rawTags = Array.isArray(b.tags) ? b.tags.join(",") : String(b.tags || "");
  const p = {
    name: String(b.name || "").trim().slice(0, 120), cat: String(b.cat || ""),
    price: Math.round(Number(b.price)), old: Math.round(Number(b.old) || Number(b.price)),
    icon: /^[a-z-]{2,24}$/.test(b.icon) ? b.icon : "package",
    color: /^#[0-9a-fA-F]{6}$/.test(b.color) ? b.color : "#E6EEF0",
    descr: String(b.desc || "").slice(0, 1000),
    tags: [...new Set(rawTags.split(/[,;\n]/).map(tag => tag.trim().slice(0, 40)).filter(Boolean))].slice(0, 20),
    stock: Math.max(0, Math.round(Number(b.stock) || 0)),
    active: !(b.active === false || b.active === 0)
  };
  if (p.name.length < 2) throw new Error("Mahsulot nomini kiriting.");
  if (!CATEGORIES.some(c => c.id === p.cat)) throw new Error("Kategoriyani tanlang.");
  if (!(p.price > 0)) throw new Error("Narx noto'g'ri.");
  if (p.old < p.price) p.old = p.price;
  return p;
}
admin.post("/products", ah(async (req, res) => {
  let p, image;
  try {
    p = readProduct(req.body);
    if (req.body.image) image = readProductImage(req.body.image);
  } catch (e) { return res.status(400).json({ error: e.message }); }
  const doc = await attachProductEmbedding({
    _id: await nextProductId(), ...p, ...(image ? { image } : {}),
    rating: 4.5, sold: 0, created: new Date()
  });
  await products.insertOne(doc);
  res.json(productOut(doc));
}));
admin.put("/products/:id", ah(async (req, res) => {
  let p, image;
  try {
    p = readProduct(req.body);
    if (req.body.image) image = readProductImage(req.body.image);
  } catch (e) { return res.status(400).json({ error: e.message }); }
  const current = await products.findOne({ _id: Number(req.params.id) });
  if (!current) return res.status(404).json({ error: "Mahsulot topilmadi." });
  const indexedProduct = await attachProductEmbedding({ ...current, ...p });
  const removeImage = req.body.removeImage === true || req.body.removeImage === "true" || req.body.removeImage === "on";
  const update = {
    $set: { ...p, searchEmbedding: indexedProduct.searchEmbedding },
    ...(image ? {} : removeImage ? { $unset: { image: "" } } : {})
  };
  if (image) update.$set.image = image;
  const r = await products.findOneAndUpdate({ _id: Number(req.params.id) }, update, { returnDocument: "after" });
  if (!r) return res.status(404).json({ error: "Mahsulot topilmadi." });
  res.json(productOut(r));
}));
admin.delete("/products/:id", ah(async (req, res) => {
  await products.deleteOne({ _id: Number(req.params.id) });
  res.json({ ok: true });
}));

const sellerRouter = express.Router();
sellerRouter.use(auth(), sellerOnly, imageJson);
sellerRouter.get("/me", (req, res) => res.json(sellerOut(req.user)));
sellerRouter.get("/orders/:id", ah(async (req, res) => {
  if (req.user.status !== "approved")
    return res.status(403).json({ error: "Sotuvchi akkauntingiz faol emas." });
  const orderId = String(req.params.id || "").trim().toUpperCase();
  if (!/^XR\d{7}$/.test(orderId))
    return res.status(400).json({ error: "Buyurtma ID XR1234567 ko'rinishida bo'lishi kerak." });
  const result = await findSellerOrder(req.user, orderId);
  if (!result) return res.status(404).json({ error: "Sizga tegishli buyurtma topilmadi." });
  res.json(sellerOrderOut(result.order, result.items));
}));
sellerRouter.patch("/orders/:id/status", ah(async (req, res) => {
  if (req.user.status !== "approved")
    return res.status(403).json({ error: "Sotuvchi akkauntingiz faol emas." });
  const orderId = String(req.params.id || "").trim().toUpperCase();
  if (!/^XR\d{7}$/.test(orderId))
    return res.status(400).json({ error: "Buyurtma ID XR1234567 ko'rinishida bo'lishi kerak." });
  if (!STATUSES.includes(req.body.status))
    return res.status(400).json({ error: "Buyurtma holati noto'g'ri." });
  const ownership = await findSellerOrder(req.user, orderId);
  if (!ownership) return res.status(404).json({ error: "Sizga tegishli buyurtma topilmadi." });
  const result = await changeOrderStatus(orderId, req.body.status);
  if (result.error) return res.status(result.statusCode).json({ error: result.error });
  res.json(sellerOrderOut(result.order, ownership.items));
}));
sellerRouter.post("/telegram-link", ah(async (req, res) => {
  if (req.user.status !== "approved")
    return res.status(403).json({ error: "Telegram botni faqat tasdiqlangan sotuvchi ulay oladi." });
  if (req.user.telegramChatId)
    return res.status(409).json({ error: "Telegram bot allaqachon ulangan." });
  if (!telegramBotUsername)
    return res.status(503).json({ error: "Telegram bot hozircha tayyor emas. Birozdan so'ng qayta urinib ko'ring." });
  const rawToken = crypto.randomBytes(24).toString("hex");
  const updated = await sellers.updateOne(
    { _id: req.user._id, status: "approved", telegramChatId: { $exists: false } },
    {
      $set: {
        telegramLinkTokenHash: crypto.createHash("sha256").update(rawToken).digest("hex"),
        telegramLinkExpiresAt: new Date(Date.now() + 10 * 60 * 1000)
      }
    }
  );
  if (!updated.matchedCount)
    return res.status(409).json({ error: "Telegram bot allaqachon ulangan yoki sotuvchi holati o'zgargan. Sahifani yangilang." });
  res.json({ botUrl: `https://t.me/${telegramBotUsername}?start=link_${rawToken}` });
}));
sellerRouter.get("/products", ah(async (req, res) =>
  res.json((await products.find({ sellerId: req.user._id }, { projection: PRODUCT_LIST_PROJECTION }).sort({ _id: -1 }).toArray()).map(productOut))));
sellerRouter.post("/products", ah(async (req, res) => {
  if (req.user.status !== "approved")
    return res.status(403).json({ error: "Mahsulot qo'shish uchun admin tasdig'ini kuting." });
  if (!req.user.telegramChatId)
    return res.status(403).json({ error: "Avval sotuvchi kabinetidan Telegram botni ulang." });
  let product, image;
  try {
    product = readProduct({ ...req.body, active: true });
    if (req.body.image) image = readProductImage(req.body.image);
  } catch (error) { return res.status(400).json({ error: error.message }); }
  const doc = await attachProductEmbedding({
    _id: await nextProductId(), ...product, active: true, sellerId: req.user._id,
    sellerStoreName: req.user.storeName,
    ...(image ? { image } : {}), rating: 0, sold: 0, created: new Date()
  });
  await products.insertOne(doc);
  res.status(201).json(productOut(doc));
}));
sellerRouter.put("/products/:id", ah(async (req, res) => {
  if (req.user.status !== "approved")
    return res.status(403).json({ error: "Sotuvchi akkauntingiz faol emas." });
  const current = await products.findOne({ _id: Number(req.params.id), sellerId: req.user._id });
  if (!current) return res.status(404).json({ error: "Mahsulot topilmadi." });
  let product, image;
  try {
    product = readProduct({ ...req.body, active: req.body.active ?? current.active });
    if (req.body.image) image = readProductImage(req.body.image);
  } catch (error) { return res.status(400).json({ error: error.message }); }
  const removeImage = req.body.removeImage === true || req.body.removeImage === "true";
  const indexedProduct = await attachProductEmbedding({ ...current, ...product });
  const update = {
    $set: { ...product, searchEmbedding: indexedProduct.searchEmbedding },
    ...(image ? {} : removeImage ? { $unset: { image: "" } } : {})
  };
  if (image) update.$set.image = image;
  const result = await products.findOneAndUpdate(
    { _id: Number(req.params.id), sellerId: req.user._id }, update, { returnDocument: "after" }
  );
  if (!result) return res.status(404).json({ error: "Mahsulot topilmadi." });
  res.json(productOut(result));
}));
sellerRouter.patch("/products/:id/status", ah(async (req, res) => {
  if (req.user.status !== "approved")
    return res.status(403).json({ error: "Sotuvchi akkauntingiz faol emas." });
  if (typeof req.body.active !== "boolean")
    return res.status(400).json({ error: "Mahsulot holati noto'g'ri." });
  const result = await products.findOneAndUpdate(
    { _id: Number(req.params.id), sellerId: req.user._id },
    { $set: { active: req.body.active } },
    { returnDocument: "after" }
  );
  if (!result) return res.status(404).json({ error: "Mahsulot topilmadi." });
  res.json(productOut(result));
}));
sellerRouter.delete("/products/:id", ah(async (req, res) => {
  if (req.user.status !== "approved")
    return res.status(403).json({ error: "Sotuvchi akkauntingiz faol emas." });
  const result = await products.deleteOne({ _id: Number(req.params.id), sellerId: req.user._id });
  if (!result.deletedCount) return res.status(404).json({ error: "Mahsulot topilmadi." });
  res.json({ ok: true });
}));

app.use("/api/seller", sellerRouter);
app.use("/api/admin", admin);

app.use("/api", (req, res) => res.status(404).json({ error: "Topilmadi." }));
app.use("/fonts", express.static(path.join(__dirname, "public", "fonts"), { maxAge: "365d", immutable: true }));
app.use(express.static(path.join(__dirname, "public")));
app.use((err, req, res, next) => {
  console.error(err);
  const status = Number.isInteger(err.statusCode) && err.statusCode >= 400 && err.statusCode < 600
    ? err.statusCode
    : 500;
  res.status(status).json({
    error: status === 503 ? err.message : "Server xatosi."
  });
});

// ---- Ishga tushirish ----
async function connectTelegram() {
  try {
    const me = await tgCall("getMe");
    telegramBotUsername = me.result.username;
    console.log("Telegram bot ulandi: @" + telegramBotUsername);
  } catch (e) {
    if (e.tgStatus === 401 || e.tgStatus === 404) {
      console.error("[XATO] TG_BOT_TOKEN noto'g'ri. @BotFather dan olingan tokenni tekshiring.");
      process.exit(1);
    }
    console.warn("[!] Telegram bilan hozircha bog'lanib bo'lmadi:", e.message);
  }
}

// Bot profili sayt bilan bir xil ko'rinsin: nom, tavsif, avatar (logo + atlas naqshi) va buyruqlar menyusi
const TELEGRAM_AVATAR_PATH = path.join(__dirname, "assets", "bot-avatar.jpg");
const TELEGRAM_PROFILE = {
  name: "Xaridor",
  shortDescription: "Farg'ona bo'ylab 1 kunda yetkaziladigan onlayn bozor. 200 000 so'mdan yuqori buyurtmalar bepul.",
  description: "🛍 Xaridor — onlayn bozor\n\n" +
    "Kiyim, texnika, uy va bolalar uchun mahsulotlar. Farg'ona bo'ylab 1 kunda yetkazamiz, " +
    "200 000 so'mdan yuqori buyurtmalar bepul.\n\n" +
    "Botda katalogni ko'ring, mahsulot qidiring, buyurtmalaringiz holatini kuzating. " +
    "Boshlash uchun «Start» ni bosing.",
  customerCommands: [
    { command: "start", description: "Bosh menyu" },
    { command: "products", description: "Mahsulotlar katalogi" },
    { command: "search", description: "Mahsulot qidirish" },
    { command: "orders", description: "Buyurtmalarim" },
    { command: "support", description: "Yordam" }
  ],
  adminCommands: [
    { command: "start", description: "Do'kon menyusi" },
    { command: "products", description: "Mahsulotlar katalogi" },
    { command: "orders", description: "Buyurtmalarim" },
    { command: "help", description: "Admin bo'limi buyruqlari" },
    { command: "user", description: "Foydalanuvchini qidirish" },
    { command: "buyurtma", description: "Buyurtmani qidirish" },
    { command: "promos", description: "Promokodlar" },
    { command: "addpromo", description: "Promokod qo'shish" },
    { command: "report", description: "Savdo hisoboti: today|week|month" },
    { command: "broadcast", description: "Ommaviy xabar" },
    { command: "messagestats", description: "Xabar statistikasi" },
    { command: "cancel", description: "Joriy amalni bekor qilish" }
  ]
};
async function tgUpload(method, fields, files) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields))
    form.append(key, typeof value === "string" ? value : JSON.stringify(value));
  for (const [key, file] of Object.entries(files))
    form.append(key, new Blob([file.data], { type: file.type }), file.name);
  const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/${method}`, {
    method: "POST", body: form, signal: AbortSignal.timeout(30000)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.ok) throw new Error(d.description || "HTTP " + r.status);
  return d;
}
// setMyName va avatar qat'iy limitli: faqat sozlama yoki rasm o'zgargandagina Telegramga yuboriladi
async function syncTelegramProfile() {
  const avatar = await fs.promises.readFile(TELEGRAM_AVATAR_PATH).catch(() => null);
  const avatarHash = avatar ? crypto.createHash("sha256").update(avatar).digest("hex") : "";
  const textHash = crypto.createHash("sha256")
    .update(JSON.stringify({ ...TELEGRAM_PROFILE, admin: TG_ADMIN_ID, miniApp: TELEGRAM_MINI_APP_URL, staffMenu: "shop" })).digest("hex");
  const saved = await counters.findOne({ _id: "telegram-profile" });
  const done = {};
  let failure = null;
  try {
    if (saved?.textHash !== textHash) {
      await tgCall("setMyName", { name: TELEGRAM_PROFILE.name });
      await tgCall("setMyShortDescription", { short_description: TELEGRAM_PROFILE.shortDescription });
      await tgCall("setMyDescription", { description: TELEGRAM_PROFILE.description });
      await tgCall("setMyCommands", { commands: TELEGRAM_PROFILE.customerCommands });
      await tgCall("setMyCommands", {
        commands: TELEGRAM_PROFILE.adminCommands,
        scope: { type: "chat", chat_id: TG_ADMIN_ID }
      }).catch(e => console.warn("Admin buyruqlari menyusi o'rnatilmadi:", e.message));
      // Chap pastdagi menyu tugmasi hammada (admin va sotuvchida ham) Mini App ni ochadi
      await tgCall("setChatMenuButton", { menu_button: TELEGRAM_MINI_APP_URL
        ? { type: "web_app", text: "Do'kon", web_app: { url: TELEGRAM_MINI_APP_URL } }
        : { type: "commands" } });
      if (TELEGRAM_MINI_APP_URL) {
        const staffChats = [TG_ADMIN_ID, ...(await sellers.find(
          { telegramChatId: { $exists: true }, status: { $in: ["approved", "blocked"] } },
          { projection: { telegramChatId: 1 } }).toArray()).map(seller => seller.telegramChatId)];
        for (const chatId of new Set(staffChats))
          await tgCall("setChatMenuButton", { chat_id: chatId })
            .catch(e => console.warn("Xodim menyu tugmasi o'rnatilmadi:", e.message));
      }
      done.textHash = textHash;
    }
    if (avatar && saved?.avatarHash !== avatarHash) {
      await tgUpload("setMyProfilePhoto",
        { photo: { type: "static", photo: "attach://avatar" } },
        { avatar: { data: avatar, type: "image/jpeg", name: "bot-avatar.jpg" } });
      done.avatarHash = avatarHash;
    }
  } catch (e) {
    failure = e;
  }
  if (Object.keys(done).length) {
    await counters.updateOne({ _id: "telegram-profile" }, { $set: { ...done, updated: new Date() } }, { upsert: true });
    if (!failure) console.log("Telegram bot profili sayt dizayniga moslandi.");
  }
  if (failure) throw failure;
}

// Server ishga tushganda Telegram vaqtincha javob bermasligi mumkin: bot ulanguncha va amal bajarilguncha
// 30 soniyadan 5 daqiqagacha oraliq bilan 10 marta qayta uriniladi
async function retryTelegramTask(label, task) {
  for (let attempt = 1; !stopping; attempt++) {
    try {
      if (!telegramBotUsername) await connectTelegram();
      if (!telegramBotUsername) throw new Error("Telegram bilan hali bog'lanib bo'lmadi");
      return await task();
    } catch (e) {
      if (attempt >= 10) return console.warn(`[!] ${label}: ${e.message}`);
      console.warn(`${label} (${attempt}-urinish, keyinroq qayta uriniladi): ${e.message}`);
      await new Promise(resolve => setTimeout(resolve, Math.min(30000 * attempt, 300000)));
    }
  }
}

// Bot emojilari uchun o'z custom emoji to'plami. Nomi rasmlar hashidan olinadi: dizayn o'zgarsa yangi to'plam
// yaratiladi, eskisi o'chiriladi. To'plam egasi TG_ADMIN_ID (admin botga /start yozgan bo'lishi kerak).
async function syncTelegramEmoji() {
  if (!telegramBotUsername) throw new Error("bot nomi hali aniqlanmagan");
  const entries = [...TELEGRAM_EMOJI_ICONS];
  const images = await Promise.all(entries.map(([, name]) =>
    fs.promises.readFile(path.join(__dirname, "assets", "bot-emoji", `${name}.png`))));
  const hash = crypto.createHash("sha256");
  entries.forEach(([emoji], index) => hash.update(emoji).update(images[index]));
  const setName = `xaridor_${hash.digest("hex").slice(0, 10)}_by_${telegramBotUsername}`;
  const apply = ids => entries.forEach(([emoji], index) => ids[index] && telegramEmojiIds.set(emoji, ids[index]));

  const saved = await counters.findOne({ _id: "telegram-emoji" });
  if (saved?.setName === setName && saved.ids?.length === entries.length) return apply(saved.ids);

  let set = await tgCall("getStickerSet", { name: setName }).then(r => r.result).catch(() => null);
  if (!set) {
    const files = {};
    images.forEach((data, index) => { files[`e${index}`] = { data, type: "image/png", name: `e${index}.png` }; });
    await tgUpload("createNewStickerSet", {
      user_id: TG_ADMIN_ID, name: setName, title: "Xaridor", sticker_type: "custom_emoji",
      stickers: entries.map(([emoji], index) => ({ sticker: `attach://e${index}`, format: "static", emoji_list: [emoji] }))
    }, files);
    set = (await tgCall("getStickerSet", { name: setName })).result;
  }
  const ids = set.stickers.map(sticker => sticker.custom_emoji_id);
  if (ids.length !== entries.length) throw new Error(`To'plamda ${ids.length} ta emoji bor, ${entries.length} ta kerak edi`);
  apply(ids);
  await counters.updateOne({ _id: "telegram-emoji" }, { $set: { setName, ids, updated: new Date() } }, { upsert: true });
  if (saved?.setName && saved.setName !== setName)
    await tgCall("deleteStickerSet", { name: saved.setName }).catch(() => {});
  console.log(`Bot emojilari yuklandi: t.me/addemoji/${setName}`);
}

// Render yangi versiyani chiqarganda yoki saytni uxlatganda SIGTERM yuboradi: boshlangan ishlar tugatiladi
async function shutdown(server, client) {
  if (stopping) return;
  stopping = true;
  console.log("Server to'xtatilmoqda...");
  const deadline = Date.now() + 20000;
  const closed = new Promise(resolve => server.close(resolve));
  server.closeIdleConnections?.();
  await Promise.race([closed, new Promise(resolve => setTimeout(resolve, 10000))]);
  while ((sending.size || telegramBusy) && Date.now() < deadline)
    await new Promise(resolve => setTimeout(resolve, 100));
  await client.close().catch(error => console.warn("MongoDB ulanishi yopilmadi:", error.message));
  process.exit(0);
}

async function main() {
  // 1) Telegram tokenini tekshirish (sayt ochilishini kutdirmaydi)
  const telegramReady = connectTelegram();

  // 2) MongoDB
  const client = new MongoClient(env("MONGODB_URI"), { serverSelectionTimeoutMS: 15000, maxPoolSize: 10 });
  try { await client.connect(); }
  catch (e) {
    console.error("[XATO] MongoDB ga ulanib bo'lmadi:", e.message);
    console.error("MONGODB_URI va Atlas dagi Network Access (0.0.0.0/0) ni tekshiring.");
    process.exit(1);
  }
  db = client.db(env("MONGODB_DB") || "xaridor");
  users = db.collection("users"); sellers = db.collection("sellers"); products = db.collection("products");
  orders = db.collection("orders"); counters = db.collection("counters");
  slides = db.collection("slides"); promos = db.collection("promos"); promoUses = db.collection("promoUses");
  messages = db.collection("messages"); reviews = db.collection("reviews");
  messageCampaigns = db.collection("messageCampaigns");
  searchQueries = db.collection("searchQueries");
  searchCache = db.collection("searchCache");
  await Promise.all([
    users.createIndex({ phone: 1 }, { unique: true }),
    users.createIndex({ telegramChatId: 1 }, { unique: true, sparse: true }),
    users.createIndex({ phoneVerifyTokenHash: 1 }, { sparse: true }),
    users.createIndex({ phoneVerifyChatId: 1 }, { sparse: true }),
    sellers.createIndex({ email: 1 }, { unique: true }),
    sellers.createIndex({ phone: 1 }, { unique: true }),
    sellers.createIndex({ telegramChatId: 1 }, { unique: true, sparse: true }),
    sellers.createIndex({ telegramLinkTokenHash: 1 }, { unique: true, sparse: true }),
    sellers.createIndex({ status: 1, created: 1 }),
    orders.createIndex({ userId: 1, created: -1 }),
    orders.createIndex({ tgSent: 1, created: 1 }),
    products.createIndex({ active: 1, sold: -1 }),
    searchQueries.createIndex({ normalized: 1, day: 1 }, { unique: true }),
    searchQueries.createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 }),
    searchCache.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    slides.createIndex({ created: 1 }),
    promos.createIndex({ code: 1 }, { unique: true }),
    promoUses.createIndex({ code: 1, uses: -1 }),
    messages.createIndex({ userId: 1, created: -1 }),
    messages.createIndex({ userId: 1, readAt: 1 }),
    reviews.createIndex({ productId: 1, userId: 1 }, { unique: true }),
    reviews.createIndex({ status: 1, created: 1 }),
    messageCampaigns.createIndex({ created: -1 }),
    messages.createIndex({ campaignId: 1, readAt: 1 }),
    migrateUserCodes()
  ]);

  const slideSeed = await counters.updateOne(
    { _id: "slide-seed-v1" }, { $setOnInsert: { created: new Date() } }, { upsert: true }
  );
  if (slideSeed.upsertedCount) {
    await slides.insertMany(DEFAULT_SLIDES.map((s, i) => ({ ...s, created: new Date(Date.now() + i) })));
  }
  const promoSeed = await counters.updateOne(
    { _id: "promo-seed-v1" }, { $setOnInsert: { created: new Date() } }, { upsert: true }
  );
  if (promoSeed.upsertedCount) {
    await promos.updateOne({ code: "XARID10" }, {
      $setOnInsert: { code: "XARID10", type: "percent", value: 10, active: true, expiresAt: null, maxUses: null, usedCount: 0, created: new Date() }
    }, { upsert: true });
    await promos.updateOne({ code: "YANGI5" }, {
      $setOnInsert: { code: "YANGI5", type: "percent", value: 5, active: true, expiresAt: null, maxUses: null, usedCount: 0, created: new Date() }
    }, { upsert: true });
  }
  await promos.updateOne({ code: "XARID10" }, { $set: { firstOrderOnly: true, perUserLimit: 1 } });

  // 3) Namuna mahsulotlar (faqat baza bo'sh bo'lsa)
  if (await products.countDocuments() === 0) {
    await products.insertMany(seed.products.map(p => ({ _id: p.id, name: p.name, cat: p.cat, price: p.price, old: p.old,
      rating: p.rating, sold: p.sold, icon: p.icon, color: p.color, descr: p.desc, stock: 50, active: true, created: new Date() })));
    await counters.updateOne({ _id: "products" }, { $set: { seq: Math.max(...seed.products.map(p => p.id)) } }, { upsert: true });
    console.log("Namuna mahsulotlar qo'shildi.");
  }

  // 4) Admin
  if (!(await users.findOne({ role: "admin" }))) {
    const ph = normPhone(env("ADMIN_PHONE")), pw = env("ADMIN_PASSWORD");
    if (!ph || pw.length < 8) {
      console.error("[XATO] Admin yo'q. .env ga ADMIN_PHONE (+998XXXXXXXXX) va ADMIN_PASSWORD (kamida 8 belgi) yozing.");
      process.exit(1);
    }
    await users.updateOne({ phone: ph }, { $set: { role: "admin", name: env("ADMIN_NAME") || "Admin", passHash: await bcrypt.hash(pw, 10) },
      $setOnInsert: { created: new Date(), userCode: await nextUserCode() } }, { upsert: true });
    console.log("Admin yaratildi:", ph);
  }

  // 5) Yuborilmay qolgan buyurtmalarni Telegramga qayta yuborish
  flushTelegram();
  setInterval(flushTelegram, 60 * 1000).unref();
  flushSellerApplications();
  setInterval(flushSellerApplications, 60 * 1000).unref();
  // 6) AI qidiruv indeksi yo'q mahsulotlarni (OpenAI vaqtincha ishlamagan paytda qo'shilganlar) to'ldirish
  setTimeout(indexMissingEmbeddings, 20 * 1000).unref();
  setInterval(indexMissingEmbeddings, 30 * 60 * 1000).unref();
  telegramReady.then(() => {
    retryTelegramTask("Bot profilini yangilab bo'lmadi", syncTelegramProfile);
    retryTelegramTask("Bot emojilari yuklanmadi, hozircha oddiy emojilar ishlatiladi", syncTelegramEmoji);
    pollTelegram();
  });

  const server = app.listen(PORT, () => console.log(`Xaridor ishlayapti: http://localhost:${PORT}  (admin: /admin.html)`));
  // Render proksisi ulanishlarni qayta ishlatadi; qisqa muddat tasodifiy 502 xatolarini keltirib chiqaradi
  server.keepAliveTimeout = 120000;
  server.headersTimeout = 125000;
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => shutdown(server, client));
}
main().catch(e => { console.error(e); process.exit(1); });
