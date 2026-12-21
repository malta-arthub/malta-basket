// A transparent 0–100 health score in the spirit of Yuka (whose own scores and additive
// list are not public). Same weighting Yuka describes: nutrition 60 %, additives 30 %, organic 10 %.

// Additives often flagged as higher risk (azo dyes, nitrites/nitrates, BHA/BHT, titanium dioxide…).
const HIGH = ['e102', 'e104', 'e110', 'e122', 'e124', 'e129', 'e131', 'e133', 'e150d', 'e171', 'e249', 'e250',
  'e251', 'e252', 'e320', 'e321', 'e338', 'e450', 'e451', 'e452', 'e621', 'e951', 'e954'];
// Additives often flagged as moderate risk.
const MODERATE = ['e150c', 'e211', 'e212', 'e220', 'e223', 'e224', 'e228', 'e339', 'e340', 'e341', 'e407',
  'e407a', 'e433', 'e466', 'e471', 'e950', 'e955', 'e960'];

const NUTRI_POINTS = { a: 60, b: 46, c: 32, d: 17, e: 4 };

export function additiveRisk(tag) {
  const e = tag.replace(/^\w\w:/, '').toLowerCase();
  if (HIGH.includes(e)) return 'high';
  if (MODERATE.includes(e)) return 'moderate';
  return 'low';
}

export function score(p) {
  if (!p || !p.nutriscore) return { value: null, label: 'Not enough data', tone: 'none', parts: [] };
  let nutrition = NUTRI_POINTS[p.nutriscore];
  // fine-tune inside the grade with the raw Nutri-Score points when available
  if (typeof p.nutriscoreScore === 'number') {
    nutrition = Math.max(0, Math.min(60, Math.round(60 - ((p.nutriscoreScore + 8) / 40) * 60)));
    nutrition = Math.round((nutrition + NUTRI_POINTS[p.nutriscore]) / 2);
  }
  const risks = (p.additives || []).map(additiveRisk);
  const high = risks.filter(r => r === 'high').length;
  const mod = risks.filter(r => r === 'moderate').length;
  const additives = Math.max(0, 30 - high * 15 - mod * 6 - (risks.length - high - mod));
  const organic = (p.labels || []).some(l => /organic|bio/.test(l)) ? 10 : 0;
  let value = nutrition + additives + organic;
  if (high > 0) value = Math.min(value, 49); // like Yuka: a high-risk additive caps the score
  value = Math.max(0, Math.min(100, value));
  return {
    value,
    label: value >= 75 ? 'Excellent' : value >= 50 ? 'Good' : value >= 25 ? 'Poor' : 'Bad',
    tone: value >= 75 ? 'excellent' : value >= 50 ? 'good' : value >= 25 ? 'poor' : 'bad',
    parts: [
      { name: 'Nutrition', got: nutrition, of: 60 },
      { name: 'Additives', got: additives, of: 30 },
      { name: 'Organic', got: organic, of: 10 },
    ],
  };
}
