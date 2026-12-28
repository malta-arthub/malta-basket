// Local storage of everything you collect. Data stays on this phone;
// use Settings → Export to make a backup or move it to another device.
const KEY = 'malta-basket.v1';

// Countries you shop in. Malta is home: its prices drive deals, trends and the shopping plan.
// Other countries are shown as a comparison. Add more codes here if you need them.
export const COUNTRIES = { MT: 'Malta', DE: 'Germany' };
export const HOME = 'MT';
export const flag = cc => String.fromCodePoint(...[...cc].map(c => 0x1f1e6 + c.charCodeAt(0) - 65));

const DEFAULT_STORES = [
  'Lidl', 'Pama', 'Greens', "Welbee's", 'Park Towers', 'Scotts', 'Smart Supermarket', 'Convenience Shop',
];

function fresh() {
  return {
    version: 1,
    stores: DEFAULT_STORES.map((name, i) => ({ id: 's' + (i + 1), name, country: HOME })),
    products: {},   // barcode -> product info (cached from Open Food Facts, or typed in)
    prices: [],     // {id, code, storeId, price, date 'YYYY-MM-DD', offer, bought, note}
    list: [],       // shopping list: {code, qty, done}
    receipts: [],   // photographed receipts: {id, storeId, chain, date, lines:[…], costUsd}
    aliases: {},    // learned receipt lines per chain: {'aldi-sud': {'a330654': barcode}}
    flyers: [],     // shop flyers read: {id, storeId, chain, from, to, items, costUsd}
    watch: {},      // watchlist: barcode -> {since: timestamp, target: price or null}
    settings: { maltaOnly: false, lastStoreId: null },
  };
}

let state = load();

// Older data has shops without a country: they were all in Malta.
function migrate(data) {
  const out = { ...fresh(), ...data };
  out.stores = out.stores.map(s => ({ ...s, country: s.country || HOME }));
  out.settings = { ...fresh().settings, ...out.settings };
  return out;
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fresh();
    return migrate(JSON.parse(raw));
  } catch (e) {
    console.warn('Could not read saved data', e);
    return fresh();
  }
}

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); }
  catch (e) { console.error('Could not save', e); alert('Saving failed: storage may be full.'); }
}

export const db = () => state;

export function replaceAll(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.prices) || !data.products) {
    throw new Error('This file is not a Malta Basket backup.');
  }
  state = migrate(data);
  save();
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// 'YYYY-MM-DD' -> local Date (avoids the UTC shift of new Date('YYYY-MM-DD'))
export function parseDay(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export const storeName = id => state.stores.find(s => s.id === id)?.name ?? 'Unknown shop';
// Prices from a removed shop count as home-country prices, as before.
export const storeCountry = id => state.stores.find(s => s.id === id)?.country ?? HOME;
export const storeLabel = id => { const c = storeCountry(id); return c === HOME ? storeName(id) : `${storeName(id)} ${flag(c)}`; };

export function upsertProduct(p) {
  state.products[p.code] = { ...(state.products[p.code] || {}), ...p };
  save();
  return state.products[p.code];
}

export function addPrice(entry) {
  const e = { id: uid(), ...entry };
  state.prices.push(e);
  state.settings.lastStoreId = entry.storeId;
  save();
  return e;
}

// ---- receipts ----
export const getReceipt = id => state.receipts.find(r => r.id === id) || null;

export function addReceipt(r) {
  const rec = { id: 'r' + uid(), createdAt: Date.now(), ...r };
  state.receipts.unshift(rec);
  save();
  return rec;
}

export const getFlyer = id => state.flyers.find(f => f.id === id) || null;
export function addFlyer(f) {
  const fl = { id: 'f' + uid(), createdAt: Date.now(), ...f };
  state.flyers.unshift(fl); save(); return fl;
}
// Deleting a flyer takes its prices away, and products that only it created.
export function deleteFlyer(id) {
  state.flyers = state.flyers.filter(f => f.id !== id);
  const gone = new Set(state.prices.filter(p => p.flyerId === id).map(p => p.code));
  state.prices = state.prices.filter(p => p.flyerId !== id);
  for (const c of gone) if (String(c).startsWith('r:') && !state.prices.some(p => p.code === c)) { delete state.products[c]; delete state.watch[c]; }
  save();
}

export function deleteReceipt(id) {
  state.receipts = state.receipts.filter(r => r.id !== id);
  state.prices = state.prices.filter(p => p.receiptId !== id);
  save();
}

// Remember that a receipt line (article number or text) at a chain is a given product.
export function setAlias(chain, key, code) {
  (state.aliases[chain] ||= {})[key] = code;
  save();
}
export const getAlias = (chain, key) => state.aliases[chain]?.[key] || null;
export function removeAlias(chain, key) {
  if (state.aliases[chain]) { delete state.aliases[chain][key]; save(); }
}

// A product saved from a receipt without barcode later gets its real barcode: move its prices,
// list entries, receipt links and learned receipt lines over to the barcode product.
export function mergeProduct(oldCode, product) {
  if (oldCode === product.code) return;
  const old = state.products[oldCode];
  state.products[product.code] = { ...(state.products[product.code] || {}), ...product, savedAt: Date.now() };
  for (const p of state.prices) if (p.code === oldCode) p.code = product.code;
  for (const r of state.receipts) for (const l of r.lines) if (l.code === oldCode) l.code = product.code;
  for (const chain of Object.values(state.aliases)) for (const k in chain) if (chain[k] === oldCode) chain[k] = product.code;
  const inList = state.list.find(x => x.code === oldCode);
  if (inList) {
    if (state.list.some(x => x.code === product.code)) state.list = state.list.filter(x => x !== inList);
    else inList.code = product.code;
  }
  if (state.watch[oldCode]) { state.watch[product.code] ??= state.watch[oldCode]; delete state.watch[oldCode]; }
  if (old) delete state.products[oldCode];
  save();
}

export const isWatched = code => !!state.watch[code];
export function setWatch(code, on, target) {
  if (!on) delete state.watch[code];
  else state.watch[code] = { since: state.watch[code]?.since || Date.now(), target: target ?? state.watch[code]?.target ?? null };
  save();
}

export function updatePrice(id, patch) {
  const e = state.prices.find(p => p.id === id);
  if (e) { Object.assign(e, patch); save(); }
  return e;
}

export function deletePrice(id) {
  state.prices = state.prices.filter(p => p.id !== id);
  save();
}

// All prices of a product, oldest first. Pass a country code to keep only that country's shops.
export function pricesFor(code, country) {
  return state.prices.filter(p => p.code === code && (!country || storeCountry(p.storeId) === country))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function addStore(name, country = HOME) {
  const s = { id: 's' + uid(), name, country };
  state.stores.push(s);
  save();
  return s;
}

export function renameStore(id, name) {
  const s = state.stores.find(x => x.id === id);
  if (s) { s.name = name; save(); }
}

export function setStoreCountry(id, country) {
  const s = state.stores.find(x => x.id === id);
  if (s && COUNTRIES[country]) { s.country = country; save(); }
}

export function removeStore(id) {
  state.stores = state.stores.filter(s => s.id !== id);
  save();
}

export function setListItem(code, patch) {
  const i = state.list.findIndex(x => x.code === code);
  if (patch === null) { if (i >= 0) state.list.splice(i, 1); }
  else if (i >= 0) Object.assign(state.list[i], patch);
  else state.list.push({ code, qty: 1, done: false, ...patch });
  save();
}
