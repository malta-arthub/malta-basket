// Open Food Facts: the free, open product database (the same kind of data Yuka uses).
// https://world.openfoodfacts.org — no key needed. Data licence: ODbL.
const BASE = 'https://world.openfoodfacts.org';
const FIELDS = [
  'code', 'product_name', 'product_name_en', 'generic_name', 'brands', 'quantity', 'product_quantity',
  'product_quantity_unit', 'image_front_small_url', 'image_front_url', 'nutriscore_grade', 'nutriscore_score',
  'nova_group', 'additives_tags', 'labels_tags', 'categories_hierarchy', 'compared_to_category', 'categories',
  'ingredients_text_en', 'ingredients_text', 'allergens_tags', 'countries_tags', 'ecoscore_grade',
  'nutriments', 'nutrition_data_per',
].join(',');

const num = v => (v === '' || v == null || isNaN(Number(v))) ? null : Number(v);

async function getJSON(url) {
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`Open Food Facts answered ${r.status}`);
  if (!(r.headers.get('content-type') || '').includes('json')) throw new Error('Open Food Facts is busy right now, try again in a minute');
  return r.json();
}

// Turn an Open Food Facts record into the compact shape this app stores.
export function normalize(p) {
  const qty = Number(p.product_quantity);
  const unit = String(p.product_quantity_unit || '').toLowerCase();
  const n = p.nutriments || {};
  const cats = p.categories_hierarchy || [];
  return {
    code: String(p.code),
    name: p.product_name_en || p.product_name || p.generic_name || 'Unnamed product',
    brand: (p.brands || '').split(',')[0].trim(),
    quantity: p.quantity || '',
    qtyValue: qty > 0 ? qty : null,
    qtyUnit: qty > 0 ? (unit || 'g') : null,
    image: p.image_front_small_url || p.image_front_url || '',
    nutriscore: /^[a-e]$/.test(p.nutriscore_grade || '') ? p.nutriscore_grade : null,
    nutriscoreScore: typeof p.nutriscore_score === 'number' ? p.nutriscore_score : null,
    nova: p.nova_group ? Number(p.nova_group) : null,
    additives: p.additives_tags || [],
    labels: p.labels_tags || [],
    category: p.compared_to_category || cats[cats.length - 1] || null,
    categories: cats,
    categoryText: (p.categories || '').split(',').map(s => s.trim()).filter(Boolean).pop() || '',
    ingredients: p.ingredients_text_en || p.ingredients_text || '',
    allergens: (p.allergens_tags || []).map(a => a.replace(/^\w\w:/, '')),
    inMalta: (p.countries_tags || []).includes('en:malta'),
    nutrients: {
      v: 2, // version: 2 = full set of nutrition facts per 100 g / 100 ml
      energy: num(n['energy-kcal_100g']) ?? (num(n['energy-kj_100g']) != null ? Math.round(n['energy-kj_100g'] / 4.184) : null),
      fatTotal: num(n.fat_100g), fat: num(n['saturated-fat_100g']), carbs: num(n.carbohydrates_100g), sugars: num(n.sugars_100g),
      fiber: num(n.fiber_100g), protein: num(n.proteins_100g), salt: num(n.salt_100g),
      fruitVeg: num(n['fruits-vegetables-nuts-estimate-from-ingredients_100g']) ?? num(n['fruits-vegetables-nuts_100g']),
      per: /ml/.test(p.nutrition_data_per || '') ? '100 ml' : null,
    },
    source: 'off',
    fetchedAt: Date.now(),
  };
}

export async function lookup(code) {
  const data = await getJSON(`${BASE}/api/v2/product/${encodeURIComponent(code)}.json?fields=${FIELDS}`);
  if (data.status !== 1 || !data.product) return null;
  return normalize({ ...data.product, code: data.product.code || code });
}

// Products of the same kind, for alternatives. Open Food Facts data is crowd-sourced and some
// products carry wrong categories, so a result must share most of this product's category path.
const searchCache = new Map();

async function searchCategory(cat, maltaOnly) {
  const key = cat + maltaOnly;
  if (searchCache.has(key)) return searchCache.get(key);
  const q = new URLSearchParams({
    action: 'process', json: '1', page_size: '60', sort_by: 'unique_scans_n', fields: FIELDS,
    tagtype_0: 'categories', tag_contains_0: 'contains', tag_0: cat,
  });
  if (maltaOnly) q.set('tagtype_1', 'countries'), q.set('tag_contains_1', 'contains'), q.set('tag_1', 'en:malta');
  const data = await getJSON(`${BASE}/cgi/search.pl?${q}`);
  searchCache.set(key, data.products || []);
  return data.products || [];
}

export function categoryMatch(product, other) {
  const mine = product.categories || [];
  if (!mine.length) return 0;
  const theirs = new Set(other.categories_hierarchy || other.categories || []);
  return mine.filter(c => theirs.has(c)).length / mine.length;
}

export async function similar(product, { maltaOnly = false } = {}) {
  const cats = [product.category, ...[...(product.categories || [])].reverse()]
    .filter((c, i, a) => c && a.indexOf(c) === i).slice(0, 2);
  const need = (product.categories || []).length >= 3 ? 0.6 : 1;
  const myBrand = (product.brand || '').toLowerCase();
  const seen = new Map();
  for (const [i, cat] of cats.entries()) {
    let list;
    try { list = await searchCategory(cat, maltaOnly); }
    catch (e) {
      if (i > 0 && seen.size) break; // keep what we found
      throw new Error(/50[23]|busy/.test(e.message) ? 'Open Food Facts limits searches to a few per minute — try again shortly' : e.message);
    }
    for (const p of list) {
      if (!p.code || p.code === product.code || seen.has(p.code)) continue;
      if (categoryMatch(product, p) < need) continue;
      // alternatives means other brands, not the same product in another pack size
      if (myBrand && (p.brands || '').split(',')[0].trim().toLowerCase() === myBrand) continue;
      seen.set(p.code, normalize(p));
    }
    if (seen.size >= 12) break;
  }
  return [...seen.values()];
}
