// Flyer screens: photograph flyer pages → Claude lists the offers with a cut-out product photo →
// check them → save them as offer prices (seen, not bought). Products are remembered per chain,
// so the same product in next week's flyer is recognised by itself.
import * as D from './db.js';
import * as R from './receipts.js';
import * as F from './flyer.js';
import { eur } from './prices.js';
import { bargain } from './alerts.js';

const { db, COUNTRIES, HOME } = D;
let ui; // helpers from app.js: esc, img, toast, go, storeOptions, countrySelect, getProduct
export const setUi = u => { ui = u; };
let pages = []; // chosen pictures: { file, rot, url }
let draft = null;

const iso = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '') ? s : null;
const range = (a, b) => { const f = d => d ? d.slice(8, 10) + '.' + d.slice(5, 7) + '.' : ''; return a || b ? `${f(a)}–${f(b)}${b ? b.slice(2, 4) : ''}` : ''; };

export function viewFlyers(main) {
  const { esc } = ui;
  const hasKey = !!R.getKey();
  main.innerHTML = `
  <section class="hero"><h1>Flyers</h1>
    <p>Photograph a page of a shop's weekly flyer: Claude reads every offer — product, size, price and the old price — and cuts out a product photo. They're saved as offer prices (seen, not bought), so they show up in price trends, the cheapest-shop ranking and bargain alerts.</p>
    ${hasKey ? `<div class="pickers">
      <label class="btn big file">📷 Photograph a flyer page<input type="file" class="flIn" accept="image/*" capture="environment"></label>
      <label class="btn big ghost file">🖼️ Choose pages or screenshots<input type="file" class="flIn" accept="image/*" multiple></label></div>
      <p class="small">Tip: one page per photo, flat and straight, with the whole page in the picture. Screenshots of an online flyer work too. About 1–3 US cents per page.</p>`
    : `<p class="warn">To read flyers, add your Anthropic API key in <a href="#/settings">Shops & settings</a>.</p>`}
  </section>
  <section><h2>Your flyers</h2>
    ${db().flyers.length ? `<ul class="cards">${db().flyers.map(f => `<li><a class="card" href="#/fl/${esc(f.id)}"><span class="thumb rc">📰</span><span class="meta">
      <b>${esc(D.storeLabel(f.storeId))}</b><small>${esc(range(f.from, f.to) || f.from || '')} · ${f.items.length} offers</small></span></a></li>`).join('')}</ul>`
    : '<p class="small">No flyers yet.</p>'}
  </section>`;
  wire(main);
}

function wire(main) {
  main.querySelectorAll('.flIn').forEach(i => i.onchange = () => {
    for (const file of i.files) if (file.type.startsWith('image/')) pages.push({ file, rot: 0, url: URL.createObjectURL(file) });
    i.value = '';
    if (pages.length) viewPrepare(main);
  });
}
const clear = () => { pages.forEach(p => URL.revokeObjectURL(p.url)); pages = []; };

function viewPrepare(main) {
  main.innerHTML = `
  <section class="hero"><h1>Prepare the flyer</h1>
    <p>${pages.length} page${pages.length > 1 ? 's' : ''}. Turn ${pages.length > 1 ? 'them' : 'it'} upright if needed. Each page is read separately.</p>
    <ol class="parts">${pages.map((p, i) => `<li><div class="pimg"><img src="${p.url}" alt="Page ${i + 1}" style="transform:rotate(${p.rot * 90}deg)"></div>
      <div class="ptools"><b>Page ${i + 1}</b><button class="btn ghost sm" data-rot="${i}">↻ Turn</button><button class="btn ghost sm" data-del="${i}">✕ Remove</button></div></li>`).join('')}</ol>
    <div class="pickers"><label class="btn ghost file">🖼️ Add pages<input type="file" class="flIn" accept="image/*" multiple></label></div>
    <label class="chk"><input type="checkbox" id="flCareful"${R.getMode() === 'careful' ? ' checked' : ''}> Careful reading (Opus) — slower and pricier, for busy pages</label>
    <button id="flGo" class="btn big go">Read flyer${pages.length > 1 ? ` (${pages.length} pages)` : ''}</button>
    <button id="flCancel" class="btn ghost">Cancel</button>
  </section>`;
  wire(main);
  main.querySelectorAll('[data-rot]').forEach(b => b.onclick = () => { pages[b.dataset.rot].rot = (pages[b.dataset.rot].rot + 1) % 4; viewPrepare(main); });
  main.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    const [p] = pages.splice(+b.dataset.del, 1); URL.revokeObjectURL(p.url); pages.length ? viewPrepare(main) : viewFlyers(main);
  });
  document.getElementById('flCareful').onchange = e => R.setMode(e.target.checked ? 'careful' : 'fast');
  document.getElementById('flCancel').onclick = () => { clear(); viewFlyers(main); };
  document.getElementById('flGo').onclick = () => read(main);
}

async function read(main) {
  const { esc } = ui;
  main.innerHTML = `<section class="hero"><h1>Reading flyer…</h1>
    <p class="loading" id="rdState">Preparing the pictures…</p>
    <p class="rdcount"><b id="rdN">0</b> offers read · <span id="rdTime">0:00</span></p>
    <p class="small">Keep the app open and the screen on until it's done.</p></section>`;
  const t0 = Date.now(), $ = id => document.getElementById(id);
  const tick = setInterval(() => { const s = Math.round((Date.now() - t0) / 1000); if ($('rdTime')) $('rdTime').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }, 1000);
  let lock = null;
  try { lock = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ }
  try {
    const out = { chain: null, country: null, from: null, to: null, items: [], cost: 0 };
    for (let i = 0; i < pages.length; i++) {
      const data = await R.photoToJpeg(pages[i].file, undefined, 0.85, pages[i].rot);
      const { w, h } = await F.jpegSize(data);
      const before = out.items.length;
      if ($('rdState')) $('rdState').textContent = pages.length > 1 ? `Claude is reading page ${i + 1} of ${pages.length}…` : 'Claude is reading the flyer…';
      const res = await F.readFlyerPage({ data, w, h }, n => { if ($('rdN')) $('rdN').textContent = before + n; });
      out.chain ??= res.chain; out.country ??= res.country; out.from ??= iso(res.valid_from); out.to ??= iso(res.valid_to);
      out.cost += res.costUsd;
      for (const it of F.toItems(res, i)) out.items.push({ ...it, photo: await F.crop(data, it.box).catch(() => '') });
      if ($('rdN')) $('rdN').textContent = out.items.length;
    }
    if (!out.items.length) throw new Error('No offers with a price were found. Try a sharper photo of the whole page.');
    draft = out; clear();
    viewReview(main);
  } catch (e) {
    main.innerHTML = `<section class="hero"><h1>Could not read the flyer</h1><p class="warn">${esc(e.message || e)}</p>
      <button id="flAgain" class="btn">Back to the pages</button> <a class="btn ghost" href="#/flyers">Start over</a></section>`;
    document.getElementById('flAgain').onclick = () => pages.length ? viewPrepare(main) : viewFlyers(main);
  } finally { clearInterval(tick); lock?.release().catch(() => {}); }
}

// Products you already have that this offer could be: remembered from an earlier flyer first, then by name and size.
function candidates(ck, it) {
  const known = D.getAlias(ck, F.itemKey(it));
  const line = { text: `${it.brand} ${it.text}`, name: it.name, category: it.category, size: it.size };
  const scored = Object.values(db().products).map(p => ({ p, s: R.fit(p, line) })).filter(x => x.s >= 5).sort((a, b) => b.s - a.s).slice(0, 3);
  const k = (known && ui.getProduct(known)) || (scored[0]?.s >= 9 ? scored[0].p : null); // a strong name + size match counts too
  const ranked = scored.map(x => x.p);
  return { known: k, list: k ? [k, ...ranked.filter(p => p.code !== k.code)] : ranked };
}

function viewReview(main) {
  const { esc, img, storeOptions, countrySelect, toast, go } = ui;
  const d = draft, ck = R.chainKey(d.chain);
  const shop = db().stores.find(s => ck && (R.chainKey(s.name).startsWith(ck) || ck.startsWith(R.chainKey(s.name))));
  const cands = Object.fromEntries(d.items.map(it => [it.id, candidates(ck || R.chainKey(shop?.name), it)]));
  main.innerHTML = `
  <section class="hero"><h1>Check the offers</h1>
    <p>${d.items.length} offers read. Correct a price if needed, untick what you don't want, then save. They're saved as offers you saw — not as bought.</p>
    <div class="grid2">
      <label>Shop<select id="fvStore">${storeOptions(shop?.id)}<option value="__new"${shop ? '' : ' selected'}>+ New shop…</option></select></label>
      <label>Valid from<input id="fvFrom" type="date" value="${esc(d.from || D.today())}"></label>
    </div>
    <div id="fvNew" class="newshop"${shop ? ' hidden' : ''}>
      <label>New shop<input id="fvName" value="${esc(d.chain || '')}"></label>
      <label>Country${countrySelect('fvCc', COUNTRIES[d.country] ? d.country : HOME)}</label>
    </div>
    <p class="small">${d.to ? `Valid until ${esc(d.to)}. ` : ''}Prices are dated on the first day of the offer.</p>
  </section>
  <section><ul class="flitems">${d.items.map(it => {
    const c = cands[it.id];
    return `<li><label class="flinc"><input type="checkbox" data-inc="${it.id}" checked aria-label="Include ${esc(it.name)}"></label>
      ${it.photo ? `<button type="button" class="thumb flph" data-ph="${it.id}" aria-label="Photo of ${esc(it.name)} — tap to leave it out"><img src="${it.photo}" alt=""><small>✕ photo</small></button>` : `<span class="thumb">${img('')}</span>`}
      <div class="flmeta"><b>${esc(it.name)}</b><small>${esc([it.size, it.condition].filter(Boolean).join(' · '))}</small>
        <div class="flprice"><input data-price="${it.id}" inputmode="decimal" value="${it.price.toFixed(2)}" aria-label="Price of ${esc(it.name)}">
          ${it.was ? `<s>${eur(it.was)}</s><span class="up">−${Math.round((1 - it.price / it.was) * 100)}%</span>` : ''}</div>
        ${it.app ? `<label class="chk sm"><input type="checkbox" data-app="${it.id}"> use app price ${eur(it.app)}</label>` : ''}
        <select data-as="${it.id}" aria-label="Which product is it">${c.list.map((p, i) => `<option value="${esc(p.code)}"${i === 0 && c.known ? ' selected' : ''}>= ${esc(p.name)}${p.quantity ? ' · ' + esc(p.quantity) : ''}${i === 0 && c.known ? ' ✓' : ''}</option>`).join('')}
          <option value=""${c.known ? '' : ' selected'}>New product</option></select></div></li>`;
  }).join('')}</ul>
  <button id="fvSave" class="btn big">Save ${d.items.length} offers</button>
  <p class="small">The photos are cut out of the page automatically — if one shows the wrong thing, tap it to leave it out. “= …” links an offer to a product you already have, so its prices come together (pick it when the flyer shows the same product). Reading cost about US$${d.cost.toFixed(3)}.</p></section>`;
  const sel = document.getElementById('fvStore');
  sel.onchange = () => { document.getElementById('fvNew').hidden = sel.value !== '__new'; };
  main.querySelectorAll('[data-ph]').forEach(b => b.onclick = () => {
    const off = b.classList.toggle('nophoto'); b.querySelector('small').textContent = off ? 'no photo' : '✕ photo';
  });
  main.querySelectorAll('[data-inc]').forEach(c => c.onchange = () => c.closest('li').classList.toggle('off', !c.checked));
  document.getElementById('fvSave').onclick = () => {
    let storeId = sel.value;
    if (storeId === '__new') {
      const name = document.getElementById('fvName').value.trim(); if (!name) return toast('Give the shop a name');
      storeId = D.addStore(name, document.getElementById('fvCc').value).id;
    }
    const chain = ck || R.chainKey(D.storeName(storeId));
    const from = document.getElementById('fvFrom').value || D.today();
    const fl = D.addFlyer({ storeId, chain, from, to: d.to, costUsd: d.cost, items: [] });
    let deals = 0;
    for (const it of d.items) {
      if (!main.querySelector(`[data-inc="${it.id}"]`).checked) continue;
      const v = parseFloat(main.querySelector(`[data-price="${it.id}"]`).value.replace(',', '.'));
      const useApp = main.querySelector(`[data-app="${it.id}"]`)?.checked;
      const price = useApp ? it.app : v > 0 ? Math.round(v * 100) / 100 : it.price;
      let code = main.querySelector(`[data-as="${it.id}"]`).value;
      if (main.querySelector(`[data-ph="${it.id}"]`)?.classList.contains('nophoto')) it.photo = '';
      if (!code) {
        const size = String(it.size || '').replace(',', '.').match(/^(?:(\d+)\s*[x×]\s*)?([\d.]+)\s*(kg|g|ml|cl|l)\b/i);
        code = `r:${chain}:${F.itemKey(it)}`;
        D.upsertProduct({
          code, name: it.name, brand: it.brand, categoryText: it.category, quantity: it.size || '',
          qtyValue: size ? parseFloat(size[2]) * (size[1] ? +size[1] : 1) : null, qtyUnit: size ? size[3].toLowerCase() : null,
          image: ui.getProduct(code)?.image || it.photo || '', additives: [], labels: [], categories: [], source: 'flyer', savedAt: Date.now(),
        });
      } else if (!ui.getProduct(code)?.image && it.photo) D.upsertProduct({ code, image: it.photo });
      D.setAlias(chain, F.itemKey(it), code);
      const note = ['flyer', range(from, d.to), useApp ? 'app price' : '', it.condition].filter(Boolean).join(' · ');
      const e = D.addPrice({ code, storeId, price, date: from, offer: true, bought: false, note, flyerId: fl.id });
      const b = bargain(code, e);
      if (b.hits.length) deals++;
      fl.items.push({ code, text: it.text, price, was: it.was, bargain: b.hits.map(h => `${h.icon} ${h.text}`) });
    }
    D.save(); draft = null;
    toast(`${fl.items.length} offers saved${deals ? ` · 🔥 ${deals} bargain${deals > 1 ? 's' : ''}` : ''}`);
    go('#/fl/' + fl.id);
  };
}

export function viewFlyer(main, id) {
  const { esc, img, go } = ui;
  const fl = D.getFlyer(id); if (!fl) return go('#/flyers');
  const deals = fl.items.filter(i => i.bargain?.length);
  const row = i => { const p = ui.getProduct(i.code); return p ? `<li><a class="card" href="#/p/${encodeURIComponent(p.code)}"><span class="thumb">${img(p.image)}</span>
    <span class="meta"><b>${esc(p.name)}</b><small>${esc(p.quantity || '')}</small>
    <small class="best"><strong>${eur(i.price)}</strong>${i.was ? ` <s>${eur(i.was)}</s>` : ''}</small>
    ${i.bargain?.length ? `<small class="wtag hit">${i.bargain.map(esc).join('<br>')}</small>` : ''}</span></a></li>` : ''; };
  main.innerHTML = `
  <section class="hero"><h1>${esc(D.storeLabel(fl.storeId))} flyer</h1><p>${esc(range(fl.from, fl.to) || fl.from)} · ${fl.items.length} offers</p>
    <p class="small">Tap a product to see how the offer compares with its usual price and with other shops. Products without a barcode can get one there (scan it in the shop).</p></section>
  ${deals.length ? `<section><h2>🔥 Bargains</h2><ul class="cards">${deals.map(row).join('')}</ul></section>` : ''}
  <section><h2>All offers</h2><ul class="cards">${fl.items.filter(i => !i.bargain?.length).map(row).join('')}</ul></section>
  <section><button id="flDel" class="btn danger">Delete this flyer and its prices</button></section>`;
  document.getElementById('flDel').onclick = () => { if (confirm('Delete this flyer and the prices it added?')) { D.deleteFlyer(id); go('#/flyers'); } };
}
