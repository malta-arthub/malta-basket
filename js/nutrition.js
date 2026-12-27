// The score's breakdown, in the style of Yuka: what counts against a product (negatives) and in its
// favour (positives), each per 100 g / 100 ml with a 4-step traffic light. Thresholds follow the
// Nutri-Score's own point steps; drinks have stricter limits for energy and sugar.
import { additiveRisk } from './score.js';

// [limit for 'very good', 'good', 'moderate'] — above the last is 'high'.
const NEG = {
  energy: { name: 'Calories', unit: 'kcal', icon: '🔥', food: [160, 360, 560], drink: [14, 36, 72],
    words: ['Low in calories', 'Few calories', 'Somewhat caloric', 'Too caloric'] },
  sugars: { name: 'Sugar', unit: 'g', icon: '🍬', food: [4.5, 9, 18], drink: [1.5, 3, 7],
    words: ['Low in sugar', 'Little sugar', 'Some sugar', 'Too sweet'] },
  fat: { name: 'Saturated fat', unit: 'g', icon: '🧈', food: [2, 4, 7], drink: [2, 4, 7],
    words: ['Low in sat. fat', 'Little sat. fat', 'Some sat. fat', 'Too fatty'] },
  salt: { name: 'Salt', unit: 'g', icon: '🧂', food: [0.46, 0.92, 1.62], drink: [0.46, 0.92, 1.62],
    words: ['Low in salt', 'Little salt', 'Some salt', 'Too salty'] },
};
// [limit for 'good', 'excellent'] — below the first it isn't listed as a positive.
const POS = {
  protein: { name: 'Protein', unit: 'g', icon: '🐟', at: [4.8, 8], words: ['Some protein', 'Excellent amount of protein'] },
  fiber: { name: 'Fibre', unit: 'g', icon: '🌾', at: [1.9, 3.7], words: ['Some fibre', 'Excellent amount of fibre'] },
  fruitVeg: { name: 'Fruit & vegetables', unit: '%', icon: '🥦', at: [40, 80], words: ['Some fruit & veg', 'Lots of fruit & veg'] },
};
const TONES = ['excellent', 'good', 'poor', 'bad'];

export function isDrink(p) {
  const cats = p?.categories || [];
  if (p?.nutrients?.per === '100 ml' || cats.includes('en:beverages')) return true;
  return /^(ml|cl|l)$/.test(p?.qtyUnit || '') && !cats.some(c => /yogh?urt|quark|cream|soup|sauce|oil/.test(c));
}

const fmt = (v, unit) => `${v < 10 && v % 1 ? (Math.round(v * 10) / 10).toString() : Math.round(v)}${unit === '%' ? ' %' : ' ' + unit}`;

// Rows for the panel: {kind:'neg'|'pos', key, icon, name, text, value, tone, scale:[…], max}
export function breakdown(p) {
  const n = p?.nutrients || {}, drink = isDrink(p), neg = [], pos = [];
  for (const [key, d] of Object.entries(NEG)) {
    const v = n[key]; if (v == null) continue;
    const lim = drink ? d.drink : d.food, i = lim.findIndex(x => v <= x), step = i < 0 ? 3 : i;
    const row = { key, icon: d.icon, name: d.name, text: d.words[step], value: fmt(v, d.unit), raw: v, tone: TONES[step], scale: lim, unit: d.unit };
    (step >= 2 ? neg : pos).push(row);
  }
  for (const [key, d] of Object.entries(POS)) {
    const v = n[key]; if (v == null || v < d.at[0]) continue;
    const step = v >= d.at[1] ? 0 : 1;
    pos.push({ key, icon: d.icon, name: d.name, text: d.words[1 - step], value: fmt(v, d.unit), raw: v, tone: TONES[step], scale: d.at, unit: d.unit, positive: true });
  }
  // additives
  const adds = (p?.additives || []).map(t => ({ code: t.replace(/^\w\w:/, '').toUpperCase(), risk: additiveRisk(t) }));
  const worst = adds.some(a => a.risk === 'high') ? 'high' : adds.some(a => a.risk === 'moderate') ? 'moderate' : adds.length ? 'low' : null;
  const addRow = adds.length ? { key: 'additives', icon: '⚗️', name: 'Additives', value: String(adds.length), additives: adds,
    text: worst === 'high' ? 'Contains high-risk additives' : worst === 'moderate' ? 'Contains moderate-risk additives' : 'Only low-risk additives',
    tone: worst === 'high' ? 'bad' : worst === 'moderate' ? 'poor' : 'good' } : null;
  if (addRow) (worst === 'low' ? pos : neg).unshift(addRow);
  else if (p?.source === 'off' && p?.ingredients) pos.unshift({ key: 'additives', icon: '⚗️', name: 'No additives', text: 'No additives', value: '', tone: 'excellent' });
  if ((p?.labels || []).some(l => /organic|bio/.test(l))) pos.unshift({ key: 'organic', icon: '🌱', name: 'Organic', text: 'Organic product', value: '', tone: 'excellent' });
  const order = r => TONES.indexOf(r.tone);
  neg.sort((a, b) => order(b) - order(a));
  return { neg, pos, drink, per: drink ? '100 ml' : '100 g', has: Object.keys(NEG).some(k => n[k] != null) };
}

// Common additives by name; the rest show their E-number only.
export const ADDITIVE_NAMES = {
  E100: 'Curcumin', E101: 'Riboflavin', E120: 'Carmine', E129: 'Allura red', E102: 'Tartrazine', E104: 'Quinoline yellow',
  E110: 'Sunset yellow', E122: 'Azorubine', E124: 'Ponceau 4R', E131: 'Patent blue', E133: 'Brilliant blue', E140: 'Chlorophylls',
  E141: 'Copper chlorophylls', E150A: 'Plain caramel', E150B: 'Caustic sulphite caramel', E150C: 'Ammonia caramel', E150D: 'Sulphite ammonia caramel',
  E153: 'Vegetable carbon', E160A: 'Carotenes', E160B: 'Annatto', E160C: 'Paprika extract', E162: 'Beetroot red', E163: 'Anthocyanins',
  E170: 'Calcium carbonate', E171: 'Titanium dioxide', E200: 'Sorbic acid', E202: 'Potassium sorbate', E210: 'Benzoic acid',
  E211: 'Sodium benzoate', E212: 'Potassium benzoate', E220: 'Sulphur dioxide', E223: 'Sodium metabisulphite', E224: 'Potassium metabisulphite',
  E228: 'Potassium bisulphite', E249: 'Potassium nitrite', E250: 'Sodium nitrite', E251: 'Sodium nitrate', E252: 'Potassium nitrate',
  E260: 'Acetic acid', E262: 'Sodium acetates', E270: 'Lactic acid', E290: 'Carbon dioxide', E296: 'Malic acid', E300: 'Ascorbic acid (vitamin C)',
  E301: 'Sodium ascorbate', E306: 'Tocopherols (vitamin E)', E307: 'Alpha-tocopherol', E316: 'Sodium erythorbate', E320: 'BHA', E321: 'BHT',
  E322: 'Lecithins', E325: 'Sodium lactate', E327: 'Calcium lactate', E330: 'Citric acid', E331: 'Sodium citrates', E332: 'Potassium citrates',
  E333: 'Calcium citrates', E334: 'Tartaric acid', E338: 'Phosphoric acid', E339: 'Sodium phosphates', E340: 'Potassium phosphates',
  E341: 'Calcium phosphates', E401: 'Sodium alginate', E406: 'Agar', E407: 'Carrageenan', E407A: 'Processed eucheuma seaweed',
  E410: 'Locust bean gum', E412: 'Guar gum', E414: 'Gum arabic', E415: 'Xanthan gum', E418: 'Gellan gum', E420: 'Sorbitol',
  E422: 'Glycerol', E433: 'Polysorbate 80', E440: 'Pectins', E450: 'Diphosphates', E451: 'Triphosphates', E452: 'Polyphosphates',
  E460: 'Cellulose', E461: 'Methyl cellulose', E466: 'Carboxymethyl cellulose', E471: 'Mono- and diglycerides of fatty acids',
  E472E: 'DATEM', E476: 'PGPR', E481: 'Sodium stearoyl lactylate', E500: 'Sodium carbonates (baking soda)', E501: 'Potassium carbonates',
  E503: 'Ammonium carbonates', E504: 'Magnesium carbonates', E508: 'Potassium chloride', E509: 'Calcium chloride', E516: 'Calcium sulphate',
  E524: 'Sodium hydroxide', E551: 'Silicon dioxide', E575: 'Glucono-delta-lactone', E621: 'Monosodium glutamate (MSG)',
  E627: 'Disodium guanylate', E631: 'Disodium inosinate', E635: 'Disodium ribonucleotides', E901: 'Beeswax', E903: 'Carnauba wax',
  E904: 'Shellac', E920: 'L-cysteine', E941: 'Nitrogen', E950: 'Acesulfame K', E951: 'Aspartame', E952: 'Cyclamate',
  E954: 'Saccharin', E955: 'Sucralose', E960: 'Steviol glycosides', E965: 'Maltitol', E967: 'Xylitol', E1404: 'Oxidised starch',
  E1422: 'Acetylated distarch adipate', E1442: 'Hydroxypropyl distarch phosphate', E1450: 'Starch sodium octenyl succinate',
};
export const additiveName = code => ADDITIVE_NAMES[code.replace(/[^A-Z0-9]/g, '')] || ADDITIVE_NAMES[code.replace(/[^A-Z0-9]/g, '').replace(/[A-Z]$/, '')] || '';
