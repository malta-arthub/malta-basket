# Malta Basket

A phone web app to scan grocery barcodes in Malta, check how healthy a product is, record its price at
each shop, and plan the cheapest shopping trip.

## What it does
- **Scan** a barcode with the phone camera (or type the number).
- **Health score 0–100** from [Open Food Facts](https://world.openfoodfacts.org), the open product database:
  60 % Nutri-Score, 30 % additives, 10 % organic. This copies Yuka's published weighting; it is not
  Yuka's official score, because Yuka has no public API.
- **Prices**: record the shelf price per shop, with date, an "on offer" flag and "I bought it".
  - *Is it a deal?* compares a price with the usual (median) price over the last 12 months.
  - *Where it's cheapest*: the latest price at each shop.
  - *Price trend* chart per shop, and a *seasonal pattern* by calendar month.
- **Alternatives**: products of the same category, ranked by score, with the prices you have recorded.
- **Shopping list**: built from your *usual basket* (products you have bought). It shows the cheapest
  split across shops and the total at each single shop.
- **Countries**: every shop is in 🇲🇹 MT (home) or 🇩🇪 DE. Deals, trends, seasons and the shopping plan
  use Malta prices only. Under each product, a *country comparison* shows its price in Germany
  (% cheaper or dearer than in Malta) and similar products you priced there, compared per kg or litre.
  A product priced only in Germany shows similar products you priced in Malta. Add more countries in
  `COUNTRIES` in `js/db.js`.
- **Shops** can be edited. Your data stays on the phone. Use **Export backup** regularly.

## Run it locally
```bash
python3 -m http.server 8000
```
Then open http://localhost:8000. The camera needs HTTPS on a phone, so publish it, for example on GitHub Pages.

## Publish on GitHub Pages
Push this folder to a GitHub repository. Then go to Settings → Pages → Deploy from branch → `main` / root.
Open the `https://<user>.github.io/<repo>/` link on your phone and choose "Add to Home Screen".

## Files
- `index.html`, `css/app.css`: the page and its styling
- `js/app.js`: the screens; `js/db.js`: storage; `js/off.js`: Open Food Facts API
- `js/score.js`: health score; `js/prices.js`: price analysis; `js/chart.js`: chart; `js/scanner.js`: camera
- `vendor/html5-qrcode.min.js`: barcode library (Apache-2.0)
- `sw.js`, `manifest.webmanifest`: offline use and installing on the home screen
