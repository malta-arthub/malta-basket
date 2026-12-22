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

export function plan(items) {
  const stores = db().stores.filter(s => s.country === HOME); // you shop in Malta
  const rows = items.map(it => {
    const latest = latestByStore(it.code);
    const best = bestNow(it.code);
    return { ...it, latest, best };
  });
  const oneStop = stores.map(s => {
    let total = 0, missing = 0;
    for (const r of rows) {
      const p = r.latest.find(x => x.storeId === s.id);
      if (p) total += p.price * r.qty; else missing++;
    }
    return { store: s, total, missing, covered: rows.length - missing };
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
