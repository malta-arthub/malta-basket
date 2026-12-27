// Receipt screens: photograph a receipt → check the lines → pair them with products by scanning
// at home. Pairings are remembered per chain (by article number), so later receipts fill in by themselves.
import * as D from './db.js';
import * as R from './receipts.js';
import { lookup } from './off.js';
import { eur } from './prices.js';
import { startScanner, stopScanner } from './scanner.js';
import { bargain } from './alerts.js';

const { db, COUNTRIES, HOME, flag } = D;
let ui; // helpers handed over by app.js (esc, img, badge, toast, go, storeOptions, countrySelect, getProduct)
let draft = null; // a receipt that has been read but not saved yet
let parts = [];   // photos / PDFs chosen for the next receipt, before they are sent: { file, kind, rot, url }
export const setUi = u => { ui = u; };

const fileDate = f => { const d = new Date(f.lastModified || Date.now()); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const pending = r => r.lines.filter(l => l.status === 'pending');

// ---------- list + new receipt ----------
export function viewReceipts(main) {
  const { esc } = ui;
  const list = db().receipts;
  const hasKey = !!R.getKey();
  main.innerHTML = `
  <section class="hero"><h1>Receipts</h1>
    <p>Photograph a till receipt: all its prices are read at once. Then scan the products at home to link each line — the app remembers them, so next time most lines fill in by themselves.</p>
    ${hasKey ? `${pickers()}
      <p class="small">Tip: for the best result, crop the photo to just the receipt in the Photos app first (Edit → crop), then choose it here. Long receipts can be added as several photos; e-receipts as screenshot or PDF.</p>
      <p class="small">The pictures are sent to Anthropic's Claude to be read (costs a few cents on your API account) and are not stored in the app.</p>`
    : `<p class="warn">To read receipts, add your Anthropic API key in <a href="#/settings">Shops & settings</a>.</p>`}
  </section>
  <section><h2>Your receipts</h2>
    ${list.length ? `<ul class="cards">${list.map(r => {
      const open = pending(r).length;
      return `<li><a class="card" href="#/r/${esc(r.id)}"><span class="thumb rc">🧾</span><span class="meta"><b>${esc(D.storeLabel(r.storeId))}</b>
        <small>${esc(r.date)} · ${r.lines.length} lines${r.total ? ` · ${eur(r.total)}` : ''}</small>
        <small class="${open ? 'todo' : 'up'}">${open ? `${open} to pair` : 'all lines linked'}</small></span></a></li>`;
    }).join('')}</ul>` : '<p class="small">No receipts yet.</p>'}
  </section>`;
  wirePickers(main);
}

// Two ways in: the camera, or pictures/PDFs already on the phone (e.g. cropped in Photos first).
const pickers = (more = false) => `<div class="pickers">
  <label class="btn ${more ? 'ghost' : 'big'} file">📷 ${more ? 'Add a photo' : 'Take a photo'}<input type="file" class="rcIn" accept="image/*" capture="environment"></label>
  <label class="btn ${more ? '' : 'big '}ghost file">🖼️ ${more ? 'Add from photos or files' : 'Choose photos, screenshots or PDF'}<input type="file" class="rcIn" accept="image/*,application/pdf" multiple></label></div>`;
function wirePickers(main) {
  main.querySelectorAll('.rcIn').forEach(i => i.onchange = () => {
    for (const file of i.files) {
      const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      if (!pdf && !file.type.startsWith('image/')) continue;
      parts.push({ file, kind: pdf ? 'pdf' : 'image', rot: 0, url: pdf ? null : URL.createObjectURL(file) });
    }
    i.value = '';
    if (parts.length) viewPrepare(main);
  });
}

// ---------- prepare the pictures before they are sent ----------
function viewPrepare(main) {
  const { esc, toast } = ui;
  const mb = parts.reduce((a, p) => a + p.file.size, 0) / 1048576;
  main.innerHTML = `
  <section class="hero"><h1>Prepare the receipt</h1>
    <p>${parts.length === 1 ? 'Check the picture: turn it upright if needed.' : `${parts.length} parts of one receipt, top to bottom. Turn them upright and put them in order.`}</p>
    <ol class="parts">${parts.map((p, i) => `<li>
      <div class="pimg">${p.kind === 'pdf' ? `<span class="pdf">📄<small>${esc(p.file.name)}</small></span>` : `<img src="${p.url}" alt="Part ${i + 1}" style="transform:rotate(${p.rot * 90}deg)">`}</div>
      <div class="ptools"><b>Part ${i + 1}</b>
        ${p.kind === 'image' ? `<button class="btn ghost sm" data-rot="${i}" aria-label="Turn part ${i + 1} clockwise">↻ Turn</button>` : ''}
        ${i > 0 ? `<button class="btn ghost sm" data-up="${i}" aria-label="Move part ${i + 1} up">↑ Up</button>` : ''}
        <button class="btn ghost sm" data-del="${i}" aria-label="Remove part ${i + 1}">✕ Remove</button></div></li>`).join('')}</ol>
    ${pickers(true)}
    <label class="chk"><input type="checkbox" id="rcCareful"${R.getMode() === 'careful' ? ' checked' : ''}> Careful reading (Opus) — slower and pricier, for faded or crumpled receipts</label>
    <button id="rcGo" class="btn big go">Read receipt${parts.length > 1 ? ` (${parts.length} parts)` : ''}</button>
    <button id="rcCancel" class="btn ghost">Cancel</button>
    ${mb > 25 ? '<p class="warn">These files are very large. Use fewer or smaller files (PDFs over 25 MB are refused).</p>' : ''}
    <p class="small">Several parts only for one long receipt — for another receipt, read this one first.</p>
  </section>`;
  wirePickers(main);
  main.querySelectorAll('[data-rot]').forEach(b => b.onclick = () => { parts[b.dataset.rot].rot = (parts[b.dataset.rot].rot + 1) % 4; viewPrepare(main); });
  main.querySelectorAll('[data-up]').forEach(b => b.onclick = () => { const i = +b.dataset.up; [parts[i - 1], parts[i]] = [parts[i], parts[i - 1]]; viewPrepare(main); });
  main.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    const [p] = parts.splice(+b.dataset.del, 1); if (p.url) URL.revokeObjectURL(p.url);
    parts.length ? viewPrepare(main) : viewReceipts(main);
  });
  document.getElementById('rcCancel').onclick = () => { clearParts(); viewReceipts(main); };
  document.getElementById('rcCareful').onchange = e => R.setMode(e.target.checked ? 'careful' : 'fast');
  document.getElementById('rcGo').onclick = () => { if (mb > 25) toast('Too large — remove a file first'); else readParts(main); };
}
const clearParts = () => { parts.forEach(p => p.url && URL.revokeObjectURL(p.url)); parts = []; };

async function readParts(main) {
  const { esc } = ui;
  main.innerHTML = `<section class="hero"><h1>Reading receipt…</h1>
    <p class="loading" id="rdState">Sending the picture${parts.length > 1 ? 's' : ''}…</p>
    <p class="rdcount"><b id="rdLines">0</b> lines read · <span id="rdTime">0:00</span></p>
    <p class="small">Keep the app open and the screen on until it's done — switching apps or locking the phone stops the reading.</p></section>`;
  const t0 = Date.now(), $ = id => document.getElementById(id);
  const tick = setInterval(() => { const s = Math.round((Date.now() - t0) / 1000); if ($('rdTime')) $('rdTime').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }, 1000);
  let lock = null;
  try { lock = await navigator.wakeLock?.request('screen'); } catch { /* not supported or refused */ }
  try {
    const payload = [];
    for (const p of parts) payload.push(p.kind === 'pdf' ? { kind: 'pdf', data: await R.fileToBase64(p.file) } : { kind: 'image', data: await R.photoToJpeg(p.file, undefined, 0.85, p.rot) });
    $('rdState').textContent = 'Claude is reading the receipt…';
    const data = await R.readReceipt(payload, n => { if ($('rdLines')) $('rdLines').textContent = n; if (n && $('rdState')) $('rdState').textContent = 'Reading the lines…'; });
    const lines = R.toLines(data);
    if (!lines.length) throw new Error('No products were found. Try a sharper, flatter photo, cropped to the receipt.');
    const date = /^\d{4}-\d{2}-\d{2}$/.test(data.date || '') && data.date <= D.today() ? data.date : fileDate(parts[0].file);
    draft = { data, lines, date };
    clearParts();
    viewReview(main);
  } catch (e) {
    main.innerHTML = `<section class="hero"><h1>Could not read the receipt</h1><p class="warn">${esc(e.message || e)}</p>
      <button id="rcAgain" class="btn">Back to the pictures</button> <a class="btn ghost" href="#/receipts">Start over</a></section>`;
    document.getElementById('rcAgain').onclick = () => viewPrepare(main);
  } finally {
    clearInterval(tick);
    lock?.release().catch(() => {});
  }
}

// ---------- check what was read, then save ----------
function viewReview(main) {
  const { esc, storeOptions, countrySelect, toast, go } = ui;
  const { data, lines, date } = draft;
  const ck = R.chainKey(data.chain);
  const shop = db().stores.find(s => ck && (R.chainKey(s.name).startsWith(ck) || ck.startsWith(R.chainKey(s.name))));
  const known = l => D.getAlias(ck || R.chainKey(shop?.name), R.lineKey(l));
  const sum = lines.reduce((a, l) => a + l.total, 0);
  main.innerHTML = `
  <section class="hero"><h1>Check the receipt</h1>
    <p>${lines.length} products read${data.total ? ` · receipt total ${eur(data.total)}, lines add up to ${eur(sum)}` : ` · ${eur(sum)}`}. Correct any price that looks wrong, untick lines you don't want, then save.</p>
    <div class="grid2">
      <label>Shop<select id="rvStore">${storeOptions(shop?.id)}<option value="__new"${shop ? '' : ' selected'}>+ New shop…</option></select></label>
      <label>Date<input id="rvDate" type="date" value="${esc(date)}" max="${D.today()}"></label>
    </div>
    <div id="rvNew" class="newshop"${shop ? ' hidden' : ''}>
      <label>New shop<input id="rvName" value="${esc([data.chain, data.branch].filter(Boolean).join(' '))}"></label>
      <label>Country${countrySelect('rvCc', COUNTRIES[data.country] ? data.country : HOME)}</label>
    </div>
    ${db().receipts.some(r => r.date === date && r.chain === ck && Math.abs(r.lines.reduce((a, l) => a + l.total, 0) - sum) < 0.05)
      ? '<p class="warn">You already saved a receipt from this shop with the same date and amount. Saving it again would count its prices twice.</p>' : ''}
    ${data.total && Math.abs(data.total - sum) > 0.05 ? '<p class="warn">The lines don\'t add up to the receipt total — a line may be missing or misread. Compare with the paper receipt.</p>' : ''}
  </section>
  <section><table class="rv"><tbody>${lines.map(l => `<tr>
    <td><input type="checkbox" data-inc="${l.id}" checked aria-label="Include ${esc(l.name)}"></td>
    <td><b>${esc(l.name)}</b><small>${esc(l.text)}${l.article ? ` · art. ${esc(l.article)}` : ''}${l.weightKg ? ` · ${l.weightKg} kg` : ''}${l.household ? ' · household' : ''}${known(l) ? ' · <span class="up">known ✓</span>' : ''}</small></td>
    <td class="num">${l.qty > 1 ? `${l.qty} × ` : ''}<input data-price="${l.id}" inputmode="decimal" value="${l.price.toFixed(2)}" aria-label="Price of ${esc(l.name)}">${l.weightKg ? '<small>€/kg</small>' : ''}${l.offer ? '<small class="up">offer</small>' : ''}</td>
  </tr>`).join('')}</tbody></table>
  <button id="rvSave" class="btn big">Save receipt</button>
  <p class="small">Reading this receipt cost about US$${data.costUsd.toFixed(3)} on your Anthropic account.</p></section>`;
  const sel = document.getElementById('rvStore');
  sel.onchange = () => { document.getElementById('rvNew').hidden = sel.value !== '__new'; };
  document.getElementById('rvSave').onclick = () => {
    let storeId = sel.value;
    if (storeId === '__new') {
      const name = document.getElementById('rvName').value.trim();
      if (!name) return toast('Give the shop a name');
      storeId = D.addStore(name, document.getElementById('rvCc').value).id;
    }
    const keep = lines.filter(l => main.querySelector(`[data-inc="${l.id}"]`).checked).map(l => {
      const v = parseFloat(main.querySelector(`[data-price="${l.id}"]`).value.replace(',', '.'));
      return v > 0 ? { ...l, price: Math.round(v * 100) / 100 } : l;
    });
    const rec = D.addReceipt({
      storeId, chain: ck || R.chainKey(D.storeName(storeId)), date: document.getElementById('rvDate').value || date,
      total: data.total, costUsd: data.costUsd, lines: keep,
    });
    // lines seen before at this chain are linked straight away
    let auto = 0;
    for (const l of rec.lines) {
      const code = D.getAlias(rec.chain, R.lineKey(l));
      if (code && ui.getProduct(code)) { link(rec, l, ui.getProduct(code), false); auto++; }
    }
    D.save();
    draft = null;
    const deals = rec.lines.filter(l => l.bargain).length;
    toast((auto ? `${auto} line${auto > 1 ? 's' : ''} recognised automatically` : 'Receipt saved') + (deals ? ` · 🔥 ${deals} bargain${deals > 1 ? 's' : ''}` : ''));
    go('#/r/' + rec.id);
  };
}

// Record a receipt line as a price of this product, and remember the pairing for this chain.
function link(rec, line, product, remember = true) {
  if (!db().products[product.code]) D.upsertProduct({ ...product, savedAt: Date.now() });
  if (remember) D.setAlias(rec.chain, R.lineKey(line), product.code);
  const e = D.addPrice({ code: product.code, storeId: rec.storeId, price: line.price, date: rec.date, offer: line.offer, bought: true, note: 'receipt', receiptId: rec.id });
  const b = bargain(product.code, e);
  Object.assign(line, { code: product.code, status: 'linked', bargain: b.hits.length ? b.hits.map(h => `${h.icon} ${h.text}`) : undefined });
  if (remember === true && b.hits.length) ui.toast(`🔥 Bargain: ${product.name} — ${b.hits[0].text}`);
  D.save();
}

// A product without a barcode (bakery, loose fruit): it gets its own entry, keyed by the receipt line.
function receiptProduct(rec, l) {
  const size = String(l.size || '').replace(',', '.').match(/([\d.]+)\s*(kg|g|ml|cl|l)\b/i);
  return {
    code: `r:${rec.chain}:${R.lineKey(l)}`, name: l.name, brand: '', categoryText: l.category,
    quantity: l.weightKg ? 'sold per kg' : (l.size || ''),
    qtyValue: l.weightKg ? 1 : size ? parseFloat(size[1]) : null, qtyUnit: l.weightKg ? 'kg' : size ? size[2].toLowerCase() : null,
    additives: [], labels: [], categories: [], source: 'receipt',
  };
}

// ---------- give a product saved without barcode its real barcode ----------
export const barcodeBox = (title = '') => `<div class="pickbox bcbox">${title ? `<p>${title}</p>` : ''}
  <div id="bcReader" class="reader"><button id="bcScan" class="btn big">📷 Scan its barcode</button></div>
  <form id="bcForm" class="row"><input id="bcCode" inputmode="numeric" placeholder="…or type the barcode" aria-label="Barcode number" autocomplete="off"><button class="btn">Add</button></form></div>`;

// Wire the box: the camera starts at once when autostart is set (the tap that opened it allows it).
export function wireBarcodeBox(oldCode, done, autostart = false) {
  const { toast } = ui;
  const use = async code => {
    document.getElementById('bcReader').innerHTML = '<p class="loading">Looking up the product…</p>';
    let p = ui.getProduct(code);
    if (!p) { try { p = await lookup(code); } catch { p = null; } }
    const old = ui.getProduct(oldCode);
    D.mergeProduct(oldCode, p || { ...old, code, source: 'manual' });
    toast(p ? `Barcode added: ${p.name}` : 'Barcode added');
    done(code);
  };
  const start = async () => {
    try { await startScanner('bcReader', use); }
    catch (e) { toast('Camera not available: ' + (e.message || e)); }
  };
  document.getElementById('bcScan').onclick = start;
  document.getElementById('bcForm').onsubmit = e => {
    e.preventDefault();
    const c = document.getElementById('bcCode').value.replace(/\D/g, '');
    if (c.length >= 6) { stopScanner(); use(c); } else toast('Barcodes have 8 or 13 digits');
  };
  if (autostart) start();
}

// ---------- one receipt: pair lines by scanning ----------
const noBarcode = l => l.status === 'linked' && String(l.code).startsWith('r:');

// Undo a link: take its price off again and forget the learned pairing.
function unlink(rec, l) {
  const s = db();
  const i = s.prices.findIndex(p => p.receiptId === rec.id && p.code === l.code);
  if (i >= 0) s.prices.splice(i, 1);
  if (D.getAlias(rec.chain, R.lineKey(l)) === l.code) D.removeAlias(rec.chain, R.lineKey(l));
  if (String(l.code).startsWith('r:') && !s.prices.some(p => p.code === l.code)) delete s.products[l.code];
  Object.assign(l, { code: null, status: 'pending' });
  D.save();
}

export function viewReceipt(main, id) {
  const { esc, img, go, toast } = ui;
  const rec = D.getReceipt(id);
  if (!rec) return go('#/receipts');
  const open = pending(rec), done = rec.lines.filter(l => l.status === 'linked');
  const nb = done.filter(noBarcode).length;
  const canScan = open.length > 0 || nb > 0;
  main.innerHTML = `
  <section class="hero"><h1>${esc(D.storeLabel(rec.storeId))}</h1>
    <p>${esc(rec.date)} · ${rec.lines.length} lines${rec.total ? ` · ${eur(rec.total)}` : ''}</p>
    <div class="progress" role="img" aria-label="${done.length} of ${rec.lines.length} lines linked"><i style="width:${rec.lines.length ? done.length / rec.lines.length * 100 : 0}%"></i></div>
    <p class="small">${done.length - nb} linked to a barcode · ${nb} without barcode · ${open.length} to pair · ${rec.lines.length - done.length - open.length} skipped</p>
    ${canScan ? `<ol class="howto"><li>Take a product from your shopping and tap <b>Scan</b>.</li><li>Scan the barcode on its pack.</li><li>Tap the receipt line it belongs to. Done — and next time this line is recognised automatically.</li></ol>
      <div id="reader" class="reader"><button id="rcScan" class="btn big">Scan a product from this receipt</button></div>
      <form id="rcManual" class="row"><input id="rcCode" inputmode="numeric" placeholder="…or type the barcode" aria-label="Barcode number" autocomplete="off"><button class="btn">Find</button></form>
      <div id="pick"></div>` : '<p>All lines are linked to a barcode. 🎉</p>'}
  </section>
  ${open.length ? `<section><h2>To pair</h2><ul class="rlines">${open.map(l => `<li><div><b>${esc(l.name)}</b><small>${esc(l.text)} · ${l.qty > 1 ? l.qty + ' × ' : ''}${eur(l.price)}${l.weightKg ? '/kg' : ''}</small></div>
    <span><button class="btn ghost sm" data-nobc="${l.id}">Has no barcode</button><button class="x" data-skip="${l.id}" aria-label="Skip ${esc(l.name)}">✕</button></span></li>`).join('')}</ul>
    <p class="small">Use “Has no barcode” only for bakery items and loose fruit or vegetables: they are saved under the receipt name. ✕ skips a line (e.g. not food).</p></section>` : ''}
  ${done.length ? `<section><h2>Linked</h2>${nb ? '<p class="small">Tap an item marked “no barcode yet” to scan its barcode.</p>' : ''}<ul class="cards">${done.map(l => {
    const p = ui.getProduct(l.code);
    return p ? `<li class="linked"><a class="card" href="#/p/${encodeURIComponent(p.code)}"${noBarcode(l) ? ` data-addbc="${l.id}"` : ''}><span class="thumb">${img(p.image)}</span><span class="meta"><b>${esc(p.name)}</b><small>${esc(l.text)}${noBarcode(l) ? ' · <span class="todo">no barcode yet — tap to scan</span>' : ''}</small><small class="best">${l.qty > 1 ? l.qty + ' × ' : ''}<strong>${eur(l.price)}</strong>${l.weightKg ? '/kg' : ''}${l.offer ? ' · offer' : ''}</small>${l.bargain ? `<small class="wtag hit">${l.bargain.map(esc).join('<br>')}</small>` : ''}</span></a>
      <button class="btn ghost sm" data-undo="${l.id}" aria-label="Undo link of ${esc(l.text)}">Undo</button></li>` : '';
  }).join('')}</ul></section>` : ''}
  <section><button id="rcDel" class="btn danger">Delete this receipt and its prices</button></section>`;

  main.querySelectorAll('[data-nobc]').forEach(b => b.onclick = () => {
    const l = rec.lines.find(x => x.id === b.dataset.nobc);
    link(rec, l, receiptProduct(rec, l)); viewReceipt(main, id);
  });
  main.querySelectorAll('[data-skip]').forEach(b => b.onclick = () => {
    rec.lines.find(x => x.id === b.dataset.skip).status = 'skipped'; D.save(); viewReceipt(main, id);
  });
  main.querySelectorAll('[data-addbc]').forEach(a => a.onclick = e => {
    e.preventDefault();
    const l = rec.lines.find(x => x.id === a.dataset.addbc);
    stopScanner();
    const li = a.closest('li');
    li.insertAdjacentHTML('afterend', `<li class="bcslot">${barcodeBox(`Barcode for <b>${esc(l.text)}</b>`)}</li>`);
    main.querySelectorAll('[data-addbc]').forEach(x => x.style.pointerEvents = 'none');
    wireBarcodeBox(l.code, () => viewReceipt(main, id), true);
    li.nextElementSibling.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  main.querySelectorAll('[data-undo]').forEach(b => b.onclick = () => {
    unlink(rec, rec.lines.find(x => x.id === b.dataset.undo)); toast('Link undone'); viewReceipt(main, id);
  });
  document.getElementById('rcDel').onclick = () => {
    if (confirm('Delete this receipt and the prices it added?')) { D.deleteReceipt(id); go('#/receipts'); }
  };
  document.getElementById('rcManual')?.addEventListener('submit', e => {
    e.preventDefault();
    const c = document.getElementById('rcCode').value.replace(/\D/g, '');
    if (c.length >= 6) onScan(main, rec, c); else toast('Barcodes have 8 or 13 digits');
  });
  document.getElementById('rcScan')?.addEventListener('click', async () => {
    try { await startScanner('reader', code => onScan(main, rec, code)); }
    catch (e) { toast('Camera not available: ' + (e.message || e)); }
  });
}

// After scanning: suggest the receipt lines that fit this product best — open lines first,
// then lines saved without a barcode, which this scan can give their barcode.
async function onScan(main, rec, code) {
  const { esc, img, toast } = ui;
  const pick = document.getElementById('pick');
  if (rec.lines.some(l => l.code === code)) { toast('This product is already linked on this receipt'); return; }
  document.getElementById('reader').innerHTML = '<p class="loading">Looking up the product…</p>';
  let p = ui.getProduct(code);
  if (!p) { try { p = await lookup(code); } catch { p = null; } }
  const rank = list => list.map(l => ({ l, s: p ? R.fit(p, l) : 0 })).sort((a, b) => b.s - a.s);
  const open = rank(pending(rec)), nb = rank(rec.lines.filter(noBarcode));
  const top = [...open, ...nb].sort((a, b) => b.s - a.s)[0];
  const row = ({ l, s }) => `<li><button data-line="${l.id}" class="${top && l === top.l && s > 0 ? 'best-guess' : ''}"><b>${esc(l.text)}</b><small>${esc(l.name)} · ${eur(l.price)}${l.weightKg ? '/kg' : ''}${top && l === top.l && s > 0 ? ' · best match' : ''}</small></button></li>`;
  document.getElementById('reader').innerHTML = `<button id="rcScan2" class="btn big">Scan the next product</button>`;
  document.getElementById('rcScan2').onclick = () => { viewReceipt(main, rec.id); document.getElementById('rcScan')?.click(); };
  pick.innerHTML = `<div class="pickbox">
    <div class="phead sm"><span class="thumb">${img(p?.image)}</span><div><b>${esc(p ? p.name : 'Unknown barcode ' + code)}</b><small>${esc(p ? [p.brand, p.quantity].filter(Boolean).join(' · ') : 'Not in Open Food Facts — it will keep the receipt name')}</small></div></div>
    <p>Which receipt line is it?</p>
    ${open.length ? `<ul class="rlines choose">${open.map(row).join('')}</ul>` : ''}
    ${nb.length ? `<p class="sub">Or one you saved without barcode:</p><ul class="rlines choose">${nb.map(row).join('')}</ul>` : ''}
    <button id="notHere" class="btn ghost">Not on this receipt</button></div>`;
  pick.scrollIntoView({ behavior: 'smooth', block: 'start' });
  pick.querySelectorAll('[data-line]').forEach(b => b.onclick = () => {
    const l = rec.lines.find(x => x.id === b.dataset.line);
    if (noBarcode(l)) {
      const old = ui.getProduct(l.code);
      D.mergeProduct(l.code, p || { ...old, code, source: 'manual' });
      toast(`Barcode added to ${l.text}`);
    } else {
      link(rec, l, p || { ...receiptProduct(rec, l), code, source: 'manual' });
      toast(`Linked: ${l.text}`);
    }
    viewReceipt(main, rec.id);
  });
  document.getElementById('notHere').onclick = () => viewReceipt(main, rec.id);
}

export { stopScanner };
