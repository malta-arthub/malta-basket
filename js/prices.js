import { db, pricesFor, parseDay, today, HOME, storeCountry, COUNTRIES } from './db.js';

const DAY = 864e5;
const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export const daysAgo = date => Math.round((parseDay(today()) - parseDay(date)) / DAY);
export const eur = v => v == null ? '–' : '€' + v.toFixed(2);

// Price per kg / litre / piece when the pack size is known.
export function unitPrice(product, price) {
  if (!product?.qtyValue || price == null) return null;
  const u = product.qtyUnit;
  if (u === 'g') return { value: price / product.qtyValue * 1000, unit: 'kg' };
  if (u === 'kg') return { value: price / product.qtyValue, unit: 'kg' };
  if (u === 'ml') return { value: price / product.qtyValue * 1000, unit: 'L' };
  if (u === 'cl') return { value: price / product.qtyValue * 100, unit: 'L' };
  if (u === 'l') return { value: price / product.qtyValue, unit: 'L' };
  return null;
}

// Latest known price per shop (newest entry wins), in one country (Malta unless told otherwise).
export function latestByStore(code, country = HOME) {
  const out = new Map();
  for (const p of pricesFor(code, country)) out.set(p.storeId, p);
  return [...out.values()].sort((a, b) => a.price - b.price);
}

// Cheapest shop right now, preferring prices seen in the last 90 days.
export function bestNow(code, country = HOME) {
  const latest = latestByStore(code, country);
  const recent = latest.filter(p => daysAgo(p.date) <= 90);
  return (recent.length ? recent : latest)[0] || null;
}

// Is this price a real deal compared with what you usually pay?
export function verdict(code, entry) {
  const country = storeCountry(entry.storeId); // compare only with prices in the same country
  const all = pricesFor(code, country).filter(p => p.id !== entry.id && daysAgo(p.date) <= 365);
  const same = all.filter(p => p.storeId === entry.storeId);
  const base = same.length >= 3 ? same : all;
  if (base.length < 2) return { kind: 'new', text: 'Not enough history yet — keep scanning to learn the usual price.' };
  const usual = median(base.map(p => p.price));
  const diff = (entry.price - usual) / usual;
  const where = base === same ? 'at this shop' : `across shops in ${COUNTRIES[country] || country}`;
  const pct = Math.abs(Math.round(diff * 100));
  if (diff <= -0.1) return { kind: 'deal', usual, text: `${pct}% below the usual ${eur(usual)} ${where} — a genuine offer.` };
  if (diff >= 0.1) return { kind: 'high', usual, text: `${pct}% above the usual ${eur(usual)} ${where} — wait or buy elsewhere.` };
  return { kind: 'normal', usual, text: `Normal price (usual ${eur(usual)} ${where}).` };
}

// Average price per calendar month, across all years — shows seasonal patterns.
export function byMonth(code, country = HOME) {
  const sums = Array.from({ length: 12 }, () => ({ n: 0, sum: 0 }));
  for (const p of pricesFor(code, country)) { const m = parseDay(p.date).getMonth(); sums[m].n++; sums[m].sum += p.price; }
  return sums.map((s, m) => ({ month: m, avg: s.n ? s.sum / s.n : null, n: s.n }));
}

export function stats(code, country = HOME) {
  const list = pricesFor(code, country);
  if (!list.length) return null;
  const v = list.map(p => p.price);
  const first = parseDay(list[0].date), last = parseDay(list[list.length - 1].date);
  return { n: list.length, min: Math.min(...v), max: Math.max(...v), median: median(v), spanDays: Math.round((last - first) / DAY) };
}

// Products you buy regularly: the "standard basket".
export function usualBasket() {
  const count = new Map();
  for (const p of db().prices) if (p.bought) count.set(p.code, (count.get(p.code) || 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([code, times]) => ({ code, times }));
}

// Plan a shopping list: cheapest shop per item, and the total if you buy everything in one shop.
// Compare a product's price in another country with Malta: by pack price for the same product,
// or by price per kg/L for different products. Returns the % difference (negative = cheaper there).
export function pctVs(a, b) { return a == null || b == null || !b ? null : Math.round((a - b) / b * 100); }

// ---------- similar products ("same kind") ----------
const words = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\b[a-z]{2}:/g, ' ').split(/[^a-z0-9]+/).filter(w => w.length > 2 && !STOP.has(w));
const STOP = new Set(['and', 'with', 'the', 'for', 'bio', 'organic', 'fresh', 'pack', 'mit', 'und']);
const unitFamily = p => ({ g: 'kg', kg: 'kg', ml: 'L', cl: 'L', l: 'L' })[p?.qtyUnit] || null;

// Is b a product of the same kind as a (so it can stand in for it in the shopping plan)?
export function sameKind(a, b) {
  if (!a || !b || a.code === b.code) return false;
  if (unitFamily(a) && unitFamily(b) && unitFamily(a) !== unitFamily(b)) return false;
  if (a.category && a.category === b.category) return true;
  const ca = a.categories || [], cb = new Set(b.categories || []);
  if (ca.length >= 3 && cb.size >= 3) {
    const shared = ca.filter(c => cb.has(c)).length;
    if (shared / ca.length >= 0.8 && shared / cb.size >= 0.8) return true;
  }
  const A = new Set(words(a.categoryText || a.category)), B = [...new Set(words(b.categoryText || b.category))];
  if (!A.size || !B.length) return false;
  return B.filter(w => A.has(w)).length / Math.max(A.size, B.length) >= 0.5;
}

// What the listed product would cost if bought as product `sub` at `price`: scaled by size when both
// sizes are known, the plain price when neither is; null when only one size is known (can't compare).
function equivalent(want, sub, price) {
  const u = unitPrice(sub, price), mine = unitPrice(want, 1);
  if (u && mine && u.unit === mine.unit) return u.value / mine.value;
  if (!want.qtyValue && !sub.qtyValue) return price;
  return null;
}

// Shopping plan for one country. For each item and shop: the item's own latest price there, or else
// (with similar on) the cheapest product of the same kind priced there, scaled to the item's size.
export function plan(items, { country = HOME, similar = true, products = db().products } = {}) {
  const stores = db().stores.filter(s => s.country === country);
  const others = similar ? Object.values(products) : [];
  const rows = items.map(it => {
    const want = products[it.code];
    const kin = want ? others.filter(o => sameKind(want, o)) : [];
    const options = [];
    for (const st of stores) {
      const own = latestByStore(it.code, country).find(x => x.storeId === st.id);
      if (own) { options.push({ storeId: st.id, price: own.price, date: own.date, sub: null }); continue; }
      let best = null;
      for (const o of kin) {
        const x = latestByStore(o.code, country).find(y => y.storeId === st.id); if (!x) continue;
        const eq = equivalent(want, o, x.price); if (eq == null) continue;
        if (!best || eq < best.price) best = { storeId: st.id, price: eq, paid: x.price, date: x.date, sub: o };
      }
      if (best) options.push(best);
    }
    // cheapest first; an exact price wins a tie, and fresher prices (90 days) win over old ones
    const fresh = o => daysAgo(o.date) <= 90;
    options.sort((a, b) => fresh(b) - fresh(a) || a.price - b.price || (a.sub ? 1 : 0) - (b.sub ? 1 : 0));
    return { ...it, options, best: options[0] || null };
  });
  const oneStop = stores.map(st => {
    let total = 0, missing = 0, subs = 0;
    for (const r of rows) {
      const o = r.options.find(x => x.storeId === st.id);
      if (o) { total += o.price * r.qty; if (o.sub) subs++; } else missing++;
    }
    return { store: st, total, missing, subs, covered: rows.length - missing };
  }).filter(s => s.covered > 0).sort((a, b) => a.missing - b.missing || a.total - b.total);
  const split = new Map();
  let splitTotal = 0, unknown = 0;
  for (const r of rows) {
    if (!r.best) { unknown++; continue; }
    const g = split.get(r.best.storeId) || { storeId: r.best.storeId, items: [], total: 0 };
    g.items.push(r); g.total += r.best.price * r.qty; split.set(r.best.storeId, g);
    splitTotal += r.best.price * r.qty;
  }
  return { rows, oneStop, split: [...split.values()].sort((a, b) => b.total - a.total), splitTotal, unknown };
}
