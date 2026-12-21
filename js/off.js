// Open Food Facts: the free, open product database (the same kind of data Yuka uses).
// https://world.openfoodfacts.org — no key needed. Data licence: ODbL.
const BASE = 'https://world.openfoodfacts.org';
const FIELDS = [
  'code', 'product_name', 'product_name_en', 'generic_name', 'brands', 'quantity', 'product_quantity',
  'product_quantity_unit', 'image_front_small_url', 'image_front_url', 'nutriscore_grade', 'nutriscore_score',
  'nova_group', 'additives_tags', 'labels_tags', 'categories_hierarchy', 'compared_to_category', 'categories',
  'ingredients_text_en', 'ingredients_text', 'allergens_tags', 'countries_tags', 'ecoscore_grade',
  'nutriments',
].join(',');

async function getJSON(url) {
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`Open Food Facts answered ${r.status}`);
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
      sugars: n.sugars_100g, salt: n.salt_100g, fat: n['saturated-fat_100g'], energy: n['energy-kcal_100g'],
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

// Products of the same category, for alternatives. Tries the most specific category first,
// then broader ones until enough results are found.
export async function similar(product, { maltaOnly = false } = {}) {
  const cats = [product.category, ...[...(product.categories || [])].reverse()]
    .filter((c, i, a) => c && a.indexOf(c) === i).slice(0, 3);
  const seen = new Map();
  for (const cat of cats) {
    const q = new URLSearchParams({ categories_tags: cat, fields: FIELDS, page_size: '40', sort_by: 'popularity_key' });
    if (maltaOnly) q.set('countries_tags', 'en:malta');
    const data = await getJSON(`${BASE}/api/v2/search?${q}`);
    for (const p of data.products || []) {
      if (p.code && p.code !== product.code && !seen.has(p.code)) seen.set(p.code, normalize(p));
    }
    if (seen.size >= 12) break;
  }
  return [...seen.values()];
}
