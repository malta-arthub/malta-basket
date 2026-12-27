// Bargain alert: is a price just recorded a real bargain? Checks the product's own history,
// the target price on the watchlist, and other products of the same kind (price per kg / L).
import { db, pricesFor, storeCountry, COUNTRIES } from './db.js';
import { eur, daysAgo, unitPrice } from './prices.js';
import * as C from './category.js';

const median = v => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const months = d => d < 45 ? `${d} days` : `${Math.round(d / 30)} months`;

// Returns { hits: [{icon, text}], pct } — empty hits means no bargain.
export function bargain(code, entry) {
  const p = db().products[code]; if (!p) return { hits: [] };
  const cc = storeCountry(entry.storeId), where = COUNTRIES[cc] || cc;
  const before = pricesFor(code, cc).filter(e => e.id !== entry.id && e.date <= entry.date && daysAgo(e.date) <= 730);
  const hits = []; let pct = 0;

  // 1. below the usual price of this product
  if (before.length >= 2) {
    const usual = median(before.map(e => e.price));
    const d = (usual - entry.price) / usual;
    if (d >= 0.1) { pct = Math.round(d * 100); hits.push({ icon: '🔥', text: `${pct}% below its average price of ${eur(usual)} in ${where}` }); }
  } else if (before.length === 1 && entry.price <= before[0].price * 0.9) {
    pct = Math.round((1 - entry.price / before[0].price) * 100);
    hits.push({ icon: '🔥', text: `${pct}% below the last price you saw (${eur(before[0].price)})` });
  }
  // 2. lowest price ever seen
  if (before.length >= 2 && entry.price < Math.min(...before.map(e => e.price))) {
    const span = daysAgo(before.reduce((a, e) => e.date < a ? e.date : a, entry.date));
    hits.push({ icon: '📉', text: `lowest price you've seen in ${months(Math.max(span, 1))}` });
  }
  // 3. watchlist target price
  const w = db().watch[code];
  if (w?.target && entry.price <= w.target) hits.push({ icon: '🎯', text: `at or below your target price of ${eur(w.target)}` });
  // 4. cheapest of its kind per kg / L (needs at least two other products to compare with)
  const u = unitPrice(p, entry.price);
  if (u && C.catLabel(p)) {
    const others = C.rows(p, cc).filter(r => r.product.code !== code && r.unit && r.unit.unit === u.unit);
    if (others.length >= 2 && u.value < Math.min(...others.map(r => r.unit.value)))
      hits.push({ icon: '🏆', text: `cheapest ${C.catLabel(p).toLowerCase()} per ${u.unit} you've seen in ${where} (${eur(u.value)}/${u.unit})` });
  }
  return { hits, pct };
}

// A vibration and the banner's HTML; esc is the app's HTML escaper.
export function bannerHTML(b, esc, name) {
  if (!b.hits.length) return '';
  navigator.vibrate?.([80, 60, 80]);
  return `<div class="bargain" role="alert"><b>${b.pct ? `Bargain! −${b.pct}%` : 'Bargain!'}</b>${name ? `<span>${esc(name)}</span>` : ''}
    <ul>${b.hits.map(h => `<li>${h.icon} ${esc(h.text)}</li>`).join('')}</ul></div>`;
}
