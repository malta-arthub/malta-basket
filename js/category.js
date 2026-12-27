// Product types: compare the price per kg / L of every product of the same kind you've priced,
// e.g. all 500 g low-fat quarks at Lidl, Aldi and Rewe.
import { db, storeCountry, HOME } from './db.js';
import { latestByStore, unitPrice, sameKind } from './prices.js';

// "en:low-fat-quarks", "Low-fat quark" and "low fat quark" all become "low fat quark".
const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/^[a-z]{2}:/, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ')
  .map(w => w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w).join(' ');

// The user's own category wins; then the food database's category; then the one read from a receipt.
export const catKey = p => norm(p?.catLabel || p?.category || p?.categoryText);
export function catLabel(p) {
  const tag = String(p?.category || '').replace(/^[a-z]{2}:/, '').replace(/-/g, ' ').replace(/([a-z]{3,}[^s])s$/i, '$1');
  const raw = p?.catLabel || p?.categoryText || tag;
  return raw ? raw[0].toUpperCase() + raw.slice(1) : '';
}

// Products of the same kind: same category, or (unless the user set one by hand) a close match.
export function members(p, products = Object.values(db().products)) {
  const k = catKey(p);
  if (!k) return [p];
  return products.filter(o => o.code === p.code || catKey(o) === k || (!p.catLabel && !o.catLabel && sameKind(p, o)));
}

// Latest price of each member at each shop of one country, cheapest per kg / L first
// (products without a known size come last, by pack price).
export function rows(p, country = HOME) {
  const out = [];
  for (const m of members(p)) for (const e of latestByStore(m.code, country)) out.push({ product: m, entry: e, unit: unitPrice(m, e.price) });
  return out.sort((a, b) => (a.unit ? 0 : 1) - (b.unit ? 0 : 1) || (a.unit?.value ?? a.entry.price) - (b.unit?.value ?? b.entry.price));
}

// Countries in which something of this kind has a price.
export const countries = p => [...new Set(members(p).flatMap(m => db().prices.filter(e => e.code === m.code).map(e => storeCountry(e.storeId))))];

// All categories in use, for the category picker.
export const allLabels = () => [...new Set(Object.values(db().products).map(catLabel).filter(Boolean))].sort((a, b) => a.localeCompare(b));
