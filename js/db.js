// Local storage of everything you collect. Data stays on this phone;
// use Settings → Export to make a backup or move it to another device.
const KEY = 'malta-basket.v1';

const DEFAULT_STORES = [
  'Lidl', 'Pama', 'Greens', "Welbee's", 'Park Towers', 'Scotts', 'Smart Supermarket', 'Convenience Shop',
];

function fresh() {
  return {
    version: 1,
    stores: DEFAULT_STORES.map((name, i) => ({ id: 's' + (i + 1), name })),
    products: {},   // barcode -> product info (cached from Open Food Facts, or typed in)
    prices: [],     // {id, code, storeId, price, date 'YYYY-MM-DD', offer, bought, note}
    list: [],       // shopping list: {code, qty, done}
    settings: { maltaOnly: false, lastStoreId: null },
  };
}

let state = load();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fresh();
    return { ...fresh(), ...JSON.parse(raw) };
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
  state = { ...fresh(), ...data };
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

export function upsertProduct(p) {
  state.products[p.code] = { ...(state.products[p.code] || {}), ...p };
  save();
  return state.products[p.code];
}

export function addPrice(entry) {
  state.prices.push({ id: uid(), ...entry });
  state.settings.lastStoreId = entry.storeId;
  save();
}

export function deletePrice(id) {
  state.prices = state.prices.filter(p => p.id !== id);
  save();
}

export function pricesFor(code) {
  return state.prices.filter(p => p.code === code).sort((a, b) => a.date.localeCompare(b.date));
}

export function addStore(name) {
  const s = { id: 's' + uid(), name };
  state.stores.push(s);
  save();
  return s;
}

export function renameStore(id, name) {
  const s = state.stores.find(x => x.id === id);
  if (s) { s.name = name; save(); }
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
