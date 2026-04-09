// ── InvestTrack Popup Controller ─────────────────────────────────────
// Manages watchlist rendering, drag-reorder, alert config, and settings.

(() => {
    'use strict';

    // ── DOM References ───────────────────────────────────────────────────
    const $ = (s) => document.querySelector(s);
    const $$ = (s) => document.querySelectorAll(s);

    const elWatchlist = $('#watchlist');
    const elWatchlistEmpty = $('#watchlist-empty');
    const elTrendsList = $('#trends-list');
    const elTrendsEmpty = $('#trends-empty');
    const elAlertsList = $('#alerts-list');
    const elAlertsEmpty = $('#alerts-empty');
    const elAlertBadge = $('#alert-badge');
    const elInputSymbol = $('#input-symbol');
    const elBtnAdd = $('#btn-add');
    const elBtnRefresh = $('#btn-refresh');
    const elBtnAlerts = $('#btn-alerts');
    const elBtnSettings = $('#btn-settings');
    const elBtnClearAlerts = $('#btn-clear-alerts');

    // Settings modal
    const elSettingsOverlay = $('#settings-overlay');
    const elBtnCloseSett = $('#btn-close-settings');
    const elInputApiKey = $('#input-apikey');
    const elBtnSaveKey = $('#btn-save-apikey');
    const elApiKeyStatus = $('#apikey-status');

    // Alert config modal
    const elAlertOverlay = $('#alert-config-overlay');
    const elBtnCloseAlert = $('#btn-close-alert-config');
    const elAlertSymbol = $('#alert-config-symbol');
    const elAlertValue = $('#input-alert-value');
    const elAlertPrefix = $('#alert-input-prefix');
    const elAlertDesc = $('#alert-description');
    const elBtnSaveAlert = $('#btn-save-alert');
    const elBtnRemoveAlert = $('#btn-remove-alert');
    const elModeBtns = $$('.mode-btn');

    // Tabs
    const tabs = $$('.tab');
    const panels = $$('.panel');

    let currentAlertSymbol = null;
    let currentAlertMode = 'price'; // 'price' | 'percent'
    let lastSeenAlertCount = 0;

    // ── Init ─────────────────────────────────────────────────────────────
    async function init() {
        await renderWatchlist();
        await renderAlerts();
        await loadSettings();
        bindEvents();
    }

    // ── Tab Switching ────────────────────────────────────────────────────
    function switchTab(tabName) {
        tabs.forEach(t => t.classList.toggle('active', t.dataset.tab === tabName));
        panels.forEach(p => p.classList.toggle('active', p.id === `panel-${tabName}`));
    }

    // ── Watchlist Rendering ──────────────────────────────────────────────
    async function renderWatchlist() {
        const data = await chrome.storage.local.get(['watchlist']);
        const watchlist = data.watchlist || [];

        elWatchlistEmpty.classList.toggle('hidden', watchlist.length > 0);
        elWatchlist.innerHTML = '';

        watchlist.forEach((item, idx) => {
            const li = document.createElement('li');
            li.className = `watchlist-item ${getChangeClass(item.change)}`;
            li.draggable = true;
            li.dataset.index = idx;

            const changeVal = item.change != null ? item.change.toFixed(2) : '—';
            const changePct = item.changePct || '—';
            const sym = getCurrencySymbol(item.symbol, item.currency);
            const priceStr = item.price != null && item.price !== 0 ? `${sym}${item.price.toFixed(2)}` : (item.error ? 'Error' : '—');
            const updatedStr = item.error ? `<span class="error-text">${item.error}</span>` : (item.lastUpdated ? formatTime(item.lastUpdated) : 'Not updated');
            const changeSign = item.change > 0 ? '+' : '';

            li.innerHTML = `
        <div class="drag-handle" title="Drag to reorder">
          <span></span><span></span><span></span>
        </div>
        <div class="stock-info">
          <div class="stock-symbol">${escHtml(item.symbol)}</div>
          <div class="stock-updated">${updatedStr}</div> 
        </div>
        <div class="stock-price-block">
          <div class="stock-price ${item.change > 0 ? 'up' : (item.change < 0 ? 'down' : '')}">${priceStr}</div>
          <div class="stock-change ${item.change > 0 ? 'up' : (item.change < 0 ? 'down' : '')}">
            ${changeSign}${changeVal} (${changePct})
          </div>
        </div>
        <div class="item-actions">
          <button class="action-btn btn-edit" title="Edit symbol">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
            </svg>
          </button>
          <button class="action-btn btn-alert ${item.alertEnabled ? 'alert-active' : ''}" title="Set alerts">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
          </button>
          <button class="action-btn btn-delete" title="Remove">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      `;

            // Event listeners
            li.querySelector('.btn-delete').addEventListener('click', (e) => {
                e.stopPropagation();
                removeStock(idx);
            });
            li.querySelector('.btn-edit').addEventListener('click', (e) => {
                e.stopPropagation();
                editStock(idx);
            });
            li.querySelector('.btn-alert').addEventListener('click', (e) => {
                e.stopPropagation();
                openAlertConfig(item.symbol);
            });

            elWatchlist.appendChild(li);
        });

        bindDragEvents();
    }

    // ── Trends Rendering ──────────────────────────────────────────────────
    async function renderTrends() {
        const data = await chrome.storage.local.get(['watchlist']);
        const watchlist = data.watchlist || [];

        elTrendsEmpty.classList.toggle('hidden', watchlist.length > 0);
        elTrendsList.innerHTML = '';

        watchlist.forEach(item => {
            const li = document.createElement('li');
            li.className = 'trend-item';

            const t30Cls = item.trend30 ? (item.trend30.includes('Up') ? 'up' : 'down') : 'hidden';
            const t60Cls = item.trend60 ? (item.trend60.includes('Up') ? 'up' : 'down') : 'hidden';

            li.innerHTML = `
                <div class="stock-symbol">${escHtml(item.symbol)}</div>
                <div class="trend-badge ${t30Cls}">30D ${item.trend30 || '—'}</div>
                <div class="trend-badge ${t60Cls}">60D ${item.trend60 || '—'}</div>
            `;
            elTrendsList.appendChild(li);
        });
    }

    // ── Alerts Rendering ─────────────────────────────────────────────────
    async function renderAlerts() {
        const data = await chrome.storage.local.get(['triggeredAlerts']);
        const alerts = (data.triggeredAlerts || []).slice().reverse(); // newest first

        elAlertsEmpty.classList.toggle('hidden', alerts.length > 0);
        elBtnClearAlerts.classList.toggle('hidden', alerts.length === 0);
        elAlertsList.innerHTML = '';

        // Update badge
        if (alerts.length > lastSeenAlertCount) {
            const newCount = alerts.length - lastSeenAlertCount;
            elAlertBadge.textContent = newCount > 99 ? '99+' : newCount;
            elAlertBadge.classList.remove('hidden');
        }

        alerts.forEach(a => {
            const li = document.createElement('li');
            li.className = 'alert-item';

            const badgeClass = a.type.includes('trend') ? 'trend-alert'
                : a.type.includes('low') ? 'low-alert'
                    : 'price-alert';
            const badgeLabel = a.type.replace(/-/g, ' ').replace(/d /g, 'D ').toUpperCase();

            li.innerHTML = `
        <div class="alert-header">
          <span class="alert-type-badge ${badgeClass}">${badgeLabel}</span>
          <span class="alert-symbol">${escHtml(a.symbol)}</span>
          <span class="alert-time">${formatTime(a.timestamp)}</span>
        </div>
        <div class="alert-message">${escHtml(a.message)}</div>
      `;
            elAlertsList.appendChild(li);
        });
    }

    // ── Settings ─────────────────────────────────────────────────────────
    async function loadSettings() {
        const data = await chrome.storage.local.get(['apiKey']);
        if (data.apiKey) {
            elInputApiKey.value = data.apiKey;
        }
    }

    // ── Event Bindings ───────────────────────────────────────────────────
    function bindEvents() {
        // Tabs
        tabs.forEach(t => t.addEventListener('click', () => {
            const tabName = t.dataset.tab;
            switchTab(tabName);

            if (tabName === 'trends') {
                renderTrends();
            } else if (tabName === 'alerts') {
                // Mark alerts as seen
                chrome.storage.local.get(['triggeredAlerts'], d => {
                    lastSeenAlertCount = (d.triggeredAlerts || []).length;
                    elAlertBadge.classList.add('hidden');
                });
            }
        }));

        // Add stock
        elBtnAdd.addEventListener('click', addStock);
        elInputSymbol.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') addStock();
        });

        // Refresh
        elBtnRefresh.addEventListener('click', async () => {
            console.log('[InvestTrack] Manual refresh requested');
            elBtnRefresh.classList.add('spinning');
            const originalTitle = elBtnRefresh.title;
            elBtnRefresh.title = 'Refreshing...';
            try {
                const response = await chrome.runtime.sendMessage({ action: 'manualRefresh' });
                console.log('[InvestTrack] Manual refresh response:', response);
                await renderWatchlist();
                await renderAlerts();
            } catch (e) {
                console.error('[InvestTrack] Refresh message failed:', e);
            }
            elBtnRefresh.classList.remove('spinning');
            elBtnRefresh.title = originalTitle;
        });

        // Alerts tab shortcut
        elBtnAlerts.addEventListener('click', () => switchTab('alerts'));

        elBtnSettings.addEventListener('click', () => {
            elInputApiKey.value = '';
            elSettingsOverlay.classList.remove('hidden');
        });
        elBtnCloseSett.addEventListener('click', () => {
            elInputApiKey.value = '';
            elSettingsOverlay.classList.add('hidden');
        });
        elSettingsOverlay.addEventListener('click', (e) => {
            if (e.target === elSettingsOverlay) {
                elInputApiKey.value = '';
                elSettingsOverlay.classList.add('hidden');
            }
        });

        elBtnSaveKey.addEventListener('click', async () => {
            const key = elInputApiKey.value.trim();
            if (!key) {
                showStatus(elApiKeyStatus, 'Please enter a key', 'error');
                return;
            }
            await chrome.storage.local.set({ apiKey: key });
            elInputApiKey.value = '';
            showStatus(elApiKeyStatus, 'API key saved ✓', 'success');
        });

        const elBtnTestApi = $('#btn-test-api');
        elBtnTestApi.addEventListener('click', async () => {
            let key = elInputApiKey.value.trim();
            if (!key) {
                const data = await chrome.storage.local.get(['apiKey']);
                key = data.apiKey;
            }

            if (!key) {
                showStatus(elApiKeyStatus, 'Enter a key or save focus first', 'error');
                return;
            }

            elBtnTestApi.disabled = true;
            elBtnTestApi.textContent = 'Testing...';
            showStatus(elApiKeyStatus, 'Testing connection...', 'neutral');

            try {
                // Diagnostic Ping
                const ping = await chrome.runtime.sendMessage({ action: 'ping' });
                if (!ping || !ping.pong) {
                    showStatus(elApiKeyStatus, 'Error: Background script unresponsive', 'error');
                    return;
                }

                const res = await chrome.runtime.sendMessage({ action: 'testAPI', apiKey: key });
                if (res && res.ok) {
                    const sym = getCurrencySymbol('IBM'); // Test always uses IBM
                    showStatus(elApiKeyStatus, `Success! Verified with IBM (${sym}${res.price || res.results?.finnhub?.price})`, 'success');
                } else {
                    showStatus(elApiKeyStatus, `Failed: ${res?.error || 'Invalid key'}`, 'error');
                }
            } catch (e) {
                showStatus(elApiKeyStatus, 'Error: Connection failed', 'error');
            } finally {
                elBtnTestApi.disabled = false;
                elBtnTestApi.textContent = 'Test API Connection';
            }
        });

        // Alert config modal
        elBtnCloseAlert.addEventListener('click', () => elAlertOverlay.classList.add('hidden'));
        elAlertOverlay.addEventListener('click', (e) => {
            if (e.target === elAlertOverlay) elAlertOverlay.classList.add('hidden');
        });

        elModeBtns.forEach(btn => btn.addEventListener('click', () => {
            currentAlertMode = btn.dataset.mode;
            elModeBtns.forEach(b => b.classList.toggle('active', b === btn));
            updateAlertUI();
        }));

        elBtnSaveAlert.addEventListener('click', saveAlert);
        elBtnRemoveAlert.addEventListener('click', removeAlert);

        // Clear alerts
        elBtnClearAlerts.addEventListener('click', async () => {
            await chrome.storage.local.set({ triggeredAlerts: [] });
            lastSeenAlertCount = 0;
            renderAlerts();
        });

        // Listen for storage changes (from background)
        chrome.storage.onChanged.addListener((changes) => {
            if (changes.watchlist) {
                renderWatchlist();
                renderTrends();
            }
            if (changes.triggeredAlerts) renderAlerts();
        });
    }

    // ── Add Stock ────────────────────────────────────────────────────────
    async function addStock() {
        const symbol = elInputSymbol.value.trim().toUpperCase();
        if (!symbol) return;

        const data = await chrome.storage.local.get(['watchlist']);
        const watchlist = data.watchlist || [];

        // Check duplicate
        if (watchlist.some(w => w.symbol === symbol)) {
            elInputSymbol.value = '';
            elInputSymbol.placeholder = 'Already in watchlist!';
            setTimeout(() => { elInputSymbol.placeholder = 'Enter ticker (e.g. AAPL)'; }, 2000);
            return;
        }

        watchlist.push({
            symbol,
            name: symbol,
            price: null,
            change: null,
            changePct: null,
            prevClose: null,
            lastUpdated: null,
            alertEnabled: false,
            alertMode: 'price',
            alertPrice: null,
            trend30: null,
            trend60: null,
            _prevTrend30: null,
            _prevTrend60: null
        });

        await chrome.storage.local.set({ watchlist });
        elInputSymbol.value = '';
        renderWatchlist();

        // Trigger a refresh to fetch the new stock's price
        chrome.runtime.sendMessage({ action: 'manualRefresh' });
    }

    // ── Remove Stock ─────────────────────────────────────────────────────
    async function removeStock(index) {
        const data = await chrome.storage.local.get(['watchlist']);
        const watchlist = data.watchlist || [];
        watchlist.splice(index, 1);
        await chrome.storage.local.set({ watchlist });
        renderWatchlist();
    }

    async function editStock(index) {
        const data = await chrome.storage.local.get(['watchlist']);
        const watchlist = data.watchlist || [];
        const oldSymbol = watchlist[index].symbol;
        const newSymbol = prompt('Edit ticker symbol:', oldSymbol);

        if (newSymbol && newSymbol.trim() !== '' && newSymbol.trim().toUpperCase() !== oldSymbol) {
            watchlist[index].symbol = newSymbol.trim().toUpperCase();
            // Reset price and error so it fetches fresh
            watchlist[index].price = null;
            watchlist[index].change = null;
            delete watchlist[index].error;

            await chrome.storage.local.set({ watchlist });
            renderWatchlist();
            chrome.runtime.sendMessage({ action: 'manualRefresh' });
        }
    }

    // ── Alert Config ─────────────────────────────────────────────────────
    async function openAlertConfig(symbol) {
        currentAlertSymbol = symbol;
        const data = await chrome.storage.local.get(['watchlist']);
        const item = (data.watchlist || []).find(w => w.symbol === symbol);
        if (!item) return;

        elAlertSymbol.textContent = symbol;

        // Restore existing config
        currentAlertMode = item.alertMode || 'price';
        elModeBtns.forEach(b => b.classList.toggle('active', b.dataset.mode === currentAlertMode));
        elAlertValue.value = item.alertPrice != null ? item.alertPrice : '';

        // Pass item.currency to updateAlertUI
        updateAlertUI(item.currency);

        elBtnRemoveAlert.classList.toggle('hidden', !item.alertEnabled);
        elAlertOverlay.classList.remove('hidden');
        elAlertValue.focus();
    }

    function updateAlertUI(currencyCode) {
        if (currentAlertMode === 'price') {
            elAlertPrefix.textContent = getCurrencySymbol(currentAlertSymbol, currencyCode);
            elAlertDesc.textContent = 'Alert when price falls to or below this value';
            elAlertValue.placeholder = '0.00';
            elAlertValue.step = '0.01';
        } else {
            elAlertPrefix.textContent = '%';
            elAlertDesc.textContent = 'Alert when price drops by this % from previous close';
            elAlertValue.placeholder = '5';
            elAlertValue.step = '0.1';
        }
    }

    async function saveAlert() {
        const val = parseFloat(elAlertValue.value);
        if (isNaN(val) || val <= 0) return;

        const data = await chrome.storage.local.get(['watchlist']);
        const watchlist = data.watchlist || [];
        const item = watchlist.find(w => w.symbol === currentAlertSymbol);
        if (!item) return;

        item.alertEnabled = true;
        item.alertMode = currentAlertMode;
        item.alertPrice = val;

        await chrome.storage.local.set({ watchlist });
        elAlertOverlay.classList.add('hidden');
        renderWatchlist();
    }

    async function removeAlert() {
        const data = await chrome.storage.local.get(['watchlist']);
        const watchlist = data.watchlist || [];
        const item = watchlist.find(w => w.symbol === currentAlertSymbol);
        if (!item) return;

        item.alertEnabled = false;
        item.alertMode = 'price';
        item.alertPrice = null;

        await chrome.storage.local.set({ watchlist });
        elAlertOverlay.classList.add('hidden');
        renderWatchlist();
    }

    // ── Drag & Drop Reorder ──────────────────────────────────────────────
    let dragSrcIndex = null;

    function bindDragEvents() {
        const items = elWatchlist.querySelectorAll('.watchlist-item');
        items.forEach(item => {
            item.addEventListener('dragstart', handleDragStart);
            item.addEventListener('dragover', handleDragOver);
            item.addEventListener('dragenter', handleDragEnter);
            item.addEventListener('dragleave', handleDragLeave);
            item.addEventListener('drop', handleDrop);
            item.addEventListener('dragend', handleDragEnd);
        });
    }

    function handleDragStart(e) {
        dragSrcIndex = parseInt(this.dataset.index);
        this.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', dragSrcIndex);
    }

    function handleDragOver(e) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
    }

    function handleDragEnter(e) {
        e.preventDefault();
        this.classList.add('drag-over');
    }

    function handleDragLeave() {
        this.classList.remove('drag-over');
    }

    async function handleDrop(e) {
        e.stopPropagation();
        const targetIndex = parseInt(this.dataset.index);
        this.classList.remove('drag-over');

        if (dragSrcIndex === targetIndex) return;

        const data = await chrome.storage.local.get(['watchlist']);
        const watchlist = data.watchlist || [];
        const [moved] = watchlist.splice(dragSrcIndex, 1);
        watchlist.splice(targetIndex, 0, moved);

        await chrome.storage.local.set({ watchlist });
        renderWatchlist();
    }

    function handleDragEnd() {
        elWatchlist.querySelectorAll('.watchlist-item').forEach(i => {
            i.classList.remove('dragging', 'drag-over');
        });
    }

    // ── Item Actions ─────────────────────────────────────────────────────
    function bindItemActions() {
        elWatchlist.querySelectorAll('.btn-remove').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                removeStock(btn.dataset.symbol);
            });
        });
        elWatchlist.querySelectorAll('.btn-alert-config').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                openAlertConfig(btn.dataset.symbol);
            });
        });
    }

    // ── Helpers ──────────────────────────────────────────────────────────
    function getChangeClass(change) {
        if (change == null || change === 0) return 'neutral';
        return change > 0 ? 'positive' : 'negative';
    }

    function formatTime(isoStr) {
        try {
            const d = new Date(isoStr);
            const now = new Date();
            if (d.toDateString() === now.toDateString()) {
                return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            }
            return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' +
                d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        } catch {
            return isoStr;
        }
    }

    function escHtml(str) {
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    function escAttr(str) {
        return str.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function getCurrencySymbol(symbol, currencyCode) {
        if (currencyCode) {
            const c = currencyCode.toUpperCase();
            if (c === 'INR') return '₹';
            if (c === 'GBP') return '£';
            if (c === 'EUR') return '€';
            if (c === 'HKD') return 'HK$';
            if (c === 'CAD') return 'C$';
            if (c === 'AUD') return 'A$';
            if (c === 'USD') return '$';
        }

        if (!symbol) return '$';
        const s = symbol.toUpperCase();
        if (s.endsWith('.NS') || s.endsWith('.BO') || s === '^NSEI' || s === '^BSESN') return '₹';
        if (s.endsWith('.L') || s === '^FTSE') return '£';
        if (s.endsWith('.MI') || s.endsWith('.DE') || s.endsWith('.PA') || s.endsWith('.AS') || s === '^GDAXI' || s === '^FCHI') return '€';
        if (s.endsWith('.HK') || s === '^HSI') return 'HK$';
        if (s.endsWith('.TO') || s.endsWith('.V') || s === '^GSPTSE') return 'C$';
        if (s.endsWith('.AX') || s === '^AXJO') return 'A$';
        return '$';
    }

    function showStatus(el, msg, type) {
        el.textContent = msg;
        el.className = `status-msg ${type}`;
        setTimeout(() => { el.textContent = ''; el.className = 'status-msg'; }, 3000);
    }

    // ── Boot ─────────────────────────────────────────────────────────────
    init();
})();
