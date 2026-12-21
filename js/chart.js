// Small dependency-free SVG line chart: one line per shop, offers marked with a filled dot.
import { parseDay } from './db.js';

export const PALETTE = ['#0b7a5c', '#ff6f59', '#3a5ccc', '#c08a00', '#8a4fbf', '#2a9bb5', '#d1477a', '#5b6b2f'];
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

export function priceChart(svg, entries, storeName) {
  const draw = () => {
    const W = svg.clientWidth || 320, H = 200, L = 44, R = 10, T = 12, B = 26;
    if (!entries.length) { svg.innerHTML = ''; return; }
    const xs = entries.map(e => parseDay(e.date).getTime());
    const ys = entries.map(e => e.price);
    let x0 = Math.min(...xs), x1 = Math.max(...xs);
    if (x1 === x0) { x0 -= 864e5 * 15; x1 += 864e5 * 15; }
    let y0 = Math.min(...ys), y1 = Math.max(...ys);
    const pad = Math.max((y1 - y0) * 0.15, 0.1); y0 = Math.max(0, y0 - pad); y1 += pad;
    const X = t => L + (t - x0) / (x1 - x0) * (W - L - R);
    const Y = v => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
    const stores = [...new Set(entries.map(e => e.storeId))];
    let out = '';
    for (let i = 0; i <= 3; i++) {
      const v = y0 + (y1 - y0) * i / 3, y = Y(v);
      out += `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" class="grid"/><text x="${L - 6}" y="${y + 4}" text-anchor="end" class="ax">€${v.toFixed(2)}</text>`;
    }
    const fmt = t => new Date(t).toLocaleDateString('en-MT', { month: 'short', year: 'numeric' });
    out += `<text x="${L}" y="${H - 6}" class="ax">${fmt(x0)}</text><text x="${W - R}" y="${H - 6}" text-anchor="end" class="ax">${fmt(x1)}</text>`;
    stores.forEach((s, i) => {
      const c = PALETTE[i % PALETTE.length];
      const pts = entries.filter(e => e.storeId === s);
      out += `<polyline fill="none" stroke="${c}" stroke-width="2.5" points="${pts.map(e => `${X(parseDay(e.date).getTime())},${Y(e.price)}`).join(' ')}"/>`;
      out += pts.map(e => `<circle cx="${X(parseDay(e.date).getTime())}" cy="${Y(e.price)}" r="${e.offer ? 5 : 3.5}" fill="${e.offer ? c : 'var(--bg)'}" stroke="${c}" stroke-width="2"><title>${esc(storeName(s))} ${e.date}: €${e.price.toFixed(2)}${e.offer ? ' (offer)' : ''}</title></circle>`).join('');
    });
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('height', H);
    svg.innerHTML = out;
  };
  draw();
  const ro = new ResizeObserver(draw); ro.observe(svg);

}
