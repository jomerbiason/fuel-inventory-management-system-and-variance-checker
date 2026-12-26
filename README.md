# ⛽ Fuel Inventory Management System & Variance Checker

A high-performance, lightweight single-page application (SPA) built for retail fuel station operations in the Philippines. This system handles real-time wet stock reconciliation, Philippine Suggested Retail Price (Ph-SRP) financial auditing, automated Underground Storage Tank (UST) priority order forecasting, market price benchmarking, and nearby station discovery.

## 🚀 Live Demo

[**Access the Fuel Management Dashboard**](https://jomerbiason.github.io/fuel-inventory-management-system-and-variance-checker/)

## 🗺️ Local Market Context: "Tuesday Adjustments"

In the Philippine downstream oil industry, fuel pricing follows a structured routine:

1. **Monday Afternoon:** Oil firms announce nationwide price hikes or rollbacks.
2. **Tuesday Morning (6:00 AM):** These pricing updates officially go live.

This application is built directly into that operational workflow. Station managers configure the price matrix during the pre-dawn hours on Tuesday. Once saved, the transaction system instantly tracks variances and asset sheets against the true running pump rates for that shift cycle.

## 🛠️ Key System Features

* **Wet Stock Audit Engine:** Cross-examines computer sales against manual physical dipstick readings.
* **0.5% Industry Standard Safeguard:** Automatically flags inventory discrepancies as CRITICAL if they exceed the industry-standard 0.5% volumetric threshold.
* **Historical Price Lock:** Every audit entry stores the SRP it was priced at, plus the opening / delivery / dipstick volumes it was computed from, so changing the Price Matrix later never re-prices history. Saving new prices also never overwrites an Opening Balance you are in the middle of typing.
* **UST Forecasting:** Real-time progress bars provide visual alerts. If tanks drop to or below 30% capacity, the system triggers a Priority Order Alert.
* **Editable Price Matrix:** Manually configure the SRP board rate per product line (Diesel, 91 RON, 95 RON, 97 RON) at any time.
* **Market Reference Comparator:** Benchmark your board against indicative SRP figures for Petron, Shell, Caltex, or SeaOil, and one-click apply them into your own Price Matrix for review before saving. The snapshot's age is calculated live against today's date and flags itself as stale after a couple of months so it never masquerades as current data.
* **Nearest Fuel Station Locator:** Uses your device's location and live OpenStreetMap data to find real nearby stations, filterable by brand (Petron, Shell, Caltex, SeaOil, Phoenix, Unioil, Flying V, or all), sorted by distance, with an interactive map, a "Show on map" shortcut per result, and one-tap turn-by-turn directions. Falls back to a second Overpass server if the main one is busy.
* **Audit Ledger Management:** Full transaction history with a running summary and per-entry deletion. Tank stock is recalculated from the remaining entry with the latest operations date.
* **FIMS Dashboard Layout:** Sidebar pages for the operations dashboard, inventory, variance checker, reports, audit trail and nearby stations.
* **Audit Trail, Backup & Restore:** A browser-only activity log (not tamper-proof) and a JSON backup of prices, stock, entries and the log.
* **Accessible by Design:** Keyboard-navigable controls, ARIA labeling on dynamic regions (tank gauges, live results, station search status), and respect for reduced-motion preferences.
* **Resilient Local Storage:** Corrupted, partial, blocked or full browser storage is detected and repaired (valid values are kept, bad ones fall back to defaults) rather than crashing the app, and you are warned if changes can't be saved.
* **Safe Data Entry:** The physical dipstick reading must be typed in on purpose (a blank can no longer silently record an empty tank), variances are rounded to 0.01 L so floating-point noise can't raise a false CRITICAL flag, and dates use your local day (important around the 6:00 AM Tuesday price change).
* **GitHub Pages Ready:** Fully optimized for static hosting — no backend, build step, or server required.

## 📐 Mathematical Blueprint

### Daily Book Inventory Balance

The expected book stock is calculated as:

```
I_expected = (I_opening + V_delivery) - V_sales
```

### Variance Monetary Evaluation

The financial impact is determined by:

```
E_monetary = (I_physical - I_expected) * P_SRP
```

*(Where `P_SRP` is the immutable board rate at the time of the transaction)*

### Critical Variance Threshold

A transaction is flagged **CRITICAL** when:

```
|I_physical - I_expected| > (V_sales * 0.005)
```

## 📡 Market Reference Comparator

Because there is no free, reliable, real-time public API for Philippine pump prices — and third-party trackers frequently disagree with each other by several pesos per liter — this feature intentionally does **not** claim to be a live feed. Instead:

* Reference figures are a manually-sourced, dated snapshot bundled into the app (`MARKET_REFERENCE` in the script).
* The UI computes and displays how many months old that snapshot is on every page load, escalating from a soft warning to an explicit "likely stale" notice over time.
* Applying a brand's reference prices only populates the Price Matrix input fields — nothing is saved until you explicitly click **Save Price Matrix**.
* Always cross-check against the [DOE's official Oil Monitor advisory](https://doe.gov.ph/oil-monitor) before relying on these figures operationally.
* To refresh the snapshot, edit `MARKET_REFERENCE.snapshotDate`, `asOfLabel`, and the per-brand price object directly in `index.html`.

## 🧭 Nearest Fuel Station Locator

* Requests the browser's Geolocation API for the user's current position (nothing is transmitted anywhere except the search query described below).
* Queries the free [Overpass API](https://overpass-api.de/) (with a fallback mirror) for OpenStreetMap `amenity=fuel` nodes within a configurable radius (3–20 km) — no API key or billing account required.
* Filters results by brand (matched against OSM `name`/`brand`/`operator` tags) and sorts by great-circle distance.
* Renders results as a distance-sorted list with "Directions" deep links to Google Maps, plus an interactive [Leaflet](https://leafletjs.com/) map.
* Station coverage depends on OpenStreetMap's community-maintained data — generally strong in Metro Manila and other major cities, sparser in some rural areas.
* Requires an internet connection to reach the map tiles and Overpass API (the core inventory/audit features work fully offline once loaded).

## 🚀 How to Run Locally

Because this application is a pure client-side SPA, you can run it directly in your browser without any backend dependencies:

1. **Clone the repository:**
   ```
   git clone https://github.com/jomerbiason/fuel-inventory-management-system-and-variance-checker.git
   ```
2. **Open the project:**
   Simply open `index.html` in your favorite web browser (Chrome, Edge, or Firefox).
3. **Deploying to GitHub Pages:**
   If you make changes, simply push your code to the `main` branch. GitHub Actions will automatically redeploy your updates to your live link.

> **Note:** The Market Reference Comparator and Nearest Station Locator load Leaflet from `cdnjs.cloudflare.com` and query `overpass-api.de`, so those two features require an active internet connection even when the app is otherwise running fully offline.

## 📋 Data Persistence

This system uses browser `localStorage`. Your data is private and saved locally on your machine — nothing is transmitted to a server. You can export your audit logs at any time using the "Export Audit Sheet (.CSV)" button within the application, or wipe the local cache with "Wipe Data Cache" to reset to defaults.

## 🐞 Changelog

### December 2026: FIMS redesign
* **Added:** Sidebar layout with dashboard cards, sales chart and stock distribution.
* **Added:** Reports page with per-product totals, audit trail, editable tank capacity, backup and restore.
* **Added:** "SRP used for this date" field, and hints on every page and form field.
* **Fixed:** A backdated entry overwrote the current tank stock.
* **Fixed:** Deleting entries could roll stock back to a removed reading.
* **Fixed:** Damaged ledger data is now copied before it can be overwritten; stock no longer changes when an entry fails to save.
* **Fixed:** Over-capacity volumes are rejected; differing opening stock and duplicate entries ask for confirmation.
* **Fixed:** Negative peso format, tank percentage rounding, form values carrying over between products, page lost on refresh, two-tab sync and map overlap.
* **Improved:** Clearer wording and more readable colors.
* **Added:** Shift and "recorded by" fields (also in the CSV), ledger date and product filters, print report, variance trend chart and estimated days of stock left.
* **Fixed:** Text in the CSV export can no longer be read as a spreadsheet formula.

* **Improved:** Full system name (FIMS) shown in the app, and thousands separators in volume and capacity fields.

* **Added:** "Glossary and help" page with abbreviations, terms, search and getting-started steps.

* **Changed:** Diesel is now shown in yellow.

* **Added:** Per-tank calibration charts that convert dipstick depth (cm) to liters, with water-level subtraction.

* **Fixed:** Input fields were hard to see in the light theme.

* **Added:** The variance checker is color-coded by the selected fuel product.

* **Added:** Fuel color borders on tank cards, product tables, ledger rows and product fields.

* **Added:** Softer light themes and a background color picker.

* **Added:** Theme choices and color pickers for both light and dark mode, plus a header color picker.

* **Fixed:** Later shifts now set the tank stock; opening stock follows the chosen date and shift; capacity fields refresh after deleting data; clearer message when a calibration chart does not cover low readings.

* **Changed:** Code split into `index.html`, `styles.css` and `app.js`. Upload all three together.
* **Fixed:** Capacity can no longer go below the calibration chart; damaged charts are ignored; another tab no longer erases a half-typed entry.

* **Improved:** Two-column variance form, sidebar icons, sticky page header, cleaner cards and tables; fuel colors defined in one place.

* **Fixed:** Map tiles showing "Access blocked": the app now sends the Referer that OpenStreetMap requires, and explains the limit when opened as a local file.

* **Added:** Settings page with an editable minimum variance tolerance.
* **Fixed:** Printing from dark mode, report totals ignoring filters, incomplete backup files being accepted, and unsubtracted water levels now ask for confirmation.

* **Added:** Weekly price change and suggested SRP read from `prices.json` (update it each Tuesday; prices stay editable).
* **Fixed:** Station search now includes all OpenStreetMap element types; backup restores are logged.

* **Changed:** Theme controls moved to Settings.
* **Added:** Backup reminder on the dashboard.

### Earlier (audit & fixes)

* **Fixed:** Operations Date used the UTC day, so between 12:00 AM and 8:00 AM Philippine time (when Tuesday price updates are entered) it defaulted to *yesterday* and blocked picking today. Now uses the local date, also for the CSV filename.
* **Fixed:** Submitting with the dipstick field untouched recorded a 0 L dip and wiped the tank's stock. The field is now required and starts blank.
* **Fixed:** Clicking *Save Price Matrix* overwrote the Opening Balance you were typing.
* **Fixed:** Floating-point noise (e.g. 0.1 + 0.2) could flag a perfectly balanced entry as CRITICAL.
* **Fixed:** A partially corrupted `phFuelDB` (missing product, non-numeric price) crashed the page; it is now repaired on load. Blocked/full `localStorage` no longer throws.
* **Fixed:** "Apply to My Price Matrix" said the fields were *below* (they are above); applying a stale snapshot now asks for confirmation.
* **Fixed:** Ledger values are HTML-escaped; CSV export uses a Blob (with Excel-safe UTF-8 BOM) instead of a data URI.
* **Improved:** `alert()` pop-ups replaced with non-blocking toasts; theme respects the system preference with no white flash; dark-mode tank track colour; readable text on yellow (Diesel / Shell) badges; locator button disables while searching, clearer geolocation errors, request timeout, OSM tile URL per current tile policy.
* **Improved:** CSV gains audit columns (Opening, Deliveries, Book Expected, Physical Dip, SRP Used) appended after the original six so existing spreadsheets keep working.

## 🧱 Tech Stack

* Vanilla HTML5 / CSS3 (custom properties for theming, light/dark mode) / JavaScript (ES6+) — zero build step, zero framework dependencies.
* [Leaflet](https://leafletjs.com/) (via CDN) for interactive maps.
* [OpenStreetMap Overpass API](https://overpass-api.de/) for live fuel station data.
* Browser `localStorage` and Geolocation APIs.

## ⚖️ License

Distributed under the MIT License.
