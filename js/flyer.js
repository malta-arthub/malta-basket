// Reading shop flyers (Prospekte) with Claude: every offer on a page — name, size, price, the old price —
// and where its picture is, so the app can cut out a product photo.
import { askJSON, chainKey } from './receipts.js';

const str = { type: ['string', 'null'] }, num = { type: ['number', 'null'] };
const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['chain', 'country', 'valid_from', 'valid_to', 'items'],
  properties: {
    chain: str, country: str, valid_from: str, valid_to: str,
    items: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      required: ['kind', 'text', 'name_en', 'brand', 'category', 'size', 'price', 'was_price', 'app_price', 'condition', 'box'],
      properties: {
        kind: { type: 'string', enum: ['offer', 'other'] },
        text: { type: 'string' }, name_en: { type: 'string' }, brand: str, category: { type: 'string' }, size: str,
        price: { type: 'number' }, was_price: num, app_price: num, condition: str,
        box: { type: 'array', items: { type: 'integer' } },
      },
    } },
  },
};

const prompt = (w, h) => `This is a page of a supermarket flyer (weekly offers). The image is ${w} × ${h} pixels.
List every product offer on it with its price.
- chain: the retail chain (e.g. "Netto", "Lidl", "ALDI SÜD", "Rewe"); country: ISO 2-letter code from language/currency, else null.
- valid_from / valid_to: the validity period printed on the page as YYYY-MM-DD (two-digit years like 27 mean 2027), else null.
- One entry per offer. text: the product name as printed (keep it short). name_en: a short readable English name with brand, e.g. "Low-fat quark (Gutes Land)".
- brand: brand if printed, else null. category: a generic product type for comparing across shops, in English, e.g. "low-fat quark", "mozzarella", "rice pudding", "frozen soup vegetables".
- size: the pack size as printed (e.g. "500 g", "4 x 100 g", "1 kg"); for ranges like "180 – 200 g" give the first size and mention the range in condition. null if none.
- price: the normal offer price everyone pays, as a number (1.– means 1.00, 1⁹⁹ means 1.99). was_price: the crossed-out or "UVP"/"statt" price if printed, else null.
- app_price: a lower price that needs the shop's app or a coupon, else null. condition: short note on conditions like "with app", "from 2 packs", "various flavours", else null.
- box: the product's picture on the page as [left, top, right, bottom] in pixels of this image — tightly around the pack photo, not the price tag or text.
- kind: "offer" for product offers; "other" for non-food items you are unsure about or adverts without a price.
Prices are plain numbers with a dot as decimal separator.`;

// pages: [{ data: base64 JPEG, w, h }] — read one page at a time so picture positions stay per page.
export async function readFlyerPage(page, onProgress) {
  const data = await askJSON([
    { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: page.data } },
    { type: 'text', text: prompt(page.w, page.h) },
  ], SCHEMA, onProgress, 'flyer');
  if (!Array.isArray(data.items)) throw new Error('No offers were found on this page.');
  return data;
}

// Size of a base64 JPEG.
export const jpegSize = data => new Promise((ok, fail) => {
  const im = new Image(); im.onload = () => ok({ w: im.naturalWidth, h: im.naturalHeight }); im.onerror = fail;
  im.src = 'data:image/jpeg;base64,' + data;
});

// Cut a product photo out of the page (a little margin around the box), as a small JPEG data URL.
export async function crop(data, box, edge = 320) {
  if (!Array.isArray(box) || box.length !== 4) return '';
  const im = await new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = 'data:image/jpeg;base64,' + data; });
  let [l, t, r, b] = box.map(Number);
  if (!(r > l && b > t)) return '';
  const m = 0.04 * Math.max(r - l, b - t);
  l = Math.max(0, l - m); t = Math.max(0, t - m); r = Math.min(im.naturalWidth, r + m); b = Math.min(im.naturalHeight, b + m);
  const w = r - l, h = b - t; if (w < 12 || h < 12) return '';
  const k = Math.min(1, edge / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(im, l, t, w, h, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

// Key under which a flyer product is remembered for a chain, so the same product in next week's flyer is recognised.
export const itemKey = it => 'f' + chainKey(`${it.brand || ''} ${it.text} ${it.size || ''}`);

const round = v => Math.round(v * 100) / 100;
export const toItems = (data, page) => data.items.filter(i => i.kind === 'offer' && i.price > 0).map((i, n) => ({
  id: `p${page}-${n}`, page, text: i.text, name: i.name_en, brand: i.brand || '', category: i.category, size: i.size,
  price: round(i.price), was: i.was_price > i.price ? round(i.was_price) : null, app: i.app_price > 0 && i.app_price < i.price ? round(i.app_price) : null,
  condition: i.condition || '', box: i.box,
}));
