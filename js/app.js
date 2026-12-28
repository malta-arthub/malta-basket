import * as D from './db.js';
import { lookup, similar, categoryMatch } from './off.js';
const { COUNTRIES, HOME, flag } = D;
import { score, additiveRisk } from './score.js';
import * as P from './prices.js';
import { priceChart, PALETTE } from './chart.js';
import { startScanner, stopScanner } from './scanner.js';
import * as RV from './receipt-view.js';
import * as C from './category.js';
import * as A from './alerts.js';
import * as N from './nutrition.js';
import * as FV from './flyer-view.js';
import { getKey, setKey, photoToJpeg } from './receipts.js';

const { db } = D;
const main = document.getElementById('main');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const img = url => /^(https:\/\/|data:image\/jpeg;base64,[A-Za-z0-9+/=]+$)/.test(url || '') ? `<img src="${esc(url)}" alt="" loading="lazy">` : '<span class="noimg" aria-hidden="true">🛒</span>';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const memCache = {}; // products seen (e.g. alternatives) but not yet saved to your list

const getProduct = code => db().products[code] || memCache[code] || null;
const keep = code => { const p = getProduct(code); if (p && !db().products[code]) D.upsertProduct({ ...p, savedAt: Date.now() }); };

function badge(p, big = false) {
  const s = score(p);
  return `<span class="score ${s.tone}${big ? ' big' : ''}" title="${esc(s.label)}"><b>${s.value ?? '?'}</b>${big ? `<small>${esc(s.label)}</small>` : ''}</span>`;
}

// Shop picker grouped by country, e.g. "🇲🇹 Malta: Lidl, Pama…" and "🇩🇪 Germany: Aldi, Rewe…".
function storeOptions(selected) {
  return Object.entries(COUNTRIES).map(([cc, name]) => {
    const list = db().stores.filter(x => x.country === cc);
    return list.length ? `<optgroup label="${flag(cc)} ${esc(name)}">${list.map(x => `<option value="${esc(x.id)}"${x.id === selected ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</optgroup>` : '';
  }).join('');
}
const countrySelect = (id, value = HOME) => `<select id="${id}" aria-label="Country">${Object.entries(COUNTRIES).map(([cc, n]) => `<option value="${cc}"${cc === value ? ' selected' : ''}>${flag(cc)} ${cc} · ${esc(n)}</option>`).join('')}</select>`;

// Cheapest recorded price per country, e.g. "🇲🇹 €3.29 Lidl · 🇩🇪 €2.49 Aldi".
function countryPrices(code, product) {
  return Object.keys(COUNTRIES).map(cc => {
    const b = P.bestNow(code, cc); if (!b) return '';
    const up = P.unitPrice(product, b.price);
    return `<small class="best">${flag(cc)} <strong>${P.eur(b.price)}</strong> at ${esc(D.storeName(b.storeId))}${up ? ` · ${P.eur(up.value)}/${up.unit}` : ''}</small>`;
  }).join('');
}

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2600);
}

// ---------- router ----------
function route() {
  stopScanner();
  const [, view, arg] = (location.hash || '#/scan').split('/');
  const tab = { p: 'products', receipts: 'scan', r: 'scan', flyers: 'scan', fl: 'scan' }[view] || view;
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.dataset.v === tab));
  window.scrollTo(0, 0);
  ({
    scan: viewScan, p: () => viewProduct(decodeURIComponent(arg || '')), products: viewProducts, list: viewList, settings: viewSettings,
    receipts: () => RV.viewReceipts(main), flyers: () => FV.viewFlyers(main), fl: () => FV.viewFlyer(main, decodeURIComponent(arg || '')), r: () => RV.viewReceipt(main, decodeURIComponent(arg || '')),
  }[view] || viewScan)();
}
addEventListener('hashchange', route);
const go = h => { if (location.hash === h) route(); else location.hash = h; };

// ---------- backup ----------
// On a phone the share sheet offers "Save to Files", iCloud Drive or mail; elsewhere it downloads.
async function exportBackup() {
  const name = `malta-basket-${D.today()}.json`;
  const json = JSON.stringify(db(), null, 1);
  const file = new File([json], name, { type: 'application/json' });
  try {
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: 'Malta Basket backup' });
    else {
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: name });
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
  } catch (e) { if (e.name === 'AbortError') return false; toast('Backup failed: ' + e.message); return false; }
  db().settings.lastBackup = Date.now(); db().settings.backupSnooze = 0; D.save();
  toast('Backup saved'); return true;
}

const BACKUP_DAYS = 14;
function backupDue() {
  const s = db(), set = s.settings, now = Date.now();
  if (s.prices.length < 5) return null;                       // nothing much to lose yet
  if (set.backupSnooze && set.backupSnooze > now) return null;
  const days = set.lastBackup ? Math.floor((now - set.lastBackup) / 864e5) : null;
  return days === null || days >= BACKUP_DAYS ? { days } : null;
}
const backupBanner = () => {
  const due = backupDue(); if (!due) return '';
  return `<section class="bkup" role="status"><p>💾 <b>${due.days === null ? 'You have never made a backup.' : `Last backup ${due.days} days ago.`}</b>
    Your prices, receipts and photos are stored only on this phone.</p>
    <div class="row"><button id="bkNow" class="btn">Back up now</button><button id="bkLater" class="btn ghost">In a week</button></div></section>`;
};
function wireBackupBanner() {
  document.getElementById('bkNow')?.addEventListener('click', () => exportBackup().then(ok => ok && route()));
  document.getElementById('bkLater')?.addEventListener('click', () => { db().settings.backupSnooze = Date.now() + 7 * 864e5; D.save(); route(); });
}

// ---------- scan ----------
function viewScan() {
  const recent = [...new Set([...db().prices].reverse().map(p => p.code))].slice(0, 6).map(getProduct).filter(Boolean);
  main.innerHTML = `
  <section class="hero">
    <h1>Scan a product</h1>
    <p>Point the camera at the barcode. You'll see its health score, your price history and where it's cheapest.</p>
    <div id="reader" class="reader"><button id="startCam" class="btn big">Start camera</button></div>
    <form id="manual" class="row">
      <input id="code" inputmode="numeric" pattern="[0-9]*" placeholder="…or type the barcode number" aria-label="Barcode number" autocomplete="off">
      <button class="btn">Look up</button>
    </form>
    <a class="btn ghost big rcbtn" href="#/receipts">🧾 Read a receipt${db().receipts.some(r => r.lines.some(l => l.status === 'pending')) ? ' · lines to pair' : ''}</a>
    <a class="btn ghost big rcbtn" href="#/flyers">📰 Read a flyer</a>
  </section>
  ${backupBanner()}
  ${(() => { const ws = Object.values(db().products).filter(p => D.isWatched(p.code)).map(watchInfo).sort((a, b) => a.rank - b.rank || (b.last?.date || '').localeCompare(a.last?.date || '')).slice(0, 4);
    return ws.length ? `<section><div class="row between"><h2>⭐ Watchlist</h2><a href="#/products" id="allWatch">See all</a></div><ul class="cards">${ws.map(watchCard).join('')}</ul></section>` : ''; })()}
  ${recent.length ? `<section><h2>Recently priced</h2><ul class="cards">${recent.map(p => cardHTML(p)).join('')}</ul></section>` : `
  <section class="tip"><h2>How it works</h2><ol>
    <li>Scan a product in any shop — Lidl, Pama, Greens, Welbee's… or in Germany, to compare.</li>
    <li>Type the shelf price. Tick “offer” if it's on promotion.</li>
    <li>Over time the app tells you whether a price is a real deal, shows seasonal swings, and which shop is cheapest.</li>
    <li>Build your shopping list from products you buy and see where to shop.</li></ol></section>`}`;
  wireBackupBanner();
  document.getElementById('allWatch')?.addEventListener('click', () => { db().settings.productView = 'watch'; D.save(); });
  document.getElementById('startCam').onclick = async () => {
    try { await startScanner('reader', code => go('#/p/' + encodeURIComponent(code))); }
    catch (e) {
      document.getElementById('reader').innerHTML = `<p class="warn">Camera not available: ${esc(e.message || e)}. Allow camera access for this site, or type the barcode below.</p>`;
    }
  };
  document.getElementById('manual').onsubmit = e => {
    e.preventDefault();
    const c = document.getElementById('code').value.replace(/\D/g, '');
    if (c.length >= 6) go('#/p/' + c); else toast('Barcodes have 8 or 13 digits');
  };
}

// With shopId: show the latest price at that shop instead of the best price per country.
function cardHTML(p, shopId) {
  const at = shopId ? D.pricesFor(p.code).filter(x => x.storeId === shopId).pop() : null;
  const up = at && P.unitPrice(p, at.price);
  const prices = at ? `<small class="best">${flag(D.storeCountry(shopId))} <strong>${P.eur(at.price)}</strong> on ${esc(at.date)}${at.offer ? ' · offer' : ''}${up ? ` · ${P.eur(up.value)}/${up.unit}` : ''}</small>`
    : countryPrices(p.code, p);
  return `<li><a class="card" href="#/p/${encodeURIComponent(p.code)}">
    <span class="thumb">${img(p.image)}</span>
    <span class="meta"><b>${esc(p.name)}</b><small>${esc([p.brand, p.quantity].filter(Boolean).join(' · '))}</small>
    ${prices || '<small>No price yet</small>'}</span>
    ${badge(p)}</a></li>`;
}

// ---------- product ----------
async function viewProduct(code) {
  if (!code) return go('#/scan');
  let p = getProduct(code);
  if (!p) {
    main.innerHTML = `<section class="hero"><p class="loading">Looking up ${esc(code)} on Open Food Facts…</p></section>`;
    try { p = await lookup(code); }
    catch (e) { return notFound(code, `Could not reach Open Food Facts (${esc(e.message)}). Check your connection.`); }
    if (!p) return notFound(code, 'This barcode is not in Open Food Facts yet.');
    D.upsertProduct({ ...p, savedAt: Date.now() });
  } else if (!db().products[code]) keep(code);
  renderProduct(p);
}

function notFound(code, why) {
  main.innerHTML = `<section class="hero"><h1>Product ${esc(code)}</h1><p class="warn">${why}</p>
  <p>You can still track its price: give it a name.</p>
  <form id="mf" class="stack">
    <label>Name<input id="mfName" required placeholder="e.g. Kinnie 1.5L"></label>
    <label>Brand<input id="mfBrand" placeholder="optional"></label>
    <label>Size<input id="mfQty" placeholder="e.g. 500 g or 1.5 l"></label>
    <button class="btn">Save product</button>
  </form>
  <p class="small">Tip: add it to <a href="https://world.openfoodfacts.org/cgi/product.pl?code=${esc(code)}" target="_blank" rel="noopener">Open Food Facts</a> so everyone gets its ingredients and score.</p></section>`;
  document.getElementById('mf').onsubmit = e => {
    e.preventDefault();
    const qty = document.getElementById('mfQty').value.trim();
    const m = qty.replace(',', '.').match(/([\d.]+)\s*(kg|g|ml|cl|l)\b/i);
    D.upsertProduct({
      code, name: document.getElementById('mfName').value.trim(), brand: document.getElementById('mfBrand').value.trim(),
      quantity: qty, qtyValue: m ? parseFloat(m[1]) : null, qtyUnit: m ? m[2].toLowerCase() : null,
      additives: [], labels: [], categories: [], source: 'manual', savedAt: Date.now(),
    });
    route();
  };
}

// Edit a product's name, brand, size and photo. Kept in the local database; marked as edited
// so the user's own version always wins.
function wireEdit(p) {
  const f = document.getElementById('ed'), btn = document.getElementById('edBtn');
  let photo = p.image || '';
  btn.onclick = () => { f.hidden = false; btn.hidden = true; document.getElementById('edName').focus(); };
  document.getElementById('edCancel').onclick = () => { f.hidden = true; btn.hidden = false; };
  document.getElementById('edPhoto').onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    try { photo = 'data:image/jpeg;base64,' + await photoToJpeg(file, 480, 0.75); document.getElementById('edThumb').innerHTML = img(photo); }
    catch { toast('Could not read this photo'); }
  };
  const rm = document.getElementById('edNoPhoto');
  if (rm) rm.onclick = () => { photo = ''; document.getElementById('edThumb').innerHTML = img(''); };
  f.onsubmit = e => {
    e.preventDefault();
    const qty = document.getElementById('edQty').value.trim();
    const m = qty.replace(',', '.').match(/([\d.]+)\s*(kg|g|ml|cl|l)\b/i);
    D.upsertProduct({
      code: p.code, name: document.getElementById('edName').value.trim() || p.name, brand: document.getElementById('edBrand').value.trim(),
      quantity: qty, qtyValue: m ? parseFloat(m[1]) : (qty ? p.qtyValue : null), qtyUnit: m ? m[2].toLowerCase() : (qty ? p.qtyUnit : null),
      image: photo, edited: true, savedAt: Date.now(),
      ...(() => { const c = document.getElementById('edCat').value.trim(); const auto = C.catLabel({ ...p, catLabel: '' });
        return { catLabel: !c || c === auto ? '' : c }; })(),
    });
    toast('Saved'); route();
  };
}

function renderProduct(p) {
  const s = score(p);
  const st = db().stores;
  const last = db().settings.lastStoreId;
  const inList = db().list.some(x => x.code === p.code);
  const lastP = D.pricesFor(p.code).pop();
  const fromRc = lastP?.receiptId ? D.getReceipt(lastP.receiptId) : null;
  const noBc = String(p.code).startsWith('r:');
    main.innerHTML = `
  <section class="hero prod">
    <div class="phead"><span class="thumb lg">${img(p.image)}</span>
      <div><h1>${esc(p.name)}</h1><p>${esc([p.brand, p.quantity].filter(Boolean).join(' · '))}</p>
      <p class="small">${noBc ? 'No barcode — saved from a receipt' : `Barcode ${esc(p.code)}`}${p.inMalta ? ' · sold in Malta' : ''}</p></div>
      <a href="#health" id="scoreLink" class="scorelink" aria-label="Health score ${score(p).value ?? 'unknown'}: see the breakdown">${badge(p, true)}<small>Details ›</small></a></div>
    <div class="row herobtns"><button id="edBtn" class="btn ghost sm edbtn">✏️ Edit name &amp; photo</button>
      <button id="watchBtn" class="btn ghost sm${D.isWatched(p.code) ? ' on' : ''}" aria-pressed="${D.isWatched(p.code)}">${D.isWatched(p.code) ? '⭐ Watching' : '☆ Watch price'}</button></div>
    <form id="watchBox" class="watchbox row"${D.isWatched(p.code) ? '' : ' hidden'}><label>Alert me below €<input id="wTarget" inputmode="decimal" placeholder="optional" value="${db().watch[p.code]?.target ?? ''}" autocomplete="off"></label><button class="btn sm">Set</button></form>
    <form id="ed" class="pickbox stack" hidden>
      <div class="edphoto"><span class="thumb lg" id="edThumb">${img(p.image)}</span>
        <label class="btn ghost sm">📷 ${p.image ? 'New photo' : 'Take a photo'}<input id="edPhoto" type="file" accept="image/*" capture="environment" hidden></label>
        ${p.image ? '<button type="button" id="edNoPhoto" class="btn ghost sm">Remove photo</button>' : ''}</div>
      <label>Name<input id="edName" required value="${esc(p.name)}"></label>
      <label>Brand<input id="edBrand" value="${esc(p.brand || '')}" placeholder="optional"></label>
      <label>Size<input id="edQty" value="${esc(p.quantity || '')}" placeholder="e.g. 500 g or 1.5 l"></label>
      <label>Category<input id="edCat" list="catList" value="${esc(C.catLabel(p))}" placeholder="e.g. Low-fat quark" autocomplete="off"></label>
      <datalist id="catList">${C.allLabels().map(l => `<option value="${esc(l)}">`).join('')}</datalist>
      <p class="small">Give the same category to products you want compared, e.g. “Low-fat quark” for Magerquark from Lidl, Aldi and Rewe.</p>
      <div class="row"><button class="btn">Save</button><button type="button" id="edCancel" class="btn ghost">Cancel</button></div>
      <p class="small">Saved on this phone and in your backups.</p>
    </form>
    ${lastP ? `<p class="lastp">Last price: <b>${P.eur(lastP.price)}</b>${p.qtyUnit === 'kg' && p.quantity === 'sold per kg' ? '/kg' : ''} at ${esc(D.storeLabel(lastP.storeId))} on ${esc(lastP.date)}${lastP.offer ? ' · offer' : ''}${fromRc ? ` · <a href="#/r/${esc(fromRc.id)}">from receipt</a>` : ''} <button type="button" class="linkbtn" id="lpEdit" data-pid="${esc(lastP.id)}">✏️ Change shop, price or date</button></p>` : ''}
    ${noBc ? RV.barcodeBox('Has this item a barcode? Scan it, and its prices move over to the real product with its rating and alternatives.') : ''}
    <form id="pf" class="pricebox">
      <h2>Add a new price</h2>
      <div class="grid2">
        <label>Shop<select id="pfStore">${storeOptions(last)}<option value="__new">+ Add a shop…</option></select></label>
        <label>Price €<input id="pfPrice" inputmode="decimal" required placeholder="2.49" autocomplete="off"></label>
        <label>Date<input id="pfDate" type="date" value="${D.today()}" max="${D.today()}"></label>
        <label>Note<input id="pfNote" placeholder="optional, e.g. 2 for 1"></label>
      </div>
      <div id="newShop" class="newshop" hidden>
        <label>New shop<input id="nsName2" placeholder="e.g. Aldi München or Lidl Qormi" autocomplete="off"></label>
        <label>Country${countrySelect('nsCc2')}</label>
        <button type="button" id="nsAdd2" class="btn">Add shop</button>
      </div>
      <div class="checks">
        <label class="chk"><input type="checkbox" id="pfOffer"> On offer / promotion</label>
        <label class="chk"><input type="checkbox" id="pfBought" checked> I bought it</label>
      </div>
      <button class="btn big">Save price</button>
      <div id="verdict"></div>
    </form>
  </section>
  <div id="insights"></div>
  <div id="catcmp"></div>
  <div id="compare"></div>
  ${healthHTML(p, s, inList)}
  <section id="alts"><h2>Healthier alternatives</h2>
    <p class="small">Products of the same category from Open Food Facts, ranked by score, with the prices you've recorded.</p>
    <button id="altBtn" class="btn">Find alternatives</button><div id="altOut"></div></section>`;

  const sel = document.getElementById('pfStore');
  const newShop = document.getElementById('newShop');
  sel.onchange = () => { newShop.hidden = sel.value !== '__new'; if (!newShop.hidden) document.getElementById('nsName2').focus(); };
  document.getElementById('nsAdd2').onclick = () => {
    const name = document.getElementById('nsName2').value.trim();
    if (!name) return toast('Type the shop name');
    const ns = D.addStore(name, document.getElementById('nsCc2').value);
    sel.innerHTML = storeOptions(ns.id) + '<option value="__new">+ Add a shop…</option>';
    newShop.hidden = true; document.getElementById('nsName2').value = '';
  };
  wireEdit(p);
  document.getElementById('scoreLink').onclick = e => {
    e.preventDefault(); const h = document.getElementById('health');
    h.scrollIntoView({ behavior: 'smooth', block: 'start' }); h.classList.remove('flash'); void h.offsetWidth; h.classList.add('flash');
  };
  refreshNutrition(p);
  document.getElementById('watchBtn').onclick = () => {
    keep(p.code); D.setWatch(p.code, !D.isWatched(p.code));
    const on = D.isWatched(p.code), b = document.getElementById('watchBtn');
    b.textContent = on ? '⭐ Watching' : '☆ Watch price'; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
    document.getElementById('watchBox').hidden = !on;
    toast(on ? 'Added to your watchlist' : 'Removed from your watchlist');
  };
  document.getElementById('watchBox').onsubmit = e => {
    e.preventDefault();
    const v = parseFloat(document.getElementById('wTarget').value.replace(',', '.'));
    D.setWatch(p.code, true, v > 0 ? v : null); db().watch[p.code].target = v > 0 ? v : null; D.save();
    toast(v > 0 ? `You'll get a bargain alert at ${P.eur(v)} or less` : 'Target price removed');
  };
  if (noBc) RV.wireBarcodeBox(p.code, code => go('#/p/' + encodeURIComponent(code)));
  document.getElementById('pf').onsubmit = e => {
    e.preventDefault();
    const price = parseFloat(document.getElementById('pfPrice').value.replace(',', '.').replace('€', ''));
    if (!(price > 0) || sel.value === '__new') return toast('Enter a price and pick a shop');
    keep(p.code);
    const entry = { code: p.code, storeId: sel.value, price: Math.round(price * 100) / 100, date: document.getElementById('pfDate').value || D.today(),
      offer: document.getElementById('pfOffer').checked, bought: document.getElementById('pfBought').checked, note: document.getElementById('pfNote').value.trim() };
    D.addPrice(entry);
    const saved = db().prices[db().prices.length - 1];
    const v = P.verdict(p.code, saved);
    document.getElementById('pfPrice').value = ''; document.getElementById('pfNote').value = ''; document.getElementById('pfOffer').checked = false;
    document.getElementById('verdict').innerHTML = `<p class="verdict ${v.kind}"><b>Saved ${P.eur(saved.price)} at ${esc(D.storeLabel(saved.storeId))}.</b> ${esc(v.text)}</p>`;
    renderInsights(p);
    renderCategory(p);
    renderCompare(p);
    const bh = A.bannerHTML(A.bargain(p.code, saved), esc);
    if (bh) { document.getElementById('verdict').insertAdjacentHTML('afterbegin', bh); document.getElementById('verdict').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  };
  document.getElementById('listBtn').onclick = e => {
    keep(p.code);
    const on = db().list.some(x => x.code === p.code);
    D.setListItem(p.code, on ? null : {});
    e.target.textContent = on ? '+ Shopping list' : '✓ On shopping list';
  };
  document.getElementById('altBtn').onclick = () => loadAlternatives(p);
  renderInsights(p);
  renderCategory(p);
  renderCompare(p);
  document.getElementById('lpEdit')?.addEventListener('click', e => editPriceRow(e.currentTarget.dataset.pid));
}

// Yuka-style health panel: score, negatives and positives with a traffic light each, nutrition facts.
function healthHTML(p, s, inList) {
  const b = N.breakdown(p), n = p.nutrients || {};
  const scale = r => {
    if (!r.scale) return '';
    const max = r.positive ? r.scale[1] * 1.6 : r.scale[2] * 1.5, pos = Math.min(100, r.raw / max * 100);
    const segs = r.positive ? [[0, r.scale[0], 'none'], [r.scale[0], r.scale[1], 'good'], [r.scale[1], max, 'excellent']]
      : [[0, r.scale[0], 'excellent'], [r.scale[0], r.scale[1], 'good'], [r.scale[1], r.scale[2], 'poor'], [r.scale[2], max, 'bad']];
    return `<div class="nscale"><div class="segs">${segs.map(([a, z, t]) => `<i class="${t}" style="width:${(z - a) / max * 100}%"></i>`).join('')}</div>
      <b style="left:${pos}%"></b><div class="ticks">${(r.positive ? r.scale : r.scale).map(v => `<span style="left:${v / max * 100}%">${v}</span>`).join('')}</div></div>`;
  };
  const row = r => `<li><details${r.key === 'additives' && r.tone !== 'good' ? ' open' : ''}><summary class="nrow">
      <span class="nic">${r.icon}</span><span class="ntx"><b>${esc(r.name)}</b><small>${esc(r.text)}</small></span>
      <span class="nval">${esc(r.value)}</span><span class="ndot ${r.tone}"></span></summary>
      ${r.additives ? `<ul class="addl">${r.additives.map(a => `<li><span class="ndot ${{ high: 'bad', moderate: 'poor', low: 'good' }[a.risk]}"></span>
        <b>${esc(a.code)}</b> ${esc(N.additiveName(a.code))}<small>${{ high: 'High risk', moderate: 'Moderate risk', low: 'Low risk' }[a.risk]}</small></li>`).join('')}</ul>
        <p class="small">Risk levels follow common food-safety assessments; Yuka's own list isn't public.</p>` : scale(r)}
    </details></li>`;
  const per = b.per, qty = p.qtyValue && p.qtyUnit ? { g: 1, ml: 1, kg: 1000, l: 1000, cl: 10 }[p.qtyUnit] * p.qtyValue : null;
  const facts = [['Energy', 'energy', 'kcal'], ['Fat', 'fatTotal', 'g'], ['  of which saturates', 'fat', 'g'], ['Carbohydrate', 'carbs', 'g'],
    ['  of which sugars', 'sugars', 'g'], ['Fibre', 'fiber', 'g'], ['Protein', 'protein', 'g'], ['Salt', 'salt', 'g']].filter(([, k]) => n[k] != null);
  const f1 = v => v < 10 && v % 1 ? (Math.round(v * 10) / 10).toString() : String(Math.round(v));
  return `<section id="health"><div class="row between"><h2>Health score</h2><button id="listBtn" class="btn ghost">${inList ? '✓ On shopping list' : '+ Shopping list'}</button></div>
    ${s.value == null ? '<p>Open Food Facts has no Nutri-Score for this product yet, so no score can be calculated.</p>' : `
    <div class="hsum">${badge(p, true)}<div class="bars">${s.parts.map(x => `<div class="bar"><span>${x.name}</span><i><em style="width:${x.got / x.of * 100}%"></em></i><b>${x.got}/${x.of}</b></div>`).join('')}</div></div>
    ${s.value <= 49 && p.additives?.some(a => additiveRisk(a) === 'high') ? '<p class="small">Capped at 49 because it contains a high-risk additive.</p>' : ''}`}
    ${b.neg.length ? `<h3 class="nhead">Negatives <small>per ${per}</small></h3><ul class="nlist">${b.neg.map(row).join('')}</ul>` : ''}
    ${b.pos.length ? `<h3 class="nhead">Positives <small>per ${per}</small></h3><ul class="nlist">${b.pos.map(row).join('')}</ul>` : ''}
    ${!b.has && p.source === 'off' ? '<p class="small">Open Food Facts has no nutrition facts for this product yet.</p>' : ''}
    <ul class="facts">
      ${p.nutriscore ? `<li><span class="ns ns-${p.nutriscore}">${p.nutriscore.toUpperCase()}</span> Nutri-Score</li>` : ''}
      ${p.nova ? `<li><span class="nova n${p.nova}">${p.nova}</span> NOVA processing group${p.nova === 4 ? ' (ultra-processed)' : p.nova === 1 ? ' (unprocessed)' : ''}</li>` : ''}
    </ul>
    ${facts.length ? `<details class="ntable"><summary>Nutrition facts</summary><table><thead><tr><th></th><th>per ${per}</th>${qty ? `<th>per pack (${esc(p.quantity || qty + ' ' + p.qtyUnit)})</th>` : ''}</tr></thead>
      <tbody>${facts.map(([l, k, u]) => `<tr class="${l.startsWith('  ') ? 'sub' : ''}"><td>${esc(l.trim())}</td><td>${f1(n[k])} ${u}</td>${qty ? `<td>${f1(n[k] * qty / 100)} ${u}</td>` : ''}</tr>`).join('')}</tbody></table></details>` : ''}
    ${p.ingredients ? `<details><summary>Ingredients</summary><p>${esc(p.ingredients)}</p>${p.allergens?.length ? `<p><b>Allergens:</b> ${esc(p.allergens.join(', '))}</p>` : ''}</details>` : ''}
    ${p.source === 'off' ? `<p class="small">Data from <a href="https://world.openfoodfacts.org/product/${encodeURIComponent(p.code)}" target="_blank" rel="noopener">Open Food Facts</a>. Score: nutrition 60 %, additives 30 %, organic 10 %.</p>` : ''}
  </section>`;
}

// Products saved before nutrition facts were stored get them now, quietly; the user's own edits are kept.
const refreshing = new Set();
async function refreshNutrition(p) {
  if (p.source !== 'off' || p.nutrients?.v >= 2 || refreshing.has(p.code) || !navigator.onLine) return;
  refreshing.add(p.code);
  try {
    const fresh = await lookup(p.code); if (!fresh) return;
    const mine = p.edited ? { name: p.name, brand: p.brand, quantity: p.quantity, qtyValue: p.qtyValue, qtyUnit: p.qtyUnit, image: p.image, edited: true } : {};
    const merged = { ...p, ...fresh, ...mine, catLabel: p.catLabel || '', savedAt: p.savedAt };
    if (db().products[p.code]) D.upsertProduct(merged); else memCache[p.code] = merged;
    if (location.hash === '#/p/' + encodeURIComponent(p.code)) renderProduct(merged);
  } catch { /* offline or busy: try again next time */ }
}

// Where is this kind of product cheapest? Every product of the same category, per shop, by price per kg / L.
function renderCategory(p, cc) {
  const box = document.getElementById('catcmp'); if (!box) return;
  const label = C.catLabel(p);
  if (!label) { box.innerHTML = ''; return; }
  const ccs = C.countries(p);
  const mine = D.pricesFor(p.code).pop();
  // default: the country with the most comparisons; on a tie, where this product was last priced
  const score = c => C.rows(p, c).length * 10 + (mine && D.storeCountry(mine.storeId) === c ? 1 : 0);
  cc = cc && ccs.includes(cc) ? cc : [...ccs].sort((a, b) => score(b) - score(a))[0];
  const rs = cc ? C.rows(p, cc) : [];
  const others = rs.filter(r => r.product.code !== p.code).length;
  const best = rs[0], me = rs.find(r => r.product.code === p.code);
  const fmtUnit = r => r.unit ? `${P.eur(r.unit.value)}/${r.unit.unit}` : '<small>size?</small>';
  let summary = '';
  if (best && me && best !== me && best.unit && me.unit) summary = `<p class="catsum">Cheapest: <b>${esc(best.product.name)}</b> at ${esc(D.storeName(best.entry.storeId))}, ${fmtUnit(best)}. This one costs <b>${Math.round((me.unit.value / best.unit.value - 1) * 100)}% more</b> per ${me.unit.unit} (at ${esc(D.storeName(me.entry.storeId))}, its cheapest shop).</p>`;
  else if (best && me && best === me && others) summary = `<p class="catsum good">👍 This is the cheapest ${esc(label.toLowerCase())} you've priced in ${esc(COUNTRIES[cc])} (${fmtUnit(me)}).</p>`;
  box.innerHTML = `<section class="insight catbox"><h2>Cheapest ${esc(label.toLowerCase())}</h2>
    ${ccs.length > 1 ? `<div class="seg">${ccs.map(c => `<button data-ccc="${c}" class="${c === cc ? 'on' : ''}">${flag(c)} ${esc(COUNTRIES[c])}</button>`).join('')}</div>` : ''}
    ${summary}
    ${rs.length ? `<table class="cattab"><tbody>${rs.map((r, i) => `<tr class="${r.product.code === p.code ? 'me' : ''}${i === 0 ? ' first' : ''}">
      <td class="rk">${i + 1}</td>
      <td><a href="#/p/${encodeURIComponent(r.product.code)}">${esc(r.product.name)}</a><small>${esc([r.product.brand, r.product.quantity].filter(Boolean).join(' · '))}</small><small>${esc(D.storeName(r.entry.storeId))} · ${esc(r.entry.date)}${r.entry.offer ? ' · offer' : ''}</small></td>
      <td class="num"><b>${fmtUnit(r)}</b><small>${P.eur(r.entry.price)}</small></td></tr>`).join('')}</tbody></table>` : ''}
    ${!others ? `<p class="small">No other ${esc(label.toLowerCase())} priced${cc ? ` in ${esc(COUNTRIES[cc])}` : ''} yet. Scan it at other shops and it will show up here, cheapest per kg first.</p>` : ''}
    <p class="small">Category: <b>${esc(label)}</b> · <button type="button" class="linkbtn dark" id="catChange">change</button> — products with the same category are compared. Prices per kg / L need the pack size (✏️ Edit name & photo).</p>
  </section>`;
  box.querySelectorAll('[data-ccc]').forEach(b => b.onclick = () => renderCategory(p, b.dataset.ccc));
  document.getElementById('catChange').onclick = () => { document.getElementById('edBtn').click(); const f = document.getElementById('edCat'); f.focus(); f.select(); };
}

// Change a recorded price in place: shop, price, date, offer.
function editPriceRow(id) {
  const e = db().prices.find(x => x.id === id); if (!e) return;
  const btn = document.querySelector(`[data-edp="${CSS.escape(id)}"]`); if (!btn) return;
  btn.closest('details').open = true;
  const tr = btn.closest('tr');
  tr.outerHTML = `<tr class="edrow"><td colspan="4"><form id="epf" class="grid2">
    <label>Shop<select id="epStore">${storeOptions(e.storeId)}</select></label>
    <label>Price €<input id="epPrice" inputmode="decimal" required value="${esc(String(e.price))}"></label>
    <label>Date<input id="epDate" type="date" required value="${esc(e.date)}" max="${D.today()}"></label>
    <label class="chk epoffer"><input type="checkbox" id="epOffer"${e.offer ? ' checked' : ''}> On offer</label>
    <div class="row"><button class="btn">Save</button><button type="button" id="epCancel" class="btn ghost">Cancel</button></div></form></td></tr>`;
  const f = document.getElementById('epf');
  f.scrollIntoView({ behavior: 'smooth', block: 'center' });
  document.getElementById('epCancel').onclick = () => route();
  f.onsubmit = ev => {
    ev.preventDefault();
    const price = parseFloat(document.getElementById('epPrice').value.replace(',', '.'));
    if (!(price > 0)) return toast('Enter a price like 2.49');
    D.updatePrice(id, { storeId: document.getElementById('epStore').value, price, date: document.getElementById('epDate').value || e.date, offer: document.getElementById('epOffer').checked });
    toast('Price updated'); route();
  };
}

function renderInsights(p) {
  const box = document.getElementById('insights');
  const all = D.pricesFor(p.code);
  if (!all.length) { box.innerHTML = ''; return; }
  const entries = D.pricesFor(p.code, HOME); // deals, trends and seasons are about Malta
  const history = `<details><summary>All ${all.length} recorded prices</summary><table class="hist"><tbody>${[...all].reverse().map(e => `<tr><td>${esc(e.date)}</td><td>${esc(D.storeLabel(e.storeId))}</td><td>${P.eur(e.price)}${e.offer ? ' <span class="tag">offer</span>' : ''}${e.note ? ` <small>${esc(e.note)}</small>` : ''}</td><td class="acts"><button class="x" data-edp="${esc(e.id)}" aria-label="Change this price">✏️</button><button class="x" data-del="${esc(e.id)}" aria-label="Delete this price">✕</button></td></tr>`).join('')}</tbody></table><p class="small">✏️ changes the shop, price, date or offer of a price.</p></details>`;
  const bindDelete = () => {
    box.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
      if (confirm('Delete this price?')) { D.deletePrice(b.dataset.del); route(); }
    });
    box.querySelectorAll('[data-edp]').forEach(b => b.onclick = () => editPriceRow(b.dataset.edp));
  };
  if (!entries.length) {
    box.innerHTML = `<section class="insight"><p class="small">No price from a shop in ${flag(HOME)} ${COUNTRIES[HOME]} yet — the comparison is below.</p>${history}</section>`;
    return bindDelete();
  }
  const st = P.stats(p.code);
  const latest = P.latestByStore(p.code);
  const best = P.bestNow(p.code);
  const stores = [...new Set(entries.map(e => e.storeId))];
  const months = P.byMonth(p.code);
  const withData = months.filter(m => m.avg != null);
  const maxM = Math.max(...withData.map(m => m.avg)), minM = Math.min(...withData.map(m => m.avg));
  const up = P.unitPrice(p, best?.price);
  box.innerHTML = `
  <section class="insight">
    <div class="figs">
      <div><small>Cheapest in ${flag(HOME)} ${COUNTRIES[HOME]}</small><b>${P.eur(best.price)}</b><span>${esc(D.storeName(best.storeId))}${up ? ` · ${P.eur(up.value)}/${up.unit}` : ''}</span></div>
      <div><small>Usual price</small><b>${P.eur(st.median)}</b><span>${st.n} price${st.n > 1 ? 's' : ''} recorded</span></div>
      <div><small>Range</small><b>${P.eur(st.min)}–${P.eur(st.max).slice(1)}</b><span>${st.spanDays} days of history</span></div>
    </div>
    <h2>Where it's cheapest</h2>
    <div class="cmp">${latest.map((e, i) => {
      const age = P.daysAgo(e.date);
      return `<div class="cmprow${i === 0 ? ' win' : ''}"><span>${esc(D.storeName(e.storeId))}</span><i><em style="width:${e.price / latest[latest.length - 1].price * 100}%"></em></i><b>${P.eur(e.price)}</b><small>${e.offer ? 'offer · ' : ''}${age === 0 ? 'today' : age + 'd ago'}${age > 90 ? ' (old)' : ''}</small></div>`;
    }).join('')}</div>
    <h2>Price trend</h2>
    <svg id="chart" class="chart" role="img" aria-label="Price history chart"></svg>
    <p class="legend">${stores.map((s, i) => `<span><i style="background:${PALETTE[i % PALETTE.length]}"></i>${esc(D.storeName(s))}</span>`).join('')}<span><i class="filled"></i>filled dot = offer</span></p>
    ${withData.length >= 2 ? `<h2>Seasonal pattern</h2><p class="small">Average price per calendar month${st.spanDays < 300 ? ' — needs about a year of scans to be reliable' : ''}.</p>
    <div class="months">${months.map(m => `<div title="${m.n} prices"><i style="height:${m.avg ? 15 + (maxM > minM ? (m.avg - minM) / (maxM - minM) * 85 : 50) : 0}%"></i><b>${m.avg ? m.avg.toFixed(2) : ''}</b><span>${MONTHS[m.month][0]}</span></div>`).join('')}</div>` : ''}
    ${history}
  </section>`;
  priceChart(document.getElementById('chart'), entries, D.storeName);
  bindDelete();
}

// Underneath the Malta prices: the same product and similar products you priced in another
// country (Germany). Products of other brands count as similar when they share most of the
// Open Food Facts category path; they are compared by price per kg or litre.
function renderCompare(p) {
  const box = document.getElementById('compare');
  const homeBest = P.bestNow(p.code, HOME);
  const similarOwn = (p.categories?.length ? Object.values(db().products) : [])
    .filter(o => o.code !== p.code && o.categories?.length && categoryMatch(p, o) >= 0.6);
  const blocks = Object.entries(COUNTRIES).map(([cc, name]) => {
    // Malta itself only appears here when this product has no Malta price (e.g. scanned in Germany)
    if (cc === HOME && homeBest) return '';
    const ref = cc === HOME ? Object.keys(COUNTRIES).map(c => P.bestNow(p.code, c)).find(Boolean) : homeBest;
    const refLabel = `in ${COUNTRIES[ref ? D.storeCountry(ref.storeId) : HOME]}`;
    const refUnit = P.unitPrice(p, ref?.price);
    const same = P.bestNow(p.code, cc);
    const alts = similarOwn.map(o => ({ o, b: P.bestNow(o.code, cc) })).filter(x => x.b)
      .map(x => ({ ...x, up: P.unitPrice(x.o, x.b.price) }))
      .sort((a, b) => (a.up?.value ?? 1e9) - (b.up?.value ?? 1e9) || a.b.price - b.b.price).slice(0, 4);
    if (!same && !alts.length) return '';
    const diff = (pct, what) => pct == null ? '' : `<span class="diff ${pct < 0 ? 'cheaper' : pct > 0 ? 'dearer' : ''}">${pct === 0 ? 'same price' : `${Math.abs(pct)}% ${pct < 0 ? 'cheaper' : 'dearer'}`} than ${what}</span>`;
    return `<section class="compare"><h2>${flag(cc)} In ${esc(name)}</h2>
      ${same ? `<div class="samep"><div><small>This product</small><b>${P.eur(same.price)}</b><span>${esc(D.storeName(same.storeId))} · ${P.daysAgo(same.date) === 0 ? 'today' : P.daysAgo(same.date) + 'd ago'}${same.offer ? ' · offer' : ''}</span></div>
        ${ref && cc !== HOME ? diff(P.pctVs(same.price, ref.price), `${P.eur(ref.price)} in ${COUNTRIES[HOME]}`) : ''}</div>` : ''}
      ${alts.length ? `<h3>Similar products you priced in ${esc(name)}</h3><ul class="cards">${alts.map(({ o, b, up }) => `<li><a class="card" href="#/p/${encodeURIComponent(o.code)}"><span class="thumb">${img(o.image)}</span>
        <span class="meta"><b>${esc(o.name)}</b><small>${esc([o.brand, o.quantity].filter(Boolean).join(' · '))}</small>
        <small class="best">${flag(cc)} <strong>${P.eur(b.price)}</strong> at ${esc(D.storeName(b.storeId))}${up ? ` · ${P.eur(up.value)}/${up.unit}` : ''}</small>
        ${up && refUnit && up.unit === refUnit.unit ? diff(P.pctVs(up.value, refUnit.value), `this product ${refLabel} per ${up.unit}`) : ''}</span>${badge(o)}</a></li>`).join('')}</ul>` : ''}
    </section>`;
  }).join('');
  box.innerHTML = blocks;
}

async function loadAlternatives(p) {
  const out = document.getElementById('altOut');
  const btn = document.getElementById('altBtn');
  if (!p.category && !p.categories?.length) { out.innerHTML = '<p>This product has no category on Open Food Facts, so alternatives can\'t be found.</p>'; return; }
  btn.disabled = true; out.innerHTML = '<p class="loading">Searching similar products…</p>';
  let found = [];
  try { found = await similar(p, { maltaOnly: db().settings.maltaOnly }); }
  catch (e) { out.innerHTML = `<p class="warn">Search failed: ${esc(e.message)}</p>`; btn.disabled = false; return; }
  // add your own products of the same category (they have your prices)
  for (const own of Object.values(db().products)) {
    if (own.code !== p.code && own.categories?.length && categoryMatch(p, own) >= 0.6 && !found.some(f => f.code === own.code)) found.push(own);
  }
  found.forEach(f => { if (!db().products[f.code]) memCache[f.code] = f; });
  const mine = score(p).value ?? -1;
  const ranked = found.map(f => ({ f, s: score(f).value, best: P.bestNow(f.code) }))
    .filter(x => x.s != null)
    .sort((a, b) => b.s - a.s || (b.best ? 1 : 0) - (a.best ? 1 : 0))
    .slice(0, 15);
  btn.textContent = 'Search again'; btn.disabled = false;
  if (!ranked.length) { out.innerHTML = '<p>No scored products found in this category.</p>'; return; }
  out.innerHTML = `<ul class="cards">${ranked.map(({ f, s, best }) => {
    return `<li><a class="card" href="#/p/${encodeURIComponent(f.code)}"><span class="thumb">${img(f.image)}</span>
      <span class="meta"><b>${esc(f.name)}</b><small>${esc([f.brand, f.quantity].filter(Boolean).join(' · '))}${f.inMalta ? ' · in Malta' : ''}</small>
      ${countryPrices(f.code, f) || '<small>Not priced by you yet</small>'}
      ${s > mine ? `<small class="up">+${s - mine} points better</small>` : ''}</span>${badge(f)}</a></li>`;
  }).join('')}</ul>`;
}

// ---------- products ----------
// A watched product: latest price, its average and the lowest seen, and whether now is a good time.
function watchInfo(p) {
  const last = D.pricesFor(p.code).pop();
  if (!last) return { p, last: null, rank: 3 };
  const same = D.pricesFor(p.code, D.storeCountry(last.storeId));
  const vals = same.map(e => e.price).sort((a, b) => a - b);
  const avg = vals.length ? (vals.length % 2 ? vals[vals.length >> 1] : (vals[vals.length / 2 - 1] + vals[vals.length / 2]) / 2) : null;
  const low = same.reduce((a, e) => !a || e.price < a.price ? e : a, null);
  const target = db().watch[p.code]?.target;
  const hitT = target && last.price <= target, deal = vals.length >= 3 && last.price <= avg * 0.9;
  return { p, last, avg, low, target, hitT, deal, rank: hitT || deal ? 0 : 1 };
}
function watchCard(w) {
  const { p, last, avg, low, target, hitT, deal } = w;
  return `<li><a class="card watch" href="#/p/${encodeURIComponent(p.code)}"><span class="thumb">${img(p.image)}</span>
    <span class="meta"><b>${esc(p.name)}</b>${last ? `
      <small class="best">${flag(D.storeCountry(last.storeId))} <strong>${P.eur(last.price)}</strong> at ${esc(D.storeName(last.storeId))} · ${esc(last.date)}</small>
      <small>average ${P.eur(avg)} · lowest ${P.eur(low.price)} at ${esc(D.storeName(low.storeId))}${target ? ` · target ${P.eur(target)}` : ''}</small>
      ${hitT ? '<small class="wtag hit">🎯 Target price reached</small>' : deal ? '<small class="wtag hit">🔥 Below average now</small>' : ''}` : '<small>No price yet — scan it in a shop</small>'}</span></a></li>`;
}

function viewProducts() {
  const all = Object.values(db().products);
  const nWatch = all.filter(p => D.isWatched(p.code)).length;
  let mode = db().settings.productView === 'watch' ? 'watch' : 'all';
  main.innerHTML = `<section class="hero"><h1>My products</h1><p>${all.length} product${all.length === 1 ? '' : 's'} scanned, ${db().prices.length} prices recorded.</p>
    <div class="seg herotabs"><button data-pv="all">All products</button><button data-pv="watch">⭐ Watchlist (${nWatch})</button></div>
    <div class="row"><input id="q" type="search" placeholder="Search name or brand" aria-label="Search products">
    <select id="sort" aria-label="Sort"><option value="recent">Recent</option><option value="name">Name</option><option value="score">Best score</option><option value="shop">Shop</option><option value="cat">Category</option></select></div></section>
    <section><ul class="cards" id="plist"></ul></section>`;
  const draw = () => {
    const q = document.getElementById('q').value.toLowerCase();
    const sort = document.getElementById('sort').value;
    main.querySelectorAll('[data-pv]').forEach(b => b.classList.toggle('on', b.dataset.pv === mode));
    document.getElementById('sort').hidden = mode === 'watch';
    if (mode === 'watch') {
      const ws = all.filter(p => D.isWatched(p.code) && (p.name + ' ' + (p.brand || '')).toLowerCase().includes(q)).map(watchInfo)
        .sort((a, b) => a.rank - b.rank || a.p.name.localeCompare(b.p.name));
      document.getElementById('plist').innerHTML = ws.map(watchCard).join('')
        || '<li class="empty">Nothing on your watchlist yet. Open a product and tap “☆ Watch price” to follow its price — you can also set a target price for an alert.</li>';
      return;
    }
    if (db().settings.productSort !== sort) { db().settings.productSort = sort; D.save(); }
    const lastSeen = c => Math.max(db().products[c].savedAt || 0, ...D.pricesFor(c).map(x => D.parseDay(x.date).getTime()));
    const items = all.filter(p => (p.name + ' ' + (p.brand || '')).toLowerCase().includes(q))
      .sort(sort === 'name' ? (a, b) => a.name.localeCompare(b.name) : sort === 'score' ? (a, b) => (score(b).value ?? -1) - (score(a).value ?? -1) : (a, b) => lastSeen(b.code) - lastSeen(a.code));
    const list = document.getElementById('plist');
    if (sort === 'cat') {
      const groups = new Map();
      for (const p of items) { const l = C.catLabel(p) || 'No category'; const k = C.catKey(p) || '~'; (groups.get(k) || groups.set(k, { l, ps: [] }).get(k)).ps.push(p); }
      list.innerHTML = [...groups.entries()].sort((a, b) => (a[0] === '~') - (b[0] === '~') || a[1].l.localeCompare(b[1].l))
        .map(([, g]) => `<li class="grouph"><h2>${esc(g.l)} <small>${g.ps.length}</small></h2></li>${g.ps.sort((a, b) => a.name.localeCompare(b.name)).map(p => cardHTML(p)).join('')}`).join('')
        || '<li class="empty">Nothing here yet — scan your first product.</li>';
      return;
    }
    if (sort === 'shop') {
      // One group per shop (home country first, then by name); a product priced at several shops shows in each.
      const byName = (a, b) => a.name.localeCompare(b.name);
      const shops = [...db().stores].sort((a, b) => (D.storeCountry(a.id) !== HOME) - (D.storeCountry(b.id) !== HOME) || a.name.localeCompare(b.name));
      const groups = shops.map(st => ({ st, ps: items.filter(p => D.pricesFor(p.code).some(x => x.storeId === st.id)).sort(byName) })).filter(g => g.ps.length);
      const none = items.filter(p => !D.pricesFor(p.code).length).sort(byName);
      list.innerHTML = groups.map(g => `<li class="grouph"><h2>${esc(D.storeLabel(g.st.id))} <small>${g.ps.length}</small></h2></li>${g.ps.map(p => cardHTML(p, g.st.id)).join('')}`).join('')
        + (none.length ? `<li class="grouph"><h2>No price yet <small>${none.length}</small></h2></li>${none.map(p => cardHTML(p)).join('')}` : '')
        || '<li class="empty">Nothing here yet — scan your first product.</li>';
      return;
    }
    list.innerHTML = items.map(p => cardHTML(p)).join('') || '<li class="empty">Nothing here yet — scan your first product.</li>';
  };
  document.getElementById('sort').value = db().settings.productSort || 'recent';
  main.querySelectorAll('[data-pv]').forEach(b => b.onclick = () => { mode = b.dataset.pv; db().settings.productView = mode; D.save(); draw(); });
  document.getElementById('q').oninput = draw;
  document.getElementById('sort').onchange = draw;
  draw();
}

// ---------- shopping list ----------
function viewList() {
  const list = db().list.filter(x => getProduct(x.code));
  const basket = P.usualBasket().filter(b => !list.some(l => l.code === b.code) && getProduct(b.code));
  const set = db().settings;
  const ccs = Object.keys(COUNTRIES).filter(cc => db().stores.some(st => st.country === cc));
  const cc = ccs.includes(set.listCountry) ? set.listCountry : (ccs.includes(HOME) ? HOME : ccs[0] || HOME);
  const useSimilar = set.listSimilar !== false;
  const pl = P.plan(list.filter(x => !x.done), { country: cc, similar: useSimilar });
  const rowOf = code => pl.rows.find(r => r.code === code);
  const bestOne = pl.oneStop.find(s => s.missing === 0);
  const subNote = o => o?.sub ? ` <span class="subst">similar: ${esc(o.sub.name)}${o.sub.quantity ? ` (${esc(o.sub.quantity)})` : ''} at ${P.eur(o.paid)}${Math.abs(o.paid - o.price) > 0.005 ? ' — price scaled to your size' : ''}</span>` : '';
  main.innerHTML = `
  <section class="hero"><h1>Shopping list</h1>
    ${list.length ? `<p>${list.length} item${list.length > 1 ? 's' : ''}. Tick them off while you shop.</p>` : '<p>Add products from your usual basket below, or from any product page.</p>'}
    <form id="addf" class="row"><input id="addq" list="allp" placeholder="Add a product you've scanned…" aria-label="Add product"><datalist id="allp">${Object.values(db().products).map(p => `<option value="${esc(p.name)}${p.brand ? ' – ' + esc(p.brand) : ''}">`).join('')}</datalist><button class="btn">Add</button></form>
  </section>
  ${list.length ? `<section><ul class="litems">${list.map(it => {
    const p = getProduct(it.code), b = rowOf(it.code)?.best;
    return `<li class="${it.done ? 'done' : ''}"><label class="chk"><input type="checkbox" data-done="${esc(it.code)}"${it.done ? ' checked' : ''}><span><a href="#/p/${encodeURIComponent(it.code)}">${esc(p.name)}</a><small>${esc(p.brand || '')}${p.brand ? ' · ' : ''}${b ? `best ${P.eur(b.price)} at ${esc(D.storeName(b.storeId))}${b.sub ? ' (similar)' : ''}` : it.done ? '' : `no price in ${esc(COUNTRIES[cc])} yet`}</small></span></label>
    <span class="qty"><button data-q="-1" data-c="${esc(it.code)}" aria-label="Less">−</button><b>${it.qty}</b><button data-q="1" data-c="${esc(it.code)}" aria-label="More">+</button></span></li>`;
  }).join('')}</ul>
  ${list.some(x => x.done) ? '<button id="clearDone" class="btn ghost">Remove ticked items</button>' : ''}</section>` : ''}
  ${pl.rows.length ? `<section class="insight"><h2>Where to shop</h2>
    <div class="row plopts">${ccs.length > 1 ? `<select id="plCc" aria-label="Country you shop in">${ccs.map(c => `<option value="${c}"${c === cc ? ' selected' : ''}>${flag(c)} Shopping in ${esc(COUNTRIES[c])}</option>`).join('')}</select>` : ''}
      <label class="chk"><input type="checkbox" id="plSim"${useSimilar ? ' checked' : ''}> Use similar products when a shop has no price for an item</label></div>
    <h3>Your basket at each shop</h3>
    <div class="cmp">${pl.oneStop.map((s, i) => `<div class="cmprow${i === 0 && !s.missing ? ' win' : ''}"><span>${esc(s.store.name)}</span><i><em style="width:${s.covered / pl.rows.length * 100}%"></em></i><b>${P.eur(s.total)}</b><small>${s.missing ? `${s.missing} of ${pl.rows.length} item${pl.rows.length > 1 ? 's' : ''} without price` : 'all items priced'}${s.subs ? ` · ${s.subs} as similar product` : ''}</small></div>`).join('') || '<p class="small">No prices from these shops yet.</p>'}</div>
    <div class="figs">
      <div><small>Cheapest split</small><b>${P.eur(pl.splitTotal)}</b><span>${pl.split.length} shop${pl.split.length === 1 ? '' : 's'}${pl.unknown ? `, ${pl.unknown} item${pl.unknown > 1 ? 's' : ''} unpriced` : ''}</span></div>
      ${bestOne ? `<div><small>Best single shop</small><b>${P.eur(bestOne.total)}</b><span>${esc(bestOne.store.name)} · you'd save ${P.eur(bestOne.total - pl.splitTotal)} by splitting</span></div>` : ''}
    </div>
    <h3>Cheapest: buy each item here</h3>
    ${pl.split.map(g => `<h4>${esc(D.storeName(g.storeId))} <small>${P.eur(g.total)}</small></h4><ul class="plain">${g.items.map(r => `<li><span>${r.qty} × ${esc(getProduct(r.code).name)}${subNote(r.best)}</span> <b>${P.eur(r.best.price * r.qty)}</b></li>`).join('')}</ul>`).join('')}
    ${pl.unknown ? `<p class="small">No price yet in ${esc(COUNTRIES[cc])}: ${pl.rows.filter(r => !r.best).map(r => esc(getProduct(r.code).name)).join(', ')}.</p>` : ''}
    <p class="small">Uses the latest price you recorded at each shop; prices from the last 90 days come first. A similar product is one from the same category; with known sizes its price is scaled to your item's size.</p></section>` : ''}
  <section><h2>Your usual basket</h2>
    ${basket.length ? `<p class="small">Products you've marked as bought, most frequent first.</p><ul class="chips add">${basket.map(b => `<li><button data-add="${esc(b.code)}">+ ${esc(getProduct(b.code).name)} <small>${b.times}×</small></button></li>`).join('')}</ul>
    <button id="addAll" class="btn ghost">Add all ${basket.length}</button>` : '<p class="small">Every time you save a price with “I bought it” ticked, the product joins your usual basket.</p>'}
  </section>`;

  document.getElementById('plCc')?.addEventListener('change', e => { set.listCountry = e.target.value; D.save(); viewList(); });
  document.getElementById('plSim')?.addEventListener('change', e => { set.listSimilar = e.target.checked; D.save(); viewList(); });
  main.querySelectorAll('[data-done]').forEach(c => c.onchange = () => { D.setListItem(c.dataset.done, { done: c.checked }); viewList(); });
  main.querySelectorAll('[data-q]').forEach(b => b.onclick = () => {
    const it = db().list.find(x => x.code === b.dataset.c); const q = it.qty + Number(b.dataset.q);
    D.setListItem(it.code, q <= 0 ? null : { qty: q }); viewList();
  });
  main.querySelectorAll('[data-add]').forEach(b => b.onclick = () => { D.setListItem(b.dataset.add, {}); viewList(); });
  document.getElementById('addAll')?.addEventListener('click', () => { basket.forEach(b => D.setListItem(b.code, {})); viewList(); });
  document.getElementById('clearDone')?.addEventListener('click', () => { db().list.filter(x => x.done).forEach(x => D.setListItem(x.code, null)); viewList(); });
  document.getElementById('addf').onsubmit = e => {
    e.preventDefault();
    const v = document.getElementById('addq').value.trim().toLowerCase();
    const p = Object.values(db().products).find(x => (x.name + (x.brand ? ' – ' + x.brand : '')).toLowerCase() === v)
      || Object.values(db().products).find(x => x.name.toLowerCase().includes(v));
    if (!v || !p) return toast('Not found — scan it first');
    D.setListItem(p.code, {}); viewList();
  };
}

// ---------- settings ----------
function viewSettings() {
  const s = db();
  main.innerHTML = `
  <section class="hero"><h1>Shops & settings</h1></section>
  <section><h2>Shops</h2>
    ${Object.entries(COUNTRIES).map(([cc, name]) => `<h3>${flag(cc)} ${esc(name)}${cc === HOME ? ' <small>home — deals, trends and shopping plan</small>' : ' <small>for comparison</small>'}</h3>
    <ul class="shops">${s.stores.filter(x => x.country === cc).map(x => `<li><input value="${esc(x.name)}" data-sid="${esc(x.id)}" aria-label="Shop name">
      <select data-cc="${esc(x.id)}" aria-label="Country of ${esc(x.name)}">${Object.keys(COUNTRIES).map(c => `<option value="${c}"${c === cc ? ' selected' : ''}>${flag(c)} ${c}</option>`).join('')}</select>
      <button class="x" data-rm="${esc(x.id)}" aria-label="Remove ${esc(x.name)}">✕</button></li>`).join('') || '<li class="small">No shops yet.</li>'}</ul>`).join('')}
    <h3>Add a shop</h3>
    <form id="ns" class="row"><input id="nsName" placeholder="e.g. Lidl Birkirkara or Aldi Süd München" aria-label="New shop name">${countrySelect('nsCc')}<button class="btn">Add shop</button></form>
    <p class="small">Tip: add separate entries for branches if their prices differ. Lidl in Germany is a separate shop from Lidl in Malta.</p></section>
  <section><h2>Receipt reading</h2>
    <p class="small">Receipts are read by Claude Sonnet 5.6 (Careful reading: Claude Opus 5.6) using your own Anthropic API key, at a few cents per receipt. The model is chosen by this app, not in the Claude Console.
    Create a key at <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">platform.claude.com</a> (top up some credit first).
    The key is stored only in this browser, is never included in backups, and is sent only to Anthropic. Anyone with your unlocked phone could use it, so set a low monthly spend limit in the Anthropic console.
    Careful reading needs your Anthropic organisation to keep data for 30 days (the standard setting).</p>
    <form id="keyf" class="row"><input id="apiKey" type="password" autocomplete="off" placeholder="${getKey() ? 'Key saved — paste a new one to replace' : 'sk-ant-…'}" aria-label="Anthropic API key"><button class="btn">Save key</button>${getKey() ? '<button type="button" id="keyDel" class="btn ghost">Remove</button>' : ''}</form></section>
  <section><h2>Alternatives</h2><label class="chk"><input type="checkbox" id="malta"${s.settings.maltaOnly ? ' checked' : ''}> Only suggest products listed as sold in Malta</label>
    <p class="small">Open Food Facts has fewer Maltese entries, so this may show fewer results.</p></section>
  <section><h2>Backup</h2><p class="small">Your data is stored only on this phone. Export a backup regularly, or to move it to another device. On iPhone choose “Save to Files” (iCloud Drive keeps it safe even if you lose the phone).</p>
    <p class="small">${db().settings.lastBackup ? `Last backup: ${new Date(db().settings.lastBackup).toLocaleDateString()}` : 'No backup made yet.'}</p>
    <div class="row"><button id="exp" class="btn">Export backup</button><label class="btn ghost file">Import backup<input type="file" id="imp" accept="application/json,.json"></label></div></section>
  <section><h2>About the data</h2><p class="small">Product data and ingredients come from <a href="https://world.openfoodfacts.org" target="_blank" rel="noopener">Open Food Facts</a> (open database, ODbL). The health score is this app's own transparent approximation of Yuka's method (60 % Nutri-Score, 30 % additives, 10 % organic) — it is not Yuka's official score.</p>
    <button id="wipe" class="btn danger">Delete all my data</button></section>`;
  main.querySelectorAll('[data-sid]').forEach(i => i.onchange = () => { if (i.value.trim()) D.renameStore(i.dataset.sid, i.value.trim()); });
  main.querySelectorAll('[data-cc]').forEach(c => c.onchange = () => { D.setStoreCountry(c.dataset.cc, c.value); viewSettings(); });
  main.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => {
    const used = s.prices.filter(p => p.storeId === b.dataset.rm).length;
    if (used && !confirm(`This shop has ${used} recorded prices. They will show as “Unknown shop”. Remove anyway?`)) return;
    D.removeStore(b.dataset.rm); viewSettings();
  });
  document.getElementById('ns').onsubmit = e => { e.preventDefault(); const n = document.getElementById('nsName').value.trim(); if (n) { D.addStore(n, document.getElementById('nsCc').value); viewSettings(); } };
  document.getElementById('keyf').onsubmit = e => {
    e.preventDefault();
    const k = document.getElementById('apiKey').value.trim();
    if (!/^sk-ant-/.test(k)) return toast('That does not look like an Anthropic API key (sk-ant-…)');
    setKey(k); toast('API key saved on this phone'); viewSettings();
  };
  document.getElementById('keyDel')?.addEventListener('click', () => { setKey(''); toast('API key removed'); viewSettings(); });
  document.getElementById('malta').onchange = e => { s.settings.maltaOnly = e.target.checked; D.save(); };
  document.getElementById('exp').onclick = () => exportBackup().then(ok => ok && viewSettings());
  document.getElementById('imp').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { D.replaceAll(JSON.parse(await f.text())); toast('Backup restored'); viewSettings(); }
    catch (err) { toast(err.message); }
  };
  document.getElementById('wipe').onclick = () => {
    if (confirm('Delete all products, prices and lists from this phone? Export a backup first if unsure.')) { localStorage.clear(); location.hash = '#/scan'; location.reload(); }
  };
}

// Ask the browser to keep this app's data even when the phone runs low on space.
navigator.storage?.persist?.().catch(() => {});
RV.setUi({ esc, img, badge, toast, go, storeOptions, countrySelect, getProduct });
FV.setUi({ esc, img, toast, go, storeOptions, countrySelect, getProduct });
route();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
