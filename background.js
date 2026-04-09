// ─── InvestTrack Background Service Worker ─────────────────────────────
// Handles periodic price refresh, historical data caching, and alert evaluation.

self.addEventListener('error', (event) => {
  console.error('[InvestTrack] Global SW Error:', event.error);
});
self.addEventListener('unhandledrejection', (event) => {
  console.error('[InvestTrack] Global SW Unhandled Rejection:', event.reason);
});

const ALARM_NAME = 'investtrack-refresh';
const REFRESH_INTERVAL_MINUTES = 15;
const FINNHUB_BASE = 'https://finnhub.io/api/v1';

// ── Bootstrap ──────────────────────────────────────────────────────────
chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: REFRESH_INTERVAL_MINUTES });
  console.log('[InvestTrack] Alarm created – refreshing every', REFRESH_INTERVAL_MINUTES, 'min');
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    refreshAll();
  }
});

// Listen for manual refresh requests from the popup
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  console.log('[InvestTrack] Received message:', msg.action);

  if (msg.action === 'ping') {
    sendResponse({ ok: true, pong: true });
    return false;
  }

  if (msg.action === 'manualRefresh') {
    refreshAll(true)
      .then(() => {
        console.log('[InvestTrack] Manual refresh finished, sending response');
        sendResponse({ ok: true });
      })
      .catch(err => {
        console.error('[InvestTrack] Manual refresh failed:', err);
        sendResponse({ ok: false, error: err.message });
      });
    return true; // async
  }

  if (msg.action === 'testAPI') {
    testAPIConnection(msg.apiKey)
      .then(res => {
        console.log('[InvestTrack] testAPI finished, sending response:', res);
        sendResponse(res);
      })
      .catch(err => {
        console.error('[InvestTrack] testAPI failed:', err);
        sendResponse({ ok: false, error: err.message });
      });
    return true;
  }

  return false; // No handler for this message
});

async function testAPIConnection(apiKey) {
  console.log('[InvestTrack] Testing Finnhub connection...');
  try {
    const q = await fetchQuote('IBM', apiKey);
    if (q && !q.error) {
      return { ok: true, price: q.c };
    }
    return { ok: false, error: q?.error || 'Failed' };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

let isRefreshing = false;

// ── Main Refresh Pipeline ──────────────────────────────────────────────
async function refreshAll(forceHistory = false) {
  console.log('[InvestTrack] refreshAll started (isRefreshing:', isRefreshing, ', force:', forceHistory, ')');
  if (isRefreshing) return;
  isRefreshing = true;

  try {
    const data = await chrome.storage.local.get(['apiKey', 'watchlist', 'historicalCache', 'triggeredAlerts']);
    const { apiKey, historicalCache = {}, triggeredAlerts = [] } = data;

    if (!apiKey) {
      console.warn('[InvestTrack] No API key set');
      return;
    }

    let watchlist = JSON.parse(JSON.stringify(data.watchlist || []));
    if (watchlist.length === 0) return;

    let localNewAlerts = [];

    for (const item of watchlist) {
      console.log('[InvestTrack] Processing:', item.symbol);

      let quote = await fetchQuote(item.symbol, apiKey);

      // 1. Rate-Limit Handling (429)
      if (quote && quote.error === 'Rate limit hit') {
        console.log(`[InvestTrack] Finnhub rate limit hit for ${item.symbol}. Falling back to Yahoo...`);
        const yahooQuote = await fetchQuoteYahoo(item.symbol);
        if (yahooQuote && !yahooQuote.error) {
          quote = yahooQuote;
        }
      }

      // 2. Auto-Discovery for Suffixes (.NS, .BO)
      // If symbol not found and has no suffix, try common Indian suffixes
      if (quote && quote.error === 'Symbol not found' && !item.symbol.includes('.')) {
        console.log(`[InvestTrack] ${item.symbol} not found. Trying auto-discovery (.NS)...`);
        const trySymbol = item.symbol + '.NS';
        const tryQuote = await fetchQuoteYahoo(trySymbol); // Use Yahoo directly for speed and index support
        if (tryQuote && !tryQuote.error) {
          console.log(`[InvestTrack] Auto-discovered: ${trySymbol}`);
          item.symbol = trySymbol; // Update the ticker in the watchlist
          quote = tryQuote;
        } else {
          console.log(`[InvestTrack] ${trySymbol} not found. Trying .BO...`);
          const trySymbolBO = item.symbol + '.BO';
          const tryQuoteBO = await fetchQuoteYahoo(trySymbolBO);
          if (tryQuoteBO && !tryQuoteBO.error) {
            console.log(`[InvestTrack] Auto-discovered: ${trySymbolBO}`);
            item.symbol = trySymbolBO;
            quote = tryQuoteBO;
          }
        }
      }

      // 3. General Fallback to Yahoo if Finnhub has any other error
      if (quote && quote.error) {
        console.log(`[InvestTrack] Finnhub restricted ${item.symbol}. Trying Yahoo fallback...`);
        const yahooQuote = await fetchQuoteYahoo(item.symbol);
        if (yahooQuote && !yahooQuote.error) {
          quote = yahooQuote;
        }
      }

      if (quote && !quote.error) {
        item.price = quote.c;
        item.change = quote.d;
        item.changePct = quote.dp ? quote.dp.toFixed(2) + '%' : '0%';
        item.prevClose = quote.pc;
        item.lastUpdated = new Date().toISOString();
        if (quote.currency) item.currency = quote.currency;
        delete item.error;

        // Fetch History (Yahoo is primary for history because Finnhub free is restricted)
        const cached = historicalCache[item.symbol];
        const sixHoursAgo = Date.now() - 6 * 60 * 60 * 1000;

        if (forceHistory || !cached || cached.fetchedAt < sixHoursAgo) {
          console.log(`[InvestTrack] Fetching Yahoo history for ${item.symbol}...`);
          const history = await fetchDailyHistoryYahoo(item.symbol);
          if (history) {
            historicalCache[item.symbol] = {
              dates: history.dates,
              closes: history.closes,
              fetchedAt: Date.now()
            };
            if (history.currency) item.currency = history.currency;
          }
        } else {
          console.log(`[InvestTrack] Using cached history for ${item.symbol}`);
        }

        // Evaluate Alerts
        const newAlerts = evaluateAlerts(item, historicalCache[item.symbol]);
        localNewAlerts.push(...newAlerts);
      } else if (quote && quote.error) {
        console.warn(`[InvestTrack] Skipping ${item.symbol} due to quote error: ${quote.error}`);
        item.error = quote.error;
      }
    }

    // Merge & Save
    const freshData = await chrome.storage.local.get(['watchlist', 'triggeredAlerts']);
    let currentWatchlist = freshData.watchlist || [];
    let currentAlerts = freshData.triggeredAlerts || [];

    // Match by original index to handle symbol updates
    watchlist.forEach((updatedItem, idx) => {
      if (currentWatchlist[idx]) {
        const target = currentWatchlist[idx];
        target.symbol = updatedItem.symbol; // Sync symbol (in case of auto-discovery)
        target.price = updatedItem.price;
        target.change = updatedItem.change;
        target.changePct = updatedItem.changePct;
        target.prevClose = updatedItem.prevClose;
        target.lastUpdated = updatedItem.lastUpdated;
        if (updatedItem.currency) target.currency = updatedItem.currency;
        target.trend30 = updatedItem.trend30;
        target.trend60 = updatedItem.trend60;
        target._prevTrend30 = updatedItem._prevTrend30;
        target._prevTrend60 = updatedItem._prevTrend60;
        target.error = updatedItem.error;
      }
    });

    currentAlerts.push(...localNewAlerts);
    await chrome.storage.local.set({ watchlist: currentWatchlist, historicalCache, triggeredAlerts: currentAlerts });

  } catch (err) {
    console.error('[InvestTrack] Refresh failed:', err);
  } finally {
    isRefreshing = false;
  }
}

// ── Finnhub API Calls ─────────────────────────────────────────────────
async function fetchQuote(symbol, apiKey) {
  const url = `${FINNHUB_BASE}/quote?symbol=${encodeURIComponent(symbol)}&token=${apiKey}`;
  try {
    const res = await fetch(url);
    if (res.status === 403) return { error: 'Premium required' };
    if (res.status === 429) return { error: 'Rate limit hit' };

    const json = await res.json();
    if (json.c === 0 && (json.pc === 0 || json.pc == null)) return { error: 'Symbol not found' };
    return json;
  } catch (e) {
    return { error: 'Fetch failed' };
  }
}

// ── Yahoo Finance API Calls ───────────────────────────────────────────

async function fetchQuoteYahoo(symbol) {
  const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1d`;
  try {
    const res = await fetch(url);
    const json = await res.json();
    const meta = json.chart?.result?.[0]?.meta;
    if (!meta || meta.regularMarketPrice == null) {
      return { error: 'Yahoo fallback failed' };
    }

    // Yahoo provides several previous close fields. chartPreviousClose is usually the most reliable for day-over-day change.
    const c = meta.regularMarketPrice;
    const pc = meta.chartPreviousClose || meta.previousClose || meta.regularMarketPreviousClose || c;
    const d = c - pc;
    const dp = (d / pc) * 100;

    console.log(`[InvestTrack] Yahoo Quote for ${symbol}: Price=${c}, PrevClose=${pc}, Change=${d.toFixed(2)}`);
    return { c, d, dp, pc };
  } catch (e) {
    console.error(`[InvestTrack] Yahoo quote error for ${symbol}:`, e);
    return { error: 'Yahoo fetch error' };
  }
}

async function fetchDailyHistoryYahoo(symbol) {
  const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=3mo&interval=1d`;
  try {
    const res = await fetch(url);
    const json = await res.json();
    const result = json.chart?.result?.[0];
    if (!result || !result.timestamp || !result.indicators?.quote?.[0]?.close) {
      console.warn('[InvestTrack] Yahoo Finance history failed for:', symbol);
      return null;
    }

    const timestamps = result.timestamp;
    const closes = result.indicators.quote[0].close;

    const cleanCloses = [];
    const cleanDates = [];
    for (let i = 0; i < closes.length; i++) {
      if (closes[i] != null) {
        cleanCloses.push(closes[i]);
        cleanDates.push(new Date(timestamps[i] * 1000).toISOString().split('T')[0]);
      }
    }

    console.log(`[InvestTrack] Yahoo history for ${symbol}: ${cleanCloses.length} bars`);
    return { dates: cleanDates, closes: cleanCloses, currency: result.meta?.currency };
  } catch (e) {
    console.error(`[InvestTrack] Yahoo fetch error for ${symbol}:`, e);
    return null;
  }
}

// ── Alert Evaluation ───────────────────────────────────────────────────
function evaluateAlerts(item, history) {
  const alerts = [];
  const now = new Date().toISOString();
  const price = item.price;
  if (!price || price <= 0) return alerts;

  if (!history || !history.closes) {
    console.log(`[InvestTrack] No history for ${item.symbol} - trends skipped.`);
    return alerts;
  }

  const closes = history.closes; // ascending order
  console.log(`[InvestTrack] ${item.symbol} history count: ${closes.length}`);

  // 1. User-defined price alert (optional)
  if (item.alertEnabled && item.alertPrice != null) {
    let threshold = item.alertPrice;
    if (item.alertMode === 'percent') {
      const baseline = item.prevClose || price;
      threshold = baseline * (1 - item.alertPrice / 100);
    }
    if (price <= threshold) {
      const sym = getCurrencySymbol(item.symbol, item.currency);
      const msg = item.alertMode === 'percent'
        ? `${item.symbol} dropped ${item.alertPrice}% — now at ${sym}${price.toFixed(2)} (Previous: ${sym}${item.prevClose ? item.prevClose.toFixed(2) : '—'})`
        : `${item.symbol} fell below alert price — now at ${sym}${price.toFixed(2)} (Target: ${sym}${threshold.toFixed(2)})`;
      alerts.push({ symbol: item.symbol, type: 'price-alert', message: msg, timestamp: now });
      fireNotification(`Price Alert: ${item.symbol}`, msg);
    }
  }

  // 2. 30-day low alert
  if (closes.length >= 30) {
    const last30 = closes.slice(-30);
    const min30 = Math.min(...last30);
    if (price <= min30) {
      const sym = getCurrencySymbol(item.symbol);
      const msg = `${item.symbol} hit 30-day low — ${sym}${price.toFixed(2)} (Previous low: ${sym}${min30.toFixed(2)})`;
      alerts.push({ symbol: item.symbol, type: '30d-low', message: msg, timestamp: now });
      fireNotification(`30-Day Low: ${item.symbol}`, msg);
    }
  }

  // 3. 60-day low alert
  if (closes.length >= 60) {
    const last60 = closes.slice(-60);
    const min60 = Math.min(...last60);
    if (price <= min60) {
      const sym = getCurrencySymbol(item.symbol);
      const msg = `${item.symbol} hit 60-day low — ${sym}${price.toFixed(2)} (Previous low: ${sym}${min60.toFixed(2)})`;
      alerts.push({ symbol: item.symbol, type: '60d-low', message: msg, timestamp: now });
      fireNotification(`60-Day Low: ${item.symbol}`, msg);
    }
  }

  // 4. 30-day trend signal (10-day SMA vs 30-day SMA)
  if (closes.length >= 30) {
    const sma10 = avg(closes.slice(-10));
    const sma30 = avg(closes.slice(-30));
    const trend30 = sma10 > sma30 ? 'Uptrend ↑' : 'Downtrend ↓';
    item.trend30 = trend30;

    if (item._prevTrend30 && item._prevTrend30 !== trend30) {
      const sym = getCurrencySymbol(item.symbol);
      const diff = ((sma10 - sma30) / sma30 * 100).toFixed(1);
      const msg = `${item.symbol} 30-day trend signaled ${trend30} (${diff}% diff). SMA10: ${sym}${sma10.toFixed(2)} vs SMA30: ${sym}${sma30.toFixed(2)}`;
      alerts.push({ symbol: item.symbol, type: '30d-trend', message: msg, timestamp: now });
      fireNotification(`30-Day Trend Change: ${item.symbol}`, msg);
    }
    item._prevTrend30 = trend30;
  }

  // 5. 60-day trend signal (20-day SMA vs 60-day SMA)
  if (closes.length >= 60) {
    const sma20 = avg(closes.slice(-20));
    const sma60 = avg(closes.slice(-60));
    const trend60 = sma20 > sma60 ? 'Uptrend ↑' : 'Downtrend ↓';
    item.trend60 = trend60;

    if (item._prevTrend60 && item._prevTrend60 !== trend60) {
      const sym = getCurrencySymbol(item.symbol, item.currency);
      const diff = ((sma20 - sma60) / sma60 * 100).toFixed(1);
      const msg = `${item.symbol} 60-day trend signaled ${trend60} (${diff}% diff). SMA20: ${sym}${sma20.toFixed(2)} vs SMA60: ${sym}${sma60.toFixed(2)}`;
      alerts.push({ symbol: item.symbol, type: '60d-trend', message: msg, timestamp: now });
      fireNotification(`60-Day Trend Change: ${item.symbol}`, msg);
    }
    item._prevTrend60 = trend60;
  }

  return alerts;
}

function avg(arr) {
  if (arr.length === 0) return 0;
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}

/**
 * Returns currency symbol based on currency code or ticker suffix.
 */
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

// ── Notifications ──────────────────────────────────────────────────────
function fireNotification(title, message) {
  chrome.notifications.create({
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title,
    message,
    priority: 2
  });
}
