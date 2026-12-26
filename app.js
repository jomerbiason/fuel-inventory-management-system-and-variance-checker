// Fuel color coding: [border, fill, text on fill]. Change colors here.
const FUEL_COLORS = { 'Diesel': ['#ca8a04','#facc15','#0f172a'], '91 RON': ['#15803d','#15803d','#fff'], '95 RON': ['#dc2626','#dc2626','#fff'], '97 RON': ['#1d4ed8','#1d4ed8','#fff'] };
        const DEFAULT_FUEL_DB = {
            "Diesel": { price: 56.74, currentStock: 28000, capacity: 40000, color: "var(--color-diesel)" },
            "91 RON": { price: 56.65, currentStock: 17500, capacity: 25000, color: "var(--color-91ron)" },
            "95 RON": { price: 58.15, currentStock: 10500, capacity: 15000, color: "var(--color-95ron)" },
            "97 RON": { price: 67.99, currentStock: 7000, capacity: 10000, color: "var(--color-97ron)" }
        };
        const REORDER_SAFETY_PCT = 0.30;
        const CRITICAL_VARIANCE_PCT = 0.005;
        const currencyFmt = new Intl.NumberFormat('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const volumeFmt = new Intl.NumberFormat('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

        // Manually-sourced reference snapshot (NOT a live feed — see disclaimer in UI).
        // Update this object periodically from DOE's Oil Monitor advisory, or have the developer refresh it.
        // snapshotDate is a real Date used to auto-calculate staleness below — update it whenever the brand
        // figures are refreshed so the UI warning stays accurate.
        const MARKET_REFERENCE = {
            snapshotDate: new Date(2026, 2, 3), // March 3, 2026 — month is 0-indexed
            asOfLabel: "March 2026",
            source: "Aggregated from public brand price trackers; verify against doe.gov.ph/oil-monitor",
            brands: {
                "Petron": { "Diesel": 59.90, "91 RON": 64.90, "95 RON": 67.65, "97 RON": 71.35 },
                "Shell":  { "Diesel": 64.50, "91 RON": 65.20, "95 RON": 68.15, "97 RON": 72.85 },
                "Caltex": { "Diesel": 60.00, "91 RON": 64.95, "95 RON": 67.75, "97 RON": 72.45 },
                "SeaOil": { "Diesel": 58.25, "91 RON": null,  "95 RON": 66.00, "97 RON": null }
            }
        };

        // Fuel-brand name matching patterns for OpenStreetMap tag lookups
        const BRAND_PATTERNS = {
            "Petron": /petron/i,
            "Shell": /shell/i,
            "Caltex": /caltex/i,
            "SeaOil": /sea\s*-?\s*oil/i,
            "Phoenix": /phoenix/i,
            "Unioil": /unioil/i,
            "Flying V": /flying\s*-?\s*v\b/i
        };

        // ---- Safe localStorage helpers: a corrupted, partial, blocked or full cache never crashes the app ----
        const PRODUCT_KEYS = Object.keys(DEFAULT_FUEL_DB);
        function cloneDefaults() { return JSON.parse(JSON.stringify(DEFAULT_FUEL_DB)); }
        function parseQty(v) { v = String(v).trim(); return /^((\d{1,3}(,\d{3})+|\d+)(\.\d*)?|\.\d+)$/.test(v) ? Number(v.replace(/,/g, '')) : NaN; }
        function round2(v) { return Math.round(v * 100) / 100; }
        function localDateISO(d = new Date()) {
            // toISOString() is UTC; in the Philippines (UTC+8) it returns *yesterday* between 12:00 AM and 8:00 AM,
            // exactly when the Tuesday 6:00 AM price changes are entered. Build the date from local parts instead.
            const m = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            return `${d.getFullYear()}-${m}-${day}`;
        }

        function storageGet(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
        function storageSet(key, value) {
            try { localStorage.setItem(key, value); return true; }
            catch (e) { console.warn('localStorage write failed:', e); return false; }
        }
        let storageWarned = false;
        function warnStorageFailure() {
            if (storageWarned) return;
            storageWarned = true;
            showToast('Browser storage is blocked or full — your changes will not survive closing this tab. Export the CSV to keep a copy.', 'error', 9000);
        }

        // Rebuild the DB from defaults + whatever valid values were stored, so a half-corrupted cache can't leave
        // a product missing or a price/capacity as NaN (which would otherwise crash rendering).
        function sanitizeDB(parsed) {
            const db = cloneDefaults();
            if (!parsed || typeof parsed !== 'object') return { db, repaired: true };
            let repaired = false;
            PRODUCT_KEYS.forEach(key => {
                const src = parsed[key];
                if (!src || typeof src !== 'object') { repaired = true; return; }
                const price = Number(src.price), capacity = Number(src.capacity), stock = Number(src.currentStock);
                if (Number.isFinite(price) && price > 0) db[key].price = price; else repaired = true;
                if (Number.isFinite(capacity) && capacity > 0) db[key].capacity = capacity; else repaired = true;
                if (Number.isFinite(stock) && stock >= 0) db[key].currentStock = Math.min(stock, db[key].capacity); else repaired = true;
                if (Number.isFinite(src.base)) db[key].base = src.base;
            });
            return { db, repaired };
        }
        function loadDB() {
            const raw = storageGet('phFuelDB');
            let parsed = null;
            if (raw) { try { parsed = JSON.parse(raw); } catch (e) { parsed = null; } }
            const { db, repaired } = sanitizeDB(parsed);
            if (!raw || repaired) storageSet('phFuelDB', JSON.stringify(db));
            return db;
        }
        function saveDB(db) { if (!storageSet('phFuelDB', JSON.stringify(db))) warnStorageFailure(); }
        function loadLogs() {
            const raw = storageGet('fuelTrackerLogs');
            if (!raw) return [];
            const keep = () => { storageSet('fuelTrackerLogs_backup_' + raw.length, raw); showToast('Some ledger data is damaged. A copy of the original was kept in this browser.', 'error', 9000); };
            try {
                const parsed = JSON.parse(raw);
                if (!Array.isArray(parsed)) { keep(); return []; }
                const good = parsed.filter(l => l && typeof l === 'object'
                    && typeof l.id === 'string' && typeof l.date === 'string' && typeof l.product === 'string'
                    && Number.isFinite(l.sales) && Number.isFinite(l.varianceVol) && Number.isFinite(l.variancePHP));
                if (good.length !== parsed.length) keep();
                return good;
            } catch (e) { keep(); return []; }
        }
        function saveLogs(logs) { if (!storageSet('fuelTrackerLogs', JSON.stringify(logs))) { warnStorageFailure(); return false; } return true; }
        // Stock follows the latest operations date, not the last entry typed
        function ensureBase(db, logs, k) {
            if (Number.isFinite(db[k].base)) return;
            const first = logs.filter(l => l.product === k).pop();
            db[k].base = first && Number.isFinite(first.prevStock) ? first.prevStock : db[k].currentStock;
        }
        const SHIFT_RANK = { 'Morning': 1, 'Afternoon': 2, 'Night': 3, 'Whole day': 4 };
        function orderKey(date, shift) { return date + '|' + (SHIFT_RANK[shift] || 4); }
        function latestOf(list) { return list.reduce((a, l) => !a || orderKey(l.date, l.shift) > orderKey(a.date, a.shift) ? l : a, null); }
        function openingFor(db, k) {
            const logs = loadLogs().filter(l => l.product === k);
            const at = orderKey(document.getElementById('logDate').value, document.getElementById('shift').value);
            const prev = latestOf(logs.filter(l => orderKey(l.date, l.shift) <= at));
            if (prev && Number.isFinite(prev.physicalDip)) return prev.physicalDip;
            const first = logs[logs.length - 1];
            if (Number.isFinite(db[k].base)) return db[k].base;
            return first && Number.isFinite(first.prevStock) ? first.prevStock : db[k].currentStock;
        }
        function applyStock(db, logs, k) {
            const last = latestOf(logs.filter(l => l.product === k));
            const v = last ? last.physicalDip : db[k].base;
            if (Number.isFinite(v)) db[k].currentStock = Math.min(v, db[k].capacity);
        }

        let toastTimer = null;
        function showToast(message, type = 'info', ms = 6000) {
            const el = document.getElementById('toast');
            if (!el) return;
            el.textContent = message;
            el.className = `toast show ${type}`;
            clearTimeout(toastTimer);
            toastTimer = setTimeout(() => el.classList.remove('show'), ms);
        }

        document.addEventListener('DOMContentLoaded', () => {
            refreshLogDateBounds(true);

            loadDB(); // ensures a valid db exists in storage

            initTheme();
            populatePriceInputs();
            buildDropdownOptions();
            refreshIMSDisplay();
            updateLivePriceLabel();
            renderHistoricalLedger();
            renderRefTable();

            document.getElementById('refBrand').addEventListener('change', renderRefTable);
            document.getElementById('applyRefBtn').addEventListener('click', applyReferenceToForm);
            document.getElementById('locateBtn').addEventListener('click', runStationLocator);
            document.getElementById('brandFilterGroup').addEventListener('change', syncBrandFilters);
            syncBrandFilters();
            document.getElementById('stationList').addEventListener('click', (e) => {
                const btn = e.target.closest('.station-map-btn');
                if (btn) focusStationOnMap(Number(btn.dataset.index));
            });

            // Select the whole number on focus so typing replaces it (replaces the old inline onfocus hack)
            ['startInv', 'deliveries', 'sales', 'physicalDip'].forEach(id => {
                const el = document.getElementById(id);
                el.addEventListener('focus', () => el.select());
                el.addEventListener('blur', () => { const v = parseQty(el.value); if (Number.isFinite(v)) el.value = volumeFmt.format(v); });
            });
            // If the tab stays open past midnight, keep the "today" limit of the date picker current
            window.addEventListener('focus', () => refreshLogDateBounds(false));

            document.getElementById('themeToggle').addEventListener('click', () => {
                const theme = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
                document.documentElement.setAttribute('data-theme', theme);
                storageSet('phFuelTheme', theme);
                updateThemeIcon(theme);
            });

            document.getElementById('fuelType').addEventListener('change', resetFormToDefaults);

            document.getElementById('priceConfigForm').addEventListener('submit', (e) => {
                e.preventDefault();
                const read = (id) => Number(document.getElementById(id).value);
                const prices = { "Diesel": read('cfgDiesel'), "91 RON": read('cfg91'), "95 RON": read('cfg95'), "97 RON": read('cfg97') };

                if (Object.values(prices).some(v => !Number.isFinite(v) || v <= 0)) {
                    showToast('Please enter a valid price greater than zero for every product.', 'error');
                    return;
                }

                const db = loadDB();
                Object.keys(prices).forEach(k => { db[k].price = round2(prices[k]); });
                saveDB(db);
                populatePriceInputs();
                refreshIMSDisplay();
                updateRateBadge(); // badge only — must not overwrite an Opening Balance the user is typing
                showToast('Prices saved. Tank cards and the live rate use the new prices; ledger entries already logged keep the rate they were recorded at.', 'success');
            });

            document.getElementById('trackerForm').addEventListener('submit', (e) => {
                e.preventDefault();
                const errEl = document.getElementById('formError');
                errEl.textContent = '';
                const fail = (msg, focusId) => {
                    errEl.textContent = msg;
                    if (focusId) document.getElementById(focusId).focus();
                };
                // Blank => NaN (so a missing dip reading can no longer silently become 0 L)
                const readNum = (id) => {
                    const v = document.getElementById(id).value.trim();
                    return parseQty(v);
                };

                const date = document.getElementById('logDate').value;
                const product = document.getElementById('fuelType').value;
                const start = readNum('startInv');
                const delivery = readNum('deliveries');
                const sales = readNum('sales');
                const dip = readNum('physicalDip');

                const db = loadDB();
                if (!db[product]) return fail('Select a valid fuel product.', 'fuelType');
                if (!date || date > localDateISO()) return fail('Pick a valid operations date (today or earlier).', 'logDate');
                if (!Number.isFinite(start)) return fail('Enter the opening balance (use 0 if the tank was empty).', 'startInv');
                if (!Number.isFinite(delivery)) return fail('Enter deliveries received (use 0 if none).', 'deliveries');
                if (!Number.isFinite(sales)) return fail('Enter registered pump sales (use 0 if none).', 'sales');
                if (!Number.isFinite(dip)) return fail('Enter the physical dipstick reading — it cannot be left blank.', 'physicalDip');
                if ([start, delivery, sales, dip].some(v => v < 0)) return fail('Volumes cannot be negative.');

                const capacity = db[product].capacity;
                const productColor = db[product].color;
                if (dip > capacity) {
                    return fail(`Operational error: physical dip (${volumeFmt.format(dip)} L) exceeds maximum tank capacity (${volumeFmt.format(capacity)} L).`, 'physicalDip');
                }
                if (sales > (start + delivery)) {
                    return fail('Registered sales cannot exceed baseline starting inventory plus inbound shipments.', 'sales');
                }

                if (start > capacity) return fail('Opening balance exceeds tank capacity.', 'startInv');
                if (round2(start + delivery - sales) > capacity) return fail('Opening plus deliveries less sales exceeds tank capacity.', 'deliveries');
                const unitPrice = readNum('srp');
                if (!(unitPrice > 0)) return fail('Enter the SRP used for this date.', 'srp');
                const logs = loadLogs();
                if (logs.some(l => l.date === date && l.product === product && (l.shift || 'Whole day') === document.getElementById('shift').value) && !confirm(`${product} already has an entry for ${date}. Add another (e.g. a second shift)?`)) return;
                if (date < localDateISO() && !document.getElementById('srp').dataset.edited && !confirm(`Backdated entry: use the current SRP of ₱${unitPrice.toFixed(2)}?`)) return;
                const recorded = openingFor(db, product);
                if (Number(document.getElementById('water').value) > 0 && !document.getElementById('depth').value && !confirm('The water level will be recorded but NOT subtracted from the liters you typed. Continue?')) return;
                const openingOverride = Math.abs(start - recorded) > 0.01;
                if (openingOverride && !confirm(`Opening balance differs from the previous reading of ${volumeFmt.format(recorded)} L. Continue?`)) return;
                // Round to 0.01 L first: floating-point noise (e.g. 0.1 + 0.2) must never trip a CRITICAL flag
                const expectedBook = round2((start + delivery) - sales);
                const varianceVol = round2(dip - expectedBook);
                const variancePHP = round2(varianceVol * unitPrice);
                const threshold = Math.max(sales * CRITICAL_VARIANCE_PCT, Number(storageGet('phFuelTolerance')) || 0);
                const isCritical = Math.abs(varianceVol) > threshold + 1e-9;

                if (dip === 0 && expectedBook > 0 &&
                    !confirm(`The dip reading is 0 L but the book balance is ${volumeFmt.format(expectedBook)} L. Record this tank as empty?`)) {
                    return;
                }

                const prevStock = db[product].currentStock;
                ensureBase(db, logs, product);
                logs.unshift({
                    id: Date.now() + '-' + Math.random().toString(36).slice(2, 7),
                    date, product, sales, varianceVol, variancePHP, isCritical, openingOverride, dipCm: document.getElementById('depth').value, waterCm: document.getElementById('water').value, shift: document.getElementById('shift').value, attendant: document.getElementById('attendant').value.trim(),
                    unitPrice, opening: start, deliveries: delivery, expectedBook, physicalDip: dip, prevStock
                });
                if (!saveLogs(logs)) return fail('Entry was not saved: browser storage is full or blocked.');
                applyStock(db, logs, product);
                saveDB(db);

                const resultBox = document.getElementById('resultBox');
                resultBox.style.borderLeftColor = productColor;
                const resBookEl = document.getElementById('resBook');
                const resVarEl = document.getElementById('resVar');
                const resCashEl = document.getElementById('resCash');
                resBookEl.style.color = productColor;
                resVarEl.style.color = productColor;
                resCashEl.style.color = productColor;
                resBookEl.textContent = `${volumeFmt.format(expectedBook)} L`;
                resVarEl.textContent = `${varianceVol > 0 ? '+' : ''}${volumeFmt.format(varianceVol)} L`;
                resCashEl.textContent = `${variancePHP >= 0 ? '₱' : '-₱'}${currencyFmt.format(Math.abs(variancePHP))}`;
                document.getElementById('resStatus').innerHTML = isCritical
                    ? `<span style="background:var(--danger); color:white; padding:4px 8px; border-radius:4px; font-weight:bold; display:inline-block; margin-top:2px;">Critical</span>`
                    : `<span style="background:var(--success); color:white; padding:4px 8px; border-radius:4px; font-weight:bold; display:inline-block; margin-top:2px;">Normal Range</span>`;
                resultBox.style.display = 'block';

                refreshIMSDisplay();
                renderHistoricalLedger();
                resetFormToDefaults();
            });

            document.getElementById('clearData').addEventListener('click', () => {
                if (confirm("Wipe ALL ledger history and reset tank stock, capacity and prices to defaults? This cannot be undone.")) {
                    try { localStorage.removeItem('fuelTrackerLogs'); } catch (e) {}
                    saveDB(cloneDefaults());
                    populatePriceInputs();
                    refreshIMSDisplay();
                    updateLivePriceLabel();
                    renderHistoricalLedger();
                    document.getElementById('resultBox').style.display = 'none';
                    resetFormToDefaults();
                    showToast('All data deleted. Defaults restored.', 'info');
                }
            });

            document.getElementById('exportCSV').addEventListener('click', () => {
                const logs = loadLogs();
                if (logs.length === 0) {
                    showToast('No ledger records found to export.', 'error');
                    return;
                }
                const cell = (v) => {
                    let s = (v === undefined || v === null) ? '' : String(v);
                    if (typeof v === 'string' && /^[=+\-@]/.test(s)) s = "'" + s;
                    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
                };
                // Original six columns first (so existing spreadsheets keep working), audit-trail columns appended
                const header = ['Date', 'Product Line', 'Sales Volume (L)', 'Variance Vol (L)', 'Variance Value (PHP)', 'Status',
                                'Opening (L)', 'Deliveries (L)', 'Book Expected (L)', 'Physical Dip (L)', 'SRP Used (PHP/L)', 'Shift', 'Recorded By', 'Dip Depth (cm)', 'Water (cm)'];
                const rows = logs.map(l => [
                    l.date, l.product, l.sales, l.varianceVol, l.variancePHP, l.isCritical ? 'CRITICAL' : 'NORMAL',
                    l.opening, l.deliveries, l.expectedBook, l.physicalDip, l.unitPrice, l.shift, l.attendant, l.dipCm, l.waterCm
                ].map(cell).join(','));
                const csv = '\uFEFF' + [header.join(','), ...rows].join('\r\n'); // BOM so Excel reads UTF-8
                const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                const url = URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = `Fuel_Audit_Ledger_${localDateISO()}.csv`;
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
                setTimeout(() => URL.revokeObjectURL(url), 1000);
            });

            // Event delegation for per-row delete buttons
            document.getElementById('ledgerBody').addEventListener('click', (e) => {
                const btn = e.target.closest('.row-delete-btn');
                if (!btn) return;
                const id = btn.dataset.id;
                const allLogs = loadLogs();
                const target = allLogs.find(l => l.id === id);
                if (!target) return;

                if (!confirm('Remove this entry? Tank stock will be recalculated. This cannot be undone.')) return;
                const db = loadDB();
                ensureBase(db, allLogs, target.product);
                const rest = allLogs.filter(l => l.id !== id);
                if (!saveLogs(rest)) return;
                applyStock(db, rest, target.product);
                saveDB(db);
                refreshIMSDisplay();
                if (document.getElementById('fuelType').value === target.product) updateLivePriceLabel();
                renderHistoricalLedger();
            });
        });

        function refreshLogDateBounds(setValue) {
            const input = document.getElementById('logDate');
            const today = localDateISO();
            input.max = today;
            if (setValue || !input.value) input.value = today;
        }
        function initTheme() {
            // The <head> script already applied the saved/system theme; just sync the toggle button.
            updateThemeIcon(document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
        }
        function updateThemeIcon(theme) {
            const icon = document.getElementById('themeIcon');
            const btn = document.getElementById('themeToggle');
            icon.textContent = theme === 'dark' ? '☀️' : '🌙';
            btn.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
            btn.setAttribute('title', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
        }
        function populatePriceInputs() {
            const db = loadDB();
            document.getElementById('cfgDiesel').value = db["Diesel"].price;
            document.getElementById('cfg91').value = db["91 RON"].price;
            document.getElementById('cfg95').value = db["95 RON"].price;
            document.getElementById('cfg97').value = db["97 RON"].price;
        }
        function buildDropdownOptions() {
            const db = loadDB();
            const select = document.getElementById('fuelType');
            select.innerHTML = '';
            Object.keys(db).forEach(key => {
                const opt = document.createElement('option');
                opt.value = key;
                opt.textContent = key;
                select.appendChild(opt);
            });
        }
        function badgeTextColor(productName) { return productName === 'Diesel' ? '#0f172a' : '#ffffff'; } 
        function updateRateBadge() {
            const db = loadDB();
            const pName = document.getElementById('fuelType').value;
            if (!pName || !db[pName]) return null;
            const prod = db[pName];
            const badge = document.getElementById('formProductBadge');
            badge.style.backgroundColor = prod.color;
            badge.style.color = badgeTextColor(pName);
            badge.textContent = `Rate: ₱${prod.price.toFixed(2)}/L`;
            const srp = document.getElementById('srp');
            if (!srp.dataset.edited) srp.value = prod.price.toFixed(2);
            return prod;
        }
        function updateLivePriceLabel() {
            const prod = updateRateBadge();
            if (prod) document.getElementById('startInv').value = volumeFmt.format(openingFor(loadDB(), document.getElementById('fuelType').value));
        }
        function refreshIMSDisplay() {
            const db = loadDB();
            const container = document.getElementById('imsMonitorRow');
            container.innerHTML = '';
            Object.keys(db).forEach(productName => {
                const tank = db[productName];
                const ratio = tank.currentStock / tank.capacity;
                const pct = ratio * 100;
                const isUnderSafety = ratio <= REORDER_SAFETY_PCT;

                let barColor = tank.color;
                if (isUnderSafety) barColor = 'var(--danger)';
                const card = document.createElement('div');
                card.className = 'tank-card';
                card.innerHTML = `
                    <div class="tank-color-indicator" style="background: ${tank.color}"></div>
                    <div class="tank-header">
                        <span class="tank-title">${productName}</span>
                        <span class="tank-price">₱${tank.price.toFixed(2)}</span>
                    </div>
                    <div class="progress-container" role="progressbar" aria-valuenow="${pct.toFixed(0)}" aria-valuemin="0" aria-valuemax="100" aria-label="${productName} tank fill level">
                        <div class="progress-bar" style="width: ${Math.min(pct, 100)}%; background-color: ${barColor}">
                            ${pct.toFixed(1)}%
                        </div>
                    </div>
                    <div class="tank-meta">
                        <span>Stock: <strong>${tank.currentStock.toLocaleString('en-PH')} L</strong></span>
                        <span>Cap: ${tank.capacity.toLocaleString('en-PH')} L</span>
                    </div>
                    <div class="forecast-badge ${isUnderSafety ? 'status-order' : 'status-ok'}">
                        ${isUnderSafety ? '🚨 Priority Order Alert' : '✅ Stock Secure'}
                    </div>
                `;
                container.appendChild(card);
            });
        }
        function renderSummaryStrip(logs) {
            const strip = document.getElementById('summaryStrip');
            const totalEntries = logs.length;
            const criticalCount = logs.filter(l => l.isCritical).length;
            const totalVarianceVol = logs.reduce((sum, l) => sum + l.varianceVol, 0);
            const totalVarianceValue = logs.reduce((sum, l) => sum + l.variancePHP, 0);

            strip.innerHTML = `
                <div class="summary-chip">
                    <div class="label">Entries</div>
                    <div class="value">${totalEntries}</div>
                </div>
                <div class="summary-chip">
                    <div class="label">Critical flags</div>
                    <div class="value" style="color:${criticalCount > 0 ? 'var(--danger)' : 'var(--success)'}">${criticalCount}</div>
                </div>
                <div class="summary-chip">
                    <div class="label">Net variance (L)</div>
                    <div class="value">${volumeFmt.format(totalVarianceVol)} L</div>
                </div>
                <div class="summary-chip">
                    <div class="label">Net variance value</div>
                    <div class="value" style="color:${totalVarianceValue < 0 ? 'var(--danger)' : 'var(--success)'}">${totalVarianceValue < 0 ? '-' : ''}₱${currencyFmt.format(Math.abs(totalVarianceValue))}</div>
                </div>
            `;
        }
        function renderHistoricalLedger() {
            const logs = loadLogs();
            const body = document.getElementById('ledgerBody');
            body.innerHTML = '';
            renderSummaryStrip(logs);

            if (logs.length === 0) {
                body.innerHTML = `<tr><td colspan="7" style="text-align:center; color:var(--text-secondary);">No ledger balance records stored.</td></tr>`;
                return;
            }
            logs.forEach(l => {
                const row = document.createElement('tr');
                const statusCell = l.isCritical
                    ? `<span class="text-danger">Critical</span>`
                    : `<span class="text-success">Normal</span>`;
                const date = escapeHtml(l.date);
                const product = escapeHtml(l.product);
                const rateTip = Number.isFinite(l.unitPrice) ? ` title="SRP used: ₱${l.unitPrice.toFixed(2)}/L"` : '';

                row.innerHTML = `
                    <td>${date}<small class="hint">${escapeHtml([l.shift, l.attendant, Number(l.waterCm) > 0 ? `water ${l.waterCm} cm` : ''].filter(Boolean).join(', '))}</small></td>
                    <td><strong>${product}</strong></td>
                    <td>${volumeFmt.format(l.sales)} L</td>
                    <td class="${l.varianceVol < 0 ? 'text-danger' : ''}">${l.varianceVol > 0 ? '+' : ''}${volumeFmt.format(l.varianceVol)} L</td>
                    <td class="${l.variancePHP < 0 ? 'text-danger' : ''}"${rateTip}>${l.variancePHP < 0 ? '-' : ''}₱${currencyFmt.format(Math.abs(l.variancePHP))}</td>
                    <td>${statusCell}</td>
                    <td><button type="button" class="row-delete-btn" data-id="${escapeHtml(l.id)}" aria-label="Delete entry for ${product} on ${date}">Delete</button></td>
                `;
                body.appendChild(row);
            });
        }
        function resetFormToDefaults() {
            document.getElementById('deliveries').value = "0.00";
            document.getElementById('sales').value = "0.00";
            document.getElementById('physicalDip').value = "";
            document.getElementById('formError').textContent = '';
            delete document.getElementById('srp').dataset.edited;
            updateLivePriceLabel();
        }

        /* ---------------- Market Reference Comparator ---------------- */
        function renderRefTable() {
            const brand = document.getElementById('refBrand').value;
            const data = MARKET_REFERENCE.brands[brand];
            const body = document.getElementById('refTableBody');
            body.innerHTML = Object.keys(data).map(product => {
                const val = data[product];
                return `<tr><td>${product}</td><td>${val === null ? '<span style="color:var(--text-secondary)">No data</span>' : '₱' + val.toFixed(2)}</td></tr>`;
            }).join('');
            document.getElementById('refSourceNote').textContent =
                `Snapshot as of: ${MARKET_REFERENCE.asOfLabel} (${describeSnapshotAge(MARKET_REFERENCE.snapshotDate)}) — ${MARKET_REFERENCE.source}`;
        }
        function snapshotAgeMonths(snapshotDate) {
            const now = new Date();
            let months = (now.getFullYear() - snapshotDate.getFullYear()) * 12 + (now.getMonth() - snapshotDate.getMonth());
            if (now.getDate() < snapshotDate.getDate()) months -= 1;
            return Math.max(months, 0);
        }
        function describeSnapshotAge(snapshotDate) {
            const months = snapshotAgeMonths(snapshotDate);
            if (months === 0) return "updated this month";
            if (months === 1) return "⚠️ 1 month old";
            if (months <= 2) return `⚠️ ${months} months old`;
            return `🚨 ${months} months old — likely stale, please refresh`;
        }
        function applyReferenceToForm() {
            const brand = document.getElementById('refBrand').value;
            const data = MARKET_REFERENCE.brands[brand];
            const months = snapshotAgeMonths(MARKET_REFERENCE.snapshotDate);
            if (months > 2 && !confirm(`This reference snapshot is ${months} months old and very likely out of date. Load ${brand} figures into the price fields anyway?`)) {
                return;
            }
            const fieldMap = { "Diesel": "cfgDiesel", "91 RON": "cfg91", "95 RON": "cfg95", "97 RON": "cfg97" };
            const skipped = [];
            Object.keys(fieldMap).forEach(product => {
                const val = data[product];
                if (val === null || val === undefined) { skipped.push(product); return; }
                document.getElementById(fieldMap[product]).value = val.toFixed(2);
            });
            let msg = `${brand} reference figures loaded into the price fields above. Review them, then click "Save prices" to apply.`;
            if (skipped.length) msg += ` (No reference data for: ${skipped.join(', ')} — left unchanged.)`;
            showToast(msg, 'info', 8000);
        }

        /* ---------------- Nearest Station Locator ---------------- */
        let locatorMapInstance = null;
        let locatorMarkers = [];
        // Public Overpass instances; the second is a fallback when the main one is overloaded
        const OVERPASS_ENDPOINTS = [
            'https://overpass-api.de/api/interpreter',
            'https://overpass.kumi.systems/api/interpreter'
        ];

        function haversineKm(lat1, lon1, lat2, lon2) {
            const R = 6371;
            const dLat = (lat2 - lat1) * Math.PI / 180;
            const dLon = (lon2 - lon1) * Math.PI / 180;
            const a = Math.sin(dLat / 2) ** 2 +
                Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
                Math.sin(dLon / 2) ** 2;
            return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        }

        // "All / Other Brands" makes the individual brand boxes redundant, so grey them out while it's ticked
        function syncBrandFilters() {
            const boxes = [...document.querySelectorAll('#brandFilterGroup input[type="checkbox"]')];
            const all = boxes.find(b => b.value === '__ALL__');
            boxes.forEach(b => { if (b !== all) b.disabled = !!(all && all.checked); });
        }
        function getSelectedBrands() {
            const boxes = [...document.querySelectorAll('#brandFilterGroup input[type="checkbox"]')];
            if (boxes.some(b => b.value === '__ALL__' && b.checked)) return ['__ALL__'];
            return boxes.filter(b => b.checked).map(b => b.value);
        }

        function detectBrand(tags) {
            const haystack = `${tags.brand || ''} ${tags.name || ''} ${tags.operator || ''}`;
            for (const [brand, pattern] of Object.entries(BRAND_PATTERNS)) {
                if (pattern.test(haystack)) return brand;
            }
            return tags.brand || tags.operator || 'Independent / Other';
        }

        function setLocateBusy(busy) {
            const btn = document.getElementById('locateBtn');
            btn.disabled = busy;
            btn.textContent = busy ? '⏳ Searching…' : '📍 Find Nearest Stations';
        }

        function runStationLocator() {
            const statusEl = document.getElementById('locatorStatus');
            const listEl = document.getElementById('stationList');
            if (document.getElementById('locateBtn').disabled) return; // a search is already running
            const selectedBrands = getSelectedBrands();
            if (selectedBrands.length === 0) {
                statusEl.textContent = 'Select at least one brand (or "All / Other Brands") to search.';
                return;
            }
            if (!navigator.geolocation) {
                statusEl.textContent = 'Geolocation is not supported by this browser.';
                return;
            }
            setLocateBusy(true);
            statusEl.textContent = '📍 Getting your current location…';
            listEl.innerHTML = '';

            navigator.geolocation.getCurrentPosition(
                (pos) => {
                    const { latitude, longitude } = pos.coords;
                    fetchNearbyStations(latitude, longitude, selectedBrands);
                },
                (err) => {
                    const reasons = {
                        1: 'Location permission was denied. Allow location access for this site in your browser settings, then try again.',
                        2: 'Your device could not determine its position. Check that GPS/location services are on, then try again.',
                        3: 'Getting your location timed out. Try again, ideally with a better signal.'
                    };
                    statusEl.textContent = reasons[err.code] || `Could not get your location (${err.message}).`;
                    setLocateBusy(false);
                },
                { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
            );
        }

        async function queryOverpass(query) {
            let lastErr = new Error('no Overpass server reachable');
            for (const url of OVERPASS_ENDPOINTS) {
                const ctrl = new AbortController();
                const timer = setTimeout(() => ctrl.abort(), 30000);
                try {
                    const resp = await fetch(url, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                        body: 'data=' + encodeURIComponent(query),
                        signal: ctrl.signal
                    });
                    if (!resp.ok) throw new Error(`server returned ${resp.status}`);
                    const data = await resp.json();
                    // An overloaded Overpass node can answer 200 with an empty result and a "remark" instead of an error
                    if (data.remark && !(data.elements || []).length && /error|timed out|out of memory/i.test(data.remark)) {
                        throw new Error('server was overloaded');
                    }
                    return data;
                } catch (err) {
                    lastErr = err.name === 'AbortError' ? new Error('the request timed out') : err;
                } finally {
                    clearTimeout(timer);
                }
            }
            throw lastErr;
        }

        async function fetchNearbyStations(lat, lon, selectedBrands) {
            const statusEl = document.getElementById('locatorStatus');
            const listEl = document.getElementById('stationList');
            const radius = Number(document.getElementById('searchRadius').value);
            statusEl.textContent = '🔎 Searching nearby fuel stations…';

            const query = `[out:json][timeout:25];(nwr["amenity"="fuel"](around:${radius},${lat},${lon}););out center tags;`;

            try {
                const data = await queryOverpass(query);

                const wantsAll = selectedBrands.includes('__ALL__');
                const matching = (data.elements || []).map(el => {
                    const tags = el.tags || {};
                    const elLat = el.lat ?? el.center?.lat;
                    const elLon = el.lon ?? el.center?.lon;
                    if (elLat == null || elLon == null) return null;
                    return {
                        name: tags.name || tags.brand || 'Unnamed Fuel Station',
                        brand: detectBrand(tags),
                        lat: elLat,
                        lon: elLon,
                        distanceKm: haversineKm(lat, lon, elLat, elLon),
                        address: [tags['addr:street'], tags['addr:city']].filter(Boolean).join(', ')
                    };
                }).filter(s => s && (wantsAll || selectedBrands.includes(s.brand)))
                  .sort((a, b) => a.distanceKm - b.distanceKm);

                const stations = matching.slice(0, 20);

                if (stations.length === 0) {
                    statusEl.textContent = 'No matching fuel stations found in this radius. Try a larger radius or different brands.';
                    listEl.innerHTML = '';
                    hideLocatorMap();
                    return;
                }

                const capNote = matching.length > stations.length ? ` (${matching.length} matched — showing the nearest ${stations.length})` : '';
                statusEl.textContent = `Found ${stations.length} station${stations.length === 1 ? '' : 's'} within ${radius / 1000} km, sorted by distance${capNote}.`;
                renderStationList(stations);
                renderLocatorMap(lat, lon, stations);
            } catch (err) {
                statusEl.textContent = `Search failed: ${err.message}. The Overpass servers may be busy — please try again in a moment.`;
            } finally {
                setLocateBusy(false);
            }
        }

        function renderStationList(stations) {
            const listEl = document.getElementById('stationList');
            listEl.innerHTML = stations.map((s, i) => {
                const dirUrl = `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lon}`;
                return `
                <li class="station-item">
                    <div>
                        <div class="station-name">${escapeHtml(s.name)} <span class="brand-chip" style="background:${brandColor(s.brand)}; color:${brandTextColor(s.brand)}">${escapeHtml(s.brand)}</span></div>
                        <div class="station-meta">${escapeHtml(s.address) || 'Address not tagged in OpenStreetMap'}</div>
                    </div>
                    <div style="text-align:right;">
                        <div class="station-distance">${s.distanceKm.toFixed(2)} km</div>
                        <a class="station-dir-link" href="${dirUrl}" target="_blank" rel="noopener">Directions ↗</a>
                        <button type="button" class="station-map-btn" data-index="${i}">Show on map</button>
                    </div>
                </li>`;
            }).join('');
        }

        function brandColor(brand) {
            const map = { "Petron": "#1d4ed8", "Shell": "#eab308", "Caltex": "#dc2626", "SeaOil": "#16a34a",
                          "Phoenix": "#c2410c", "Unioil": "#0f766e", "Flying V": "#7c3aed" };
            return map[brand] || '#64748b';
        }
        function brandTextColor(brand) { return brand === 'Shell' ? '#0f172a' : '#ffffff'; } // white on yellow is unreadable

        function escapeHtml(str) {
            const div = document.createElement('div');
            div.textContent = str == null ? '' : String(str);
            return div.innerHTML.replace(/"/g, '&quot;');
        }

        function hideLocatorMap() {
            document.getElementById('locatorMap').style.display = 'none';
        }

        function focusStationOnMap(index) {
            const marker = locatorMarkers[index];
            if (!locatorMapInstance || !marker) return;
            locatorMapInstance.setView(marker.getLatLng(), Math.max(locatorMapInstance.getZoom(), 16));
            marker.openPopup();
            document.getElementById('locatorMap').scrollIntoView({ block: 'nearest' });
        }

        function renderLocatorMap(lat, lon, stations) {
            const mapEl = document.getElementById('locatorMap');
            mapEl.style.display = 'block';

            if (!window.L) {
                mapEl.innerHTML = '<p style="padding:1rem;color:var(--text-secondary);">Map library failed to load — showing list results only.</p>';
                return;
            }

            if (locatorMapInstance) {
                locatorMapInstance.remove();
                locatorMapInstance = null;
            }
            locatorMarkers = [];

            locatorMapInstance = L.map('locatorMap').setView([lat, lon], 13);
            // OSM's tile policy asks clients to use the single tile.openstreetmap.org host (the {s} subdomains are deprecated)
            if (location.protocol === 'file:') {
                // A page opened from disk sends no Referer, so OSM would answer every tile with "Access blocked"
                document.getElementById('locatorStatus').textContent += ' The map background needs the online (GitHub Pages) or localhost version.';
            } else {
                L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
                referrerPolicy: 'strict-origin-when-cross-origin', // OSM blocks tile requests without a Referer
                attribution: '&copy; OpenStreetMap contributors',
                maxZoom: 19
            }).addTo(locatorMapInstance);
            }

            L.circleMarker([lat, lon], { radius: 8, color: '#1e40af', fillColor: '#1e40af', fillOpacity: 0.9 })
                .addTo(locatorMapInstance)
                .bindPopup('Your location');

            // locatorMarkers[i] always matches stations[i] (used by the "Show on map" buttons)
            stations.forEach(s => {
                const marker = L.marker([s.lat, s.lon]).addTo(locatorMapInstance);
                marker.bindPopup(`<strong>${escapeHtml(s.name)}</strong><br>${escapeHtml(s.brand)}<br>${s.distanceKm.toFixed(2)} km away`);
                locatorMarkers.push(marker);
            });

            const bounds = L.latLngBounds([[lat, lon], ...stations.map(s => [s.lat, s.lon])]);
            locatorMapInstance.fitBounds(bounds, { padding: [30, 30] });

            // Leaflet needs a nudge to size correctly inside a dynamically-shown container
            setTimeout(() => locatorMapInstance && locatorMapInstance.invalidateSize(), 100);
        }
    
;
document.addEventListener('DOMContentLoaded',()=>{
const $=id=>document.getElementById(id), q=s=>document.querySelector(s), n=v=>volumeFmt.format(v);
const peso=v=>(v<0?'-₱':'₱')+currencyFmt.format(Math.abs(v));
const views={dashboard:'FIMS operations dashboard',inventory:'Fuel inventory management',variance:'Variance checker',reports:'Reports',audit:'Audit trail',stations:'Nearby stations',glossary:'Glossary and help',settings:'Settings'};
const box=q('.container'), form=$('trackerForm').closest('.card'), ledger=$('auditTable').closest('.card'),
 price=q('.price-panel'), locator=$('locateBtn').closest('.card'), tanks=$('imsMonitorRow'), foot=q('footer'), help=q('header details'), theme=$('themeToggle');
const old=[...box.children];
const side=document.createElement('aside');side.className='side';
side.innerHTML='<div class="brand">FIMS<small>Fuel Inventory Management System</small></div><nav>'+Object.entries(views).map(([k,v])=>`<button type="button" data-v="${k}">${v}</button>`).join('')+'</nav>';
const main=document.createElement('main');main.className='main';
main.innerHTML='<div class="top"><h1 id="vTitle"></h1></div>'+Object.keys(views).map(k=>`<section class="view" id="v-${k}" hidden></section>`).join('');
box.append(side,main);main.querySelector('.top').append(theme);
$('v-dashboard').innerHTML='<div class="kpis" id="kpis"></div><div id="tankSlot" style="margin-bottom:1rem"></div><div class="two"><div class="card"><h2>Sales by operations date (liters)</h2><div class="bars" id="bars"></div></div><div class="card"><h2>Stock distribution</h2><div id="dist"></div></div></div>';
$('tankSlot').append(tanks);
$('v-inventory').innerHTML='<div class="card"><h2>Tank inventory</h2><div class="table-container" id="invT"></div></div>';
$('v-inventory').append(price,help);
$('v-variance').append(form);
$('v-reports').innerHTML='<div class="card"><h2>Summary per product</h2><div class="table-container" id="repT"></div></div>';
$('v-reports').append(ledger);
$('v-audit').innerHTML='<div class="card"><h2>Activity log</h2><p class="station-meta">Saved in this browser only, so it is not tamper-proof. Records the latest 500 actions from now on.</p><div class="table-container" id="trailT"></div></div>';
$('v-stations').append(locator);main.append(foot);
old.forEach(e=>{if(e.parentNode===box)e.remove()});
const table=(head,rows,empty)=>`<table><thead><tr>${head.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${c}</td>`).join('')}</tr>`).join('')||`<tr><td colspan="${head.length}">${empty}</td></tr>`}</tbody></table>`;
const trail=()=>{try{const a=JSON.parse(storageGet('phFuelTrail'));return Array.isArray(a)?a:[]}catch(e){return []}};
function record(action,detail){storageSet('phFuelTrail',JSON.stringify([{t:new Date().toLocaleString('en-PH'),action,detail},...trail()].slice(0,500)));drawTrail();}
function drawTrail(){$('trailT').innerHTML=table(['When','Action','Details'],trail().map(x=>[x.t,x.action,x.detail].map(escapeHtml)),'No activity yet. Save a price or run a variance check.');}
function draw(){
 const db=loadDB(),logs=loadLogs(),names=Object.keys(db),stock=names.reduce((a,k)=>a+db[k].currentStock,0);
 const low=names.filter(k=>db[k].currentStock/db[k].capacity<=REORDER_SAFETY_PCT).length;
 $('kpis').innerHTML=[['#0b1f4d','Total fuel stock',n(stock)+' L'],['#c2410c','Tanks to reorder (30% or less)',low],['#b91c1c','Critical variance flags',logs.filter(l=>l.isCritical).length],['#0e7490','Net variance value',peso(logs.reduce((a,l)=>a+l.variancePHP,0))]].map(([c,l,v])=>`<div class="kpi" style="background:${c}"><span>${l}</span><b>${v}</b></div>`).join('');
 const by={};logs.forEach(l=>by[l.date]=(by[l.date]||0)+l.sales);
 const days=Object.keys(by).sort().slice(-7),max=Math.max(1,...days.map(d=>by[d]));
 $('bars').innerHTML=days.map(d=>`<div><span>${n(by[d])}</span><i style="height:${by[d]/max*75}%"></i>${escapeHtml(d.slice(5))}</div>`).join('')||'<p>No entries yet. Run a variance check to see sales here.</p>';
 let at=0;const seg=names.map(k=>{const a=at;at+=stock?db[k].currentStock/stock*100:0;return `${db[k].color} ${a}% ${at}%`});
 $('dist').innerHTML=`<div class="donut" style="background:conic-gradient(${seg})"></div>`+names.map(k=>`<div class="row"><span><span class="badge-dot" style="background:${db[k].color}"></span>${k}</span><b>${n(db[k].currentStock)} L</b></div>`).join('');
 $('invT').innerHTML=table(['Product','Stock (L)','Capacity (L)','Space left (L)','SRP','Value at SRP'],names.map(k=>{const t=db[k];return [k,n(t.currentStock),n(t.capacity),n(t.capacity-t.currentStock),peso(t.price),peso(t.currentStock*t.price)]}));
 $('repT').innerHTML=table(['Product','Entries','Sales (L)','Variance (L)','Variance value','Critical'],names.map(k=>{const p=logs.filter(l=>l.product===k),sum=f=>p.reduce((a,l)=>a+l[f],0);return [k,p.length,n(sum('sales')),n(sum('varianceVol')),peso(sum('variancePHP')),p.filter(l=>l.isCritical).length]}));
}
const _db=saveDB,_logs=saveLogs,_ims=refreshIMSDisplay,_led=renderHistoricalLedger;
saveDB=db=>{const before=loadDB();_db(db);Object.keys(db).forEach(k=>{if(before[k].price!==db[k].price)record('Price changed',`${k}: ${peso(before[k].price)} to ${peso(db[k].price)}`)});};
saveLogs=logs=>{const before=loadLogs();if(!_logs(logs))return false;const say=(a,l)=>record(a,`${l.product}, ${l.date}: sales ${n(l.sales)} L, variance ${n(l.varianceVol)} L`);logs.filter(l=>!before.some(b=>b.id===l.id)).forEach(l=>say('Entry added',l));before.filter(b=>!logs.some(l=>l.id===b.id)).forEach(l=>say('Entry deleted',l));return true;};
refreshIMSDisplay=()=>{_ims();draw();};renderHistoricalLedger=()=>{_led();draw();};
let count=0;$('clearData').addEventListener('click',()=>count=loadLogs().length,true);
$('clearData').addEventListener('click',()=>{if(count&&!loadLogs().length)record('Data wiped',count+' ledger entries removed')});
$('exportCSV').addEventListener('click',()=>{if(loadLogs().length)record('CSV exported',loadLogs().length+' entries')});
function show(v){if(!views[v])v='dashboard';history.replaceState(null,'','#'+v);Object.keys(views).forEach(k=>$('v-'+k).hidden=k!==v);side.querySelectorAll('button').forEach(b=>b.dataset.v===v?b.setAttribute('aria-current','page'):b.removeAttribute('aria-current'));$('vTitle').textContent=views[v];if(v==='stations'&&locatorMapInstance){locatorMapInstance.invalidateSize();if(locatorMarkers.length)locatorMapInstance.fitBounds(L.featureGroup(locatorMarkers).getBounds(),{padding:[30,30]});}}
side.addEventListener('click',e=>{const b=e.target.closest('button');if(b)show(b.dataset.v)});
$('v-settings').innerHTML='<form class="card" id="tolForm" style="max-width:520px"><h2>Variance tolerance</h2><div class="form-group"><label for="tol">Minimum tolerance (liters)</label><input type="number" id="tol" min="0" step="0.01" required><small class="hint">An entry is Critical when the variance is larger than both 0.5% of liters sold and this number. 0 means only the 0.5% rule applies. Saved entries keep their status. Ask your station for its policy.</small></div><button type="submit">Save setting</button></form>';
$('tol').value=Number(storageGet('phFuelTolerance'))||0;
$('tolForm').addEventListener('submit',e=>{e.preventDefault();const v=Number($('tol').value);if(!(v>=0))return;if(!storageSet('phFuelTolerance',String(v)))return warnStorageFailure();record('Tolerance changed',`${n(v)} L`);showToast('Setting saved.','success');});
const first=location.hash.slice(1);draw();drawTrail();show(first);
window.addEventListener('storage',()=>{refreshIMSDisplay();renderHistoricalLedger();if(['deliveries','sales'].every(i=>!parseQty($(i).value))&&!$('physicalDip').value)updateLivePriceLabel();else updateRateBadge();drawTrail();});
// tank capacity
const cap=document.createElement('form');cap.className='card price-grid-inputs';
cap.innerHTML='<h2 style="grid-column:1/-1">Tank capacity (liters)</h2>'+Object.entries(loadDB()).map(([k,t])=>`<div><label>${k}<input type="text" inputmode="decimal" required data-k="${k}" value="${n(t.capacity)}"></label></div>`).join('')+'<button type="submit">Save capacity</button>';
$('v-inventory').append(cap);
cap.addEventListener('submit',e=>{e.preventDefault();const db=loadDB(),all=[...cap.querySelectorAll('input')];
 if(all.some(i=>!(parseQty(i.value)>0)||parseQty(i.value)<db[i.dataset.k].currentStock))return showToast('Capacity cannot be lower than the current stock.','error');
 const ch=JSON.parse(storageGet('phFuelCharts')||'{}');
 if(all.some(i=>ch[i.dataset.k]?.length&&parseQty(i.value)<ch[i.dataset.k].at(-1)[1]))return showToast('Capacity cannot be lower than the tank\u2019s calibration chart.','error');
 const changed=all.filter(i=>db[i.dataset.k].capacity!==parseQty(i.value));changed.forEach(i=>db[i.dataset.k].capacity=parseQty(i.value));saveDB(db);refreshIMSDisplay();
 changed.forEach(i=>record('Capacity changed',`${i.dataset.k}: ${n(parseQty(i.value))} L`));showToast('Tank capacity saved.','success');});
// backup and restore
const act=ledger.querySelector('.actions');
act.insertAdjacentHTML('beforeend','<button type="button" class="btn-sec" id="bk">Download backup</button><button type="button" class="btn-sec" id="rs">Restore backup</button><input type="file" id="rsFile" accept=".json" hidden>');
$('bk').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify({db:loadDB(),logs:loadLogs(),trail:trail(),charts:JSON.parse(storageGet('phFuelCharts')||'{}'),tolerance:storageGet('phFuelTolerance')||'0'})],{type:'application/json'}));a.download=`FIMS_backup_${localDateISO()}.json`;a.click();};
$('rs').onclick=()=>$('rsFile').click();
$('rsFile').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;
 try{const d=JSON.parse(await f.text());const num=v=>Number.isFinite(v)&&v>=0;
  if(!d.db||!Array.isArray(d.logs)||!PRODUCT_KEYS.every(k=>d.db[k]&&d.db[k].price>0&&d.db[k].capacity>0&&num(d.db[k].currentStock))||!d.logs.every(l=>l&&typeof l.id==='string'&&typeof l.date==='string'&&typeof l.product==='string'&&[l.sales,l.varianceVol,l.variancePHP].every(Number.isFinite)))throw 0;
  if(!confirm('Replace all current data with this backup?'))return;
  const ok=storageSet('fuelTrackerLogs',JSON.stringify(d.logs))&&storageSet('phFuelDB',JSON.stringify(d.db))&&storageSet('phFuelTrail',JSON.stringify(d.trail||[]));
  if(!ok)return warnStorageFailure();if(d.tolerance!==undefined)storageSet('phFuelTolerance',String(Number(d.tolerance)||0));record('Backup restored',f.name);if(d.charts)storageSet('phFuelCharts',JSON.stringify(d.charts));location.reload();
 }catch(x){showToast('That file is not a valid FIMS backup.','error');}};
});
;
document.addEventListener('DOMContentLoaded',()=>{
const pages={dashboard:'A quick look at your tanks. The cards count tanks at 30% or less, entries flagged Critical, and the total peso value of all variances.',
inventory:'Check stock and space left, update pump prices (usually Tuesdays, 6:00 AM) and set tank capacities.',
variance:'Do this at the end of a shift or day. Enter the figures from top to bottom, then save.',
reports:'Totals per product and every saved entry. Download a backup regularly: your data is kept only in this browser.',
settings:'Change how FIMS flags variances.',
audit:'Shows what was changed and when, such as entries, prices and capacities.',
stations:'Choose brands and a radius, then allow location access. Needs an internet connection.'};
Object.entries(pages).forEach(([k,t])=>{const e=document.createElement('p');e.className='page-hint';e.textContent=t;document.getElementById('v-'+k).prepend(e);});
const fields={logDate:'The day these sales happened, not necessarily today.',fuelType:'Choose this first. Changing it clears the figures below.',
srp:'Filled with the current price. For a past date, type the price used on that day.',
startInv:'Stock at the start. Filled from the reading before the chosen date and shift.',deliveries:'Liters received from tankers. Enter 0 if none.',
sales:'Liters sold, based on the pump totalizer readings.',physicalDip:'Liters actually in the tank, as measured. Variance = this minus (opening + deliveries − sales). A minus means fuel is missing.'};
Object.entries(fields).forEach(([id,t])=>{const i=document.getElementById(id),h=document.createElement('small');h.className='hint';h.id=id+'Hint';h.textContent=t;i.after(h);i.setAttribute('aria-describedby',h.id);});
});
;
document.addEventListener('DOMContentLoaded',()=>{
const $=id=>document.getElementById(id),f=v=>volumeFmt.format(v);
$('summaryStrip').insertAdjacentHTML('beforebegin','<div id="filters" class="ref-controls"><div class="form-group"><label for="from">From</label><input type="date" id="from"></div><div class="form-group"><label for="to">To</label><input type="date" id="to"></div><div class="form-group"><label for="fp">Product</label><select id="fp"><option value="">All products</option>'+Object.keys(loadDB()).map(k=>`<option>${k}</option>`).join('')+'</select></div><button type="button" class="btn-sec" id="print">Print report</button></div><p class="hint" id="shown"></p>');
document.querySelector('#v-dashboard .two').insertAdjacentHTML('afterend','<div class="card" style="margin-top:1rem"><h2>Variance trend (liters)</h2><div class="bars" id="trend"></div><small class="hint">Net variance per day, last 7 recorded days. Red means short, green means over.</small></div>');
function extra(){
 const logs=loadLogs(),from=$('from').value,to=$('to').value,prod=$('fp').value,rows=$('ledgerBody').rows;
 let count=0,sales=0,vol=0,php=0;
 logs.forEach((l,i)=>{const ok=(!from||l.date>=from)&&(!to||l.date<=to)&&(!prod||l.product===prod);if(rows[i])rows[i].hidden=!ok;if(ok){count++;sales+=l.sales;vol+=l.varianceVol;php+=l.variancePHP;}});
 $('shown').textContent=`Showing ${count} of ${logs.length} entries: sales ${f(sales)} L, variance ${f(vol)} L, value ${php<0?'-':''}₱${currencyFmt.format(Math.abs(php))}. Totals and tables follow these filters.`;
 const seen=logs.filter((l,i)=>!rows[i]?.hidden);renderSummaryStrip(seen);
 const rb=$('repT').querySelector('tbody');
 if(rb)[...rb.rows].forEach(r=>{const k=r.cells[0].textContent,p=seen.filter(l=>l.product===k),sum=x=>p.reduce((a,l)=>a+l[x],0),v=sum('variancePHP');r.hidden=!!prod&&k!==prod;[p.length,f(sum('sales')),f(sum('varianceVol')),(v<0?'-₱':'₱')+currencyFmt.format(Math.abs(v)),p.filter(l=>l.isCritical).length].forEach((x,i)=>r.cells[i+1].textContent=x);});
 const by={};logs.forEach(l=>by[l.date]=(by[l.date]||0)+l.varianceVol);
 const days=Object.keys(by).sort().slice(-7),max=Math.max(1,...days.map(d=>Math.abs(by[d])));
 $('trend').innerHTML=days.map(d=>`<div><span>${f(by[d])}</span><i style="height:${Math.abs(by[d])/max*75}%;background:${by[d]<0?'#dc2626':'#15803d'}"></i>${escapeHtml(d.slice(5))}</div>`).join('')||'<p>No entries yet.</p>';
 const db=loadDB(),cards=document.querySelectorAll('.tank-card');
 Object.keys(db).forEach((k,i)=>{if(!cards[i])return;cards[i].querySelector('.days')?.remove();
  const mine=logs.filter(l=>l.product===k),d=[...new Set(mine.map(l=>l.date))].sort().slice(-7);
  const avg=d.length?mine.filter(l=>d.includes(l.date)).reduce((a,l)=>a+l.sales,0)/d.length:0;
  cards[i].insertAdjacentHTML('beforeend',`<small class="hint days">${avg>0?`About ${Math.floor(db[k].currentStock/avg).toLocaleString('en-PH')} days of stock left (average of ${d.length} recorded day${d.length>1?'s':''})`:'Days of stock left: needs sales entries'}</small>`);});
}
const a=renderHistoricalLedger,b=refreshIMSDisplay;
renderHistoricalLedger=()=>{a();extra();};refreshIMSDisplay=()=>{b();extra();};
['from','to','fp'].forEach(id=>$(id).addEventListener('change',extra));
$('print').addEventListener('click',()=>window.print());
extra();
});
;
document.addEventListener('DOMContentLoaded',()=>{
const abbr=[['FIMS','Fuel Inventory Management System, the name of this app.'],['SRP','Suggested Retail Price: the price per liter used to value fuel.'],['PH','Philippines.'],['UST','Underground Storage Tank, where the station keeps its fuel.'],['RON','Research Octane Number, the grade of gasoline (91, 95, 97).'],['L','Liter.'],['₱ / PHP','Philippine peso.'],['DOE','Department of Energy.'],['CSV','A spreadsheet file that opens in Excel or Google Sheets.'],['JSON','The file type used for FIMS backups.'],['PDF','A file format for sharing or printing documents.']];
const terms=[['Opening stock','Liters in the tank at the start of the day or shift.'],['Deliveries','Liters received from a tanker truck.'],['Pump sales','Liters sold through the pumps.'],['Totalizer','The pump counter that records all liters dispensed.'],['Dipstick reading','Liters actually in the tank, measured by hand.'],['Expected book stock','Opening stock plus deliveries, less pump sales.'],['Variance','Dipstick reading less expected book stock. Negative means short.'],['Critical','A variance larger than 0.5% of the liters sold.'],['Priority Order Alert','The tank is at 30% or less. Time to order.'],['Audit trail','A record of changes and when they were made.'],['Calibration chart','A table that converts dipstick depth (cm) to liters for one tank.'],['Water-finding paste','Paste on the dipstick that changes color where it touches water.'],['Backup','A copy of your data that you can restore later.']];
const list=(t,a)=>`<div class="card" style="margin-bottom:1rem"><h2>${t}</h2><dl>${a.map(([k,v])=>`<div class="term"><dt><b>${k}</b></dt><dd>${v}</dd></div>`).join('')}</dl></div>`;
document.getElementById('v-glossary').innerHTML='<p class="page-hint">New to FIMS? Start with the three steps below, or search for a word you do not know.</p><div class="card" style="margin-bottom:1rem"><h2>Getting started</h2><ol style="padding-left:1.2rem"><li>Set the current prices in Fuel inventory management.</li><li>At the end of a shift, fill in the Variance checker and save.</li><li>Review results in Reports and download a backup.</li></ol></div><div class="form-group"><label for="find">Search the glossary</label><input type="search" id="find" placeholder="e.g. UST or variance"></div>'+list('Abbreviations',abbr)+list('Terms',terms)+'<p class="hint" id="none" hidden>No match. Try a shorter word.</p>';
document.getElementById('find').addEventListener('input',e=>{const q=e.target.value.trim().toLowerCase();let n=0;document.querySelectorAll('.term').forEach(t=>{t.hidden=!t.textContent.toLowerCase().includes(q);if(!t.hidden)n++;});document.getElementById('none').hidden=n>0;});
});
;
document.addEventListener('DOMContentLoaded',()=>{
const $=id=>document.getElementById(id);
const charts=()=>{try{const all=JSON.parse(storageGet('phFuelCharts'))||{};return Object.fromEntries(Object.entries(all).filter(([,c])=>Array.isArray(c)&&c.length>1&&c.every(r=>Array.isArray(r)&&r.every(Number.isFinite))))}catch(e){return {}}};
function liters(c,cm){ if(cm===0)return 0; if(cm<c[0][0]||cm>c[c.length-1][0])return NaN;
 const i=Math.max(1,c.findIndex(r=>r[0]>=cm)),[a,x]=c[i-1],[b,y]=c[i];return x+(y-x)*(cm-a)/(b-a);}
function convert(){
 const c=charts()[$('fuelType').value],d=$('depth'),out=$('physicalDip'),msg=$('depthMsg');
 d.disabled=!c;out.readOnly=false;
 if(!c){msg.textContent='No chart for this tank yet. Add one in Fuel inventory management, or type the liters below.';return;}
 msg.textContent=`Chart covers ${c[0][0]} to ${c[c.length-1][0]} cm. Liters fill in automatically.`;
 if(d.value==='')return;
 out.readOnly=true;const w=Number($('water').value||0),v=liters(c,+d.value)-liters(c,w);
 if($('water').value===''){out.value='';msg.textContent='Enter the water level too (0 if none).';}
 else if((w>0&&w<c[0][0])||(+d.value>0&&+d.value<c[0][0])){out.value='';msg.textContent=`The chart starts at ${c[0][0]} cm, so lower readings cannot be converted. Add readings from near 0 cm to this tank\u2019s chart.`;}
 else if(!(v>=0)||w>+d.value){out.value='';msg.textContent='Reading is outside the chart, or water is higher than the depth.';}
 else{out.value=volumeFmt.format(round2(v));msg.textContent=w>0?'Water detected: it is subtracted from the liters. Report it and have the tank checked before selling.':'Converted using this tank\u2019s chart.';}
}
['depth','water'].forEach(id=>$(id).addEventListener('input',convert));
const clear=()=>{$('depth').value=$('water').value=$('physicalDip').value='';convert();};
$('fuelType').addEventListener('change',clear);
const orig=resetFormToDefaults;resetFormToDefaults=()=>{orig();clear();};
const card=document.createElement('div');card.className='card';
card.innerHTML='<h2>Tank calibration charts</h2><p class="hint">Use the chart made for this exact tank. Paste one line per reading: depth in cm, then liters (for example, copied from two Excel columns).</p><div class="form-group"><label for="cTank">Tank</label><select id="cTank">'+Object.keys(loadDB()).map(k=>`<option>${k}</option>`).join('')+'</select></div><textarea id="cText" rows="8" style="width:100%;background:var(--input-bg);color:var(--text);border:1px solid var(--border);border-radius:6px;padding:.5rem" aria-label="Calibration chart rows"></textarea><button type="button" id="cSave" style="width:auto">Save chart</button><p class="hint" id="cMsg"></p>';
$('v-inventory').append(card);
const load=()=>{const c=charts()[$('cTank').value];$('cText').value=c?c.map(r=>r.join('\t')).join('\n'):'';$('cMsg').textContent=c?`${c.length} readings saved.`:'No chart saved for this tank.';};
$('cTank').addEventListener('change',load);
$('cSave').addEventListener('click',()=>{
 const tank=$('cTank').value,rows=[],say=t=>$('cMsg').textContent=t;
 const lines=$('cText').value.split('\n');
 for(let i=0;i<lines.length;i++){const line=lines[i].replace(/"/g,'').trim();if(!line||(i===0&&!/^\d/.test(line)))continue;
  const m=line.match(/^(\d+(?:\.\d+)?)\s*[,;\s]\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)$/);
  if(!m)return say(`Line ${i+1} is not "depth, liters". Nothing was saved.`);
  const r=[+m[1],+m[2].replace(/,/g,'')],last=rows[rows.length-1];
  if(last&&(r[0]<=last[0]||r[1]<last[1]))return say(`Line ${i+1}: depth must increase and liters must not go down. Nothing was saved.`);
  rows.push(r);}
 if(rows.length<2)return say('Add at least two readings.');
 if(rows[rows.length-1][1]>loadDB()[tank].capacity)return say('The chart goes above the tank capacity. Correct the capacity first.');
 const all=charts();all[tank]=rows;if(!storageSet('phFuelCharts',JSON.stringify(all)))return warnStorageFailure();
 say(`${rows.length} readings saved.`);convert();
});
load();convert();
});
;
document.addEventListener('DOMContentLoaded',()=>{
const sel=document.getElementById('fuelType'),form=document.getElementById('trackerForm'),card=form.closest('.card');
form.insertAdjacentHTML('afterbegin','<div id="fuelBanner" aria-live="polite"></div>');
const map=FUEL_COLORS;
function paint(){const c=map[sel.value];if(!c)return;['--fuel','--fuel-fill','--fuel-text'].forEach((v,i)=>card.style.setProperty(v,c[i]));document.getElementById('fuelBanner').textContent='You are entering: '+sel.value;}
sel.addEventListener('change',paint);paint();
});
;
document.addEventListener('DOMContentLoaded',()=>{
const C=Object.fromEntries(Object.entries(FUEL_COLORS).map(([k,v])=>[k,v[0]]));
const $=id=>document.getElementById(id);
function mark(el,name){if(!el)return;if(C[name]){el.dataset.fuel=name;el.style.setProperty('--edge',C[name]);}else{delete el.dataset.fuel;}}
function paint(){
 document.querySelectorAll('.tank-card').forEach(c=>mark(c,c.querySelector('.tank-title').textContent.trim()));
 document.querySelectorAll('.main tbody tr').forEach(r=>mark(r,[...r.cells].slice(0,2).map(c=>c.textContent.trim()).find(t=>C[t])));
 Object.entries({cfgDiesel:'Diesel',cfg91:'91 RON',cfg95:'95 RON',cfg97:'97 RON'}).forEach(([id,n])=>mark($(id),n));
 document.querySelectorAll('input[data-k]').forEach(i=>mark(i,i.dataset.k));
 mark($('cTank'),$('cTank')?.value);mark($('cText'),$('cTank')?.value);mark($('fp'),$('fp')?.value);
}
new MutationObserver(paint).observe(document.querySelector('.main'),{childList:true,subtree:true});
['cTank','fp'].forEach(id=>$(id)?.addEventListener('change',paint));
paint();
});
;
document.addEventListener('DOMContentLoaded',()=>{
const $=id=>document.getElementById(id),root=document.documentElement;
const P={light:{gray:['Soft gray','#d9dee5','#e8ebf0','#f4f5f7'],cream:['Warm cream','#e9e1cf','#f4eedf','#fbf7ec'],mint:['Mint','#d5e4dc','#e6efe9','#f3f8f5'],sky:['Sky blue','#d3e0ee','#e4edf6','#f2f6fb']},
dark:{navy:['Navy','#0b1224','#1e293b','#0f172a'],charcoal:['Charcoal','#16181d','#23262d','#1b1d23'],forest:['Forest','#0c1a15','#162a22','#10211b'],plum:['Plum','#17111f','#271e33','#1d1627']}};
const hex=a=>'#'+a.map(v=>Math.round(v).toString(16).padStart(2,'0')).join('');
const rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
const mix=(h,to,t)=>hex(rgb(h).map(v=>v+(to-v)*t));
const lum=h=>{const[r,g,b]=rgb(h);return (.2126*r+.7152*g+.0722*b)/255};
const mode=()=>root.getAttribute('data-theme')==='dark'?'dark':'light';
const get=k=>storageGet(`phFuel_${k}_${mode()}`)||'';
const set=(k,v)=>storageSet(`phFuel_${k}_${mode()}`,v);
const okHex=v=>/^#[0-9a-f]{6}$/i.test(v);
$('themeToggle').insertAdjacentHTML('beforebegin','<div class="themes"><label for="palette" style="margin:0">Theme</label><select id="palette"></select><input type="color" id="picker" aria-label="Pick a background color" title="Background color"><label for="headPick" style="margin:0">Headers</label><input type="color" id="headPick" title="Header color"><button type="button" class="btn-sec" id="themeReset">Reset</button></div>');
const box=document.querySelector('.themes');box.style.marginLeft='auto';box.style.marginRight='.5rem';
function apply(){
 const m=mode(),dark=m==='dark',list=P[m],first=Object.keys(list)[0];
 let pick=get('palette')||first;if(pick!=='custom'&&!list[pick])pick=first;
 const custom=okHex(get('custom'))?get('custom'):(dark?'#1a2440':'#dbe4d5');
 let base=custom;while(dark?lum(base)>.14:lum(base)<.8)base=mix(base,dark?0:255,.15);
 const c=pick==='custom'?(dark?[base,mix(base,255,.08),mix(base,0,.15)]:[base,mix(base,255,.4),mix(base,255,.7)]):list[pick].slice(1);
 const edge=dark?255:0;
 ['--background','--surface','--input-bg','--field-bg','--border','--track'].forEach((n,i)=>root.style.setProperty(n,[...c,c[2],mix(c[0],edge,.16),mix(c[0],edge,.1)][i]));
 let head=okHex(get('head'))?get('head'):(dark?'#60a5fa':'#1d4ed8'),shown=head;
 while(dark?lum(shown)<.55:lum(shown)>.4)shown=mix(shown,edge,.15);
 root.style.setProperty('--head',shown);
 $('palette').innerHTML=Object.entries(list).map(([k,v])=>`<option value="${k}">${v[0]}</option>`).join('')+'<option value="custom">Custom color</option>';
 $('palette').value=pick;$('picker').value=custom;$('headPick').value=head;
}
$('palette').addEventListener('change',e=>{set('palette',e.target.value);apply();});
$('picker').addEventListener('input',e=>{set('custom',e.target.value);set('palette','custom');apply();});
$('headPick').addEventListener('input',e=>{set('head',e.target.value);apply();});
$('themeReset').addEventListener('click',()=>{['palette','custom','head'].forEach(k=>set(k,''));apply();});
new MutationObserver(apply).observe(root,{attributes:true,attributeFilter:['data-theme']});
apply();
});
;
document.addEventListener('DOMContentLoaded',()=>{
const orig=refreshIMSDisplay;
refreshIMSDisplay=()=>{orig();const db=loadDB();document.querySelectorAll('input[data-k]').forEach(i=>{if(i!==document.activeElement)i.value=volumeFmt.format(db[i.dataset.k].capacity);});};
['logDate','shift'].forEach(id=>document.getElementById(id).addEventListener('change',updateLivePriceLabel));
});

;
/* Weekly price update, read from prices.json (edit that file every Tuesday) */
document.addEventListener('DOMContentLoaded', () => {
    const ids = { 'Diesel': 'cfgDiesel', '91 RON': 'cfg91', '95 RON': 'cfg95', '97 RON': 'cfg97' };
    const form = document.getElementById('priceConfigForm');
    const old = form.nextElementSibling;
    const box = document.createElement('div');
    box.className = 'ref-note';
    box.innerHTML = '<strong>This week’s announced price change</strong><div id="wkBody">Loading…</div><button type="button" class="btn-sec" id="wkApply" disabled>Fill suggested SRP</button> <button type="button" class="btn-sec" id="wkRefresh">Check for update</button>';
    form.after(box);
    const wrap = document.createElement('details');
    wrap.className = 'workflow-details';
    wrap.innerHTML = '<summary>Old brand price snapshot (March 2026, out of date)</summary>';
    old.before(wrap); wrap.append(old);
    const $ = id => document.getElementById(id);
    let data = null;
    async function load() {
        $('wkApply').disabled = true;
        try {
            const res = await fetch('prices.json', { cache: 'no-store' });
            if (!res.ok) throw new Error();
            const d = await res.json();
            const valid = /^\d{4}-\d{2}-\d{2}$/.test(d.effective) && Object.keys(ids).every(k => Number.isFinite(d.change?.[k]) && d.range?.[k]?.every(Number.isFinite));
            if (!valid) throw new Error();
            data = d;
            const age = Math.floor((new Date(localDateISO()) - new Date(d.effective)) / 86400000);
            $('wkBody').innerHTML = `<p>Effective ${escapeHtml(d.effective)}${age >= 7 ? ' <strong class="text-danger">(may be outdated)</strong>' : ''}</p>`
                + Object.keys(ids).map(k => `<div>${k}: ${d.change[k] < 0 ? '-' : '+'}₱${Math.abs(d.change[k]).toFixed(2)} (market range ₱${d.range[k][0].toFixed(2)} to ₱${d.range[k][1].toFixed(2)})</div>`).join('')
                + `<p>${escapeHtml(d.note || '')}${/^https:\/\//.test(d.source) ? ` <a href="${escapeHtml(d.source)}" target="_blank" rel="noopener">Source</a>` : ''}</p>`;
            $('wkApply').disabled = false;
        } catch (e) {
            data = null;
            $('wkBody').textContent = 'Could not load prices.json. It needs the online (GitHub Pages) or localhost version. You can still type prices above.';
        }
    }
    $('wkRefresh').addEventListener('click', load);
    $('wkApply').addEventListener('click', () => {
        const applied = storageGet('phFuelApplied') === data.effective;
        if (!confirm(applied ? 'This change was already filled in and saved once. Applying it again would count it twice. Continue?'
            : 'Add this change to your SAVED prices? Do this only if they are last week’s prices.')) return;
        const db = loadDB();
        Object.entries(ids).forEach(([k, id]) => { $(id).value = Math.max(0.01, db[k].price + data.change[k]).toFixed(2); });
        form.dataset.pending = data.effective;
        showToast('Suggested prices filled in. Edit if needed, then click Save prices.', 'info');
    });
    form.addEventListener('submit', () => { if (form.dataset.pending) { storageSet('phFuelApplied', form.dataset.pending); delete form.dataset.pending; } });
    load();
});
;
/* Theme controls live in Settings; remind the user to back up */
document.addEventListener('DOMContentLoaded', () => {
    const $ = id => document.getElementById(id);
    const themes = document.querySelector('.themes'), toggle = $('themeToggle');
    const card = document.createElement('div');
    card.className = 'card';
    card.style.cssText = 'max-width:520px;margin-bottom:1rem';
    card.innerHTML = '<h2>Theme</h2><p class="hint" style="margin-bottom:.75rem">Light and dark mode each keep their own colors.</p>';
    card.append(toggle, themes);
    themes.style.margin = '.75rem 0 0';
    toggle.style.border = '1px solid var(--border)';
    $('tolForm').before(card);

    const note = document.createElement('p');
    note.className = 'page-hint';
    $('kpis').before(note);
    function remind() {
        const last = Number(storageGet('phFuelLastBackup'));
        note.hidden = !loadLogs().length || Date.now() - last < 7 * 86400000;
        note.textContent = last ? 'Your last backup is more than 7 days old. Download one in Reports.' : 'You have no backup yet. Download one in Reports.';
    }
    $('bk').addEventListener('click', () => { storageSet('phFuelLastBackup', String(Date.now())); remind(); });
    const orig = renderHistoricalLedger;
    renderHistoricalLedger = () => { orig(); remind(); };
    remind();
});
