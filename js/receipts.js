// Reading shop receipts with Claude (Anthropic API), straight from the phone.
// Your API key is kept only in this browser (separate from backups) and sent only to Anthropic.
// The receipt photo is sent to Anthropic to be read; the app does not store it.

const KEY_STORE = 'malta-basket.apikey';
// Fast mode reads with Sonnet (quicker, about half the price); Careful mode with Opus (most accurate).
export const MODELS = { fast: 'claude-sonnet-5-6', careful: 'claude-opus-5-6' };
export const MODEL = MODELS.fast;
const PRICES = { 'claude-sonnet-5-6': [2 / 1e6, 10 / 1e6], 'claude-opus-5-6': [4 / 1e6, 20 / 1e6] }; // US$ per token (input / output)
const MAX_EDGE = 2576; // longest image side the model reads at full detail

export const getKey = () => { try { return localStorage.getItem(KEY_STORE) || ''; } catch { return ''; } };
export const setKey = k => { try { k ? localStorage.setItem(KEY_STORE, k) : localStorage.removeItem(KEY_STORE); } catch { /* storage off */ } };

// The SDK is large, so it is loaded only when a receipt is read.
let sdk = null;
async function client() {
  const key = getKey();
  if (!key) throw new Error('Add your Anthropic API key in Shops & settings first.');
  sdk ??= (await import('../vendor/anthropic-sdk.mjs')).default;
  // One retry at most and a 5-minute cap, so a stuck request fails instead of hanging for many minutes.
  return { Anthropic: sdk, api: new sdk({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 1, timeout: 5 * 60 * 1000 }) };
}

// Shrink the photo to the size the model can use and encode it as JPEG (base64).
// rotate: quarter turns clockwise (0–3)
export async function photoToJpeg(file, maxEdge = MAX_EDGE, quality = 0.85, rotate = 0) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const turn = ((rotate % 4) + 4) % 4, c = document.createElement('canvas');
  [c.width, c.height] = turn % 2 ? [h, w] : [w, h];
  const g = c.getContext('2d');
  g.translate(c.width / 2, c.height / 2); g.rotate(turn * Math.PI / 2);
  g.drawImage(bmp, -w / 2, -h / 2, w, h);
  const url = c.toDataURL('image/jpeg', quality);
  return url.slice(url.indexOf(',') + 1);
}

const str = { type: ['string', 'null'] }, num = { type: ['number', 'null'] };
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['chain', 'branch', 'country', 'date', 'total', 'lines'],
  properties: {
    chain: str, branch: str, country: str, date: str, total: num,
    lines: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'article', 'text', 'name_en', 'category', 'size', 'qty', 'unit_price', 'line_total', 'weight_kg', 'price_per_kg', 'vat'],
        properties: {
          kind: { type: 'string', enum: ['item', 'deposit', 'discount', 'other'] },
          article: str, text: { type: 'string' }, name_en: { type: 'string' }, category: { type: 'string' }, size: str,
          qty: { type: 'number' }, unit_price: { type: 'number' }, line_total: { type: 'number' },
          weight_kg: num, price_per_kg: num, vat: str,
        },
      },
    },
  },
};

const PROMPT = `Read this supermarket receipt (photo, screenshot or PDF) and return every purchased line, top to bottom.
- chain: the retail chain only (e.g. "ALDI SÜD", "Lidl", "Pama"); branch: branch number or town if printed; country: ISO 2-letter code if you can tell from address, language or VAT format, else null.
- date: the purchase date as YYYY-MM-DD if printed, else null. total: the receipt total if visible, else null.
- One entry per printed line, in order. article: the shop's article number printed on the line (digits only), else null.
- text: the line text exactly as printed, without the article number and price.
- name_en: a short readable English product name, expanding abbreviations (e.g. "Bals. Creme 250ml" -> "Balsamic cream 250 ml"). Keep brand names.
- category: a generic product type for comparing across shops and countries, in English, e.g. "UHT whole milk 3.5%", "butter", "bread roll", "bananas".
- size: pack size as printed (e.g. "250 g", "1 kg", "500 ml"), else null.
- qty: how many were bought on this line (usually 1; use the "2 x" multiplier if printed). unit_price: price of one item. line_total: the amount printed on the line.
- Items sold by weight: weight_kg and price_per_kg from the extra weight line (do not output that weight line separately); otherwise null.
- vat: the tax letter printed after the price (e.g. "A", "B"), else null.
- kind: "deposit" for bottle deposit/Pfand lines, "discount" for discounts/coupons/Rabatt (negative amounts), "other" for non-product lines; otherwise "item".
- Prices use the receipt's currency as plain numbers with a dot as decimal separator (1,79 -> 1.79). If a digit is unreadable, give your best reading — do not skip the line.
Ignore headers, payment lines, totals, tax summaries and footers.`;

// Send the photo to Claude and get structured receipt lines back.
export const fileToBase64 = file => new Promise((ok, fail) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).slice(String(r.result).indexOf(',') + 1));
  r.onerror = () => fail(r.error); r.readAsDataURL(file);
});

// parts: [{ kind: 'image', data: base64 JPEG } | { kind: 'pdf', data: base64 PDF }] — one receipt,
// possibly photographed in several overlapping parts (top to bottom).
// Reading mode: 'fast' (default) or 'careful' (more thinking, slower; for hard-to-read receipts).
export const getMode = () => localStorage.getItem('malta-basket.readmode') === 'careful' ? 'careful' : 'fast';
export const setMode = m => localStorage.setItem('malta-basket.readmode', m === 'careful' ? 'careful' : 'fast');

// Send pictures and a prompt to Claude and get JSON back that follows the schema. Streamed, so the
// connection stays busy (no silent timeouts) and items can be counted as they arrive ("kind" keys).
// what: 'receipt' or 'flyer', for the error messages.
export async function askJSON(content, schema, onProgress = () => {}, what = 'receipt') {
  const { Anthropic, api } = await client();
  let res;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const stream = api.beta.messages.stream({
        model: MODELS[getMode()],
        max_tokens: 32000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default', // if this model declines, the API retries on a fallback model
        output_config: { effort: getMode() === 'careful' ? 'medium' : 'low', format: { type: 'json_schema', schema } },
        messages: [{ role: 'user', content }],
      });
      let text = '', seen = 0;
      for await (const ev of stream) {
        if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
          text += ev.delta.text;
          const n = (text.match(/"kind"\s*:/g) || []).length;
          if (n !== seen) { seen = n; onProgress(n); }
        }
      }
      res = await stream.finalMessage();
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) throw new Error('The API key was not accepted. Check it in Shops & settings.');
      if (e instanceof Anthropic.PermissionDeniedError) throw new Error(`Anthropic refused the request: ${e.message}`);
      if (e instanceof Anthropic.RateLimitError) throw new Error('Too many requests right now — try again in a minute.');
      if (e instanceof Anthropic.BadRequestError) throw new Error(/credit balance/i.test(e.message) ? 'Your Anthropic account has no credit left. Top it up in the Claude Console (Billing).' : `Anthropic could not process this request: ${e.message}`);
      if (e instanceof Anthropic.APIConnectionTimeoutError) throw new Error('Reading took too long and was stopped. Try again, or use fewer/smaller pictures.');
      if (e instanceof Anthropic.APIConnectionError || e instanceof Anthropic.APIUserAbortError) throw new Error('The connection was interrupted. Keep the app open and the screen on while it reads (switching apps or locking the phone stops it), then try again.');
      if (e instanceof Anthropic.APIError) throw new Error(e.status === 529 || e.status >= 500 ? 'Anthropic is busy right now — try again in a few minutes.' : `Anthropic error ${e.status ?? ''}: ${e.message}`);
      throw new Error(`Reading failed: ${e.message || e}`);
    }
    if (res.stop_reason !== 'schema_enforcement_failed') break; // that one can succeed when sent again
    onProgress(0);
  }
  if (res.stop_reason === 'refusal') throw new Error(`The ${what} could not be read (the request was declined). Try another photo.`);
  if (res.stop_reason === 'max_tokens') throw new Error(`The ${what} is too long to read in one go. Photograph it in parts.`);
  if (res.stop_reason !== 'end_turn') throw new Error(`The ${what} could not be read (${res.stop_reason}). Try again.`);
  const out = res.content.filter(b => b.type === 'text').pop()?.text;
  if (!out) throw new Error('No answer came back. Try again.');
  let data;
  try { data = JSON.parse(out); } catch { throw new Error('The answer was incomplete. Try again.'); }
  const u = res.usage || {};
  const [pin, pout] = PRICES[MODELS[getMode()]] || PRICES['claude-opus-5-6'];
  data.costUsd = (u.input_tokens || 0) * pin + (u.cache_read_input_tokens || 0) * pin * 0.1 + (u.output_tokens || 0) * pout;
  data.model = res.model;
  return data;
}

// onProgress(linesSoFar) is called while the answer streams in.
export async function readReceipt(parts, onProgress = () => {}) {
  if (typeof parts === 'string') parts = [{ kind: 'image', data: parts }];
  const blocks = parts.map(p => p.kind === 'pdf'
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: p.data } }
    : { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: p.data } });
  const intro = parts.length > 1
    ? `These ${parts.length} files are consecutive parts of ONE receipt, in order from top to bottom. Neighbouring parts may overlap: list each receipt line only once.\n\n` : '';
  const data = await askJSON([...blocks, { type: 'text', text: intro + PROMPT }], SCHEMA, onProgress, 'receipt');
  if (!Array.isArray(data.lines)) throw new Error('The answer had no receipt lines. Try a clearer photo.');
  return data;
}

// Turn the AI result into the app's receipt lines: repeated articles become one line with a
// quantity, discounts are taken off the item above (and mark it as an offer), deposits are dropped.
export function toLines(data) {
  const out = [];
  for (const l of data.lines) {
    const round = v => Math.round(v * 100) / 100;
    if (l.kind === 'deposit') continue;
    if (l.kind === 'discount') {
      const prev = out[out.length - 1];
      if (prev) { prev.total = round(prev.total + l.line_total); prev.price = round(prev.total / prev.qty); prev.offer = true; }
      continue;
    }
    if (l.kind !== 'item') continue;
    const qty = l.qty > 0 ? l.qty : 1;
    const weighed = l.weight_kg > 0 && l.price_per_kg > 0;
    const line = {
      article: l.article ? String(l.article).replace(/\D/g, '') || null : null,
      text: l.text, name: l.name_en, category: l.category, size: l.size,
      qty: weighed ? 1 : qty, total: round(l.line_total),
      price: weighed ? round(l.price_per_kg) : round(l.unit_price || l.line_total / qty), // weighed items: price per kg
      weightKg: weighed ? l.weight_kg : null, household: l.vat === 'B',
      offer: false, code: null, status: 'pending',
    };
    const same = out.find(o => o.article && o.article === line.article && !o.weightKg && !line.weightKg && o.price === line.price);
    if (same) { same.qty += line.qty; same.total = round(same.total + line.total); continue; }
    out.push(line);
  }
  return out.map((l, i) => ({ ...l, id: 'l' + i }));
}

// Key under which a receipt line is remembered for a chain: its article number, or its text.
export const chainKey = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const lineKey = l => l.article ? 'a' + l.article : 't' + chainKey(l.text);

// How well a scanned product fits a receipt line (shared words, abbreviations, pack size).
const words = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9%]+/).filter(w => w.length >= 2);
export function fit(product, line) {
  const a = words(`${product.name} ${product.brand} ${product.categoryText || ''}`);
  const b = words(`${line.text} ${line.name} ${line.category}`);
  let s = 0;
  for (const x of b) if (a.some(y => y === x || (x.length >= 3 && y.length >= 3 && (y.startsWith(x) || x.startsWith(y))))) s += x.length > 3 ? 2 : 1;
  const size = String(line.size || line.text).replace(',', '.').match(/([\d.]+)\s*(kg|g|ml|l)\b/i);
  if (size && product.qtyValue && Math.abs(parseFloat(size[1]) - product.qtyValue) < 0.01) s += 3;
  return s;
}
