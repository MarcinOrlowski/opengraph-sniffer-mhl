'use strict';

/**
 * Event page: keeps the last scan per tab and drives the address bar page action.
 * Firefox MV3 background scripts are non-persistent, so every listener is
 * registered synchronously at top level and the cache is treated as disposable.
 */

const ICON_ACTIVE = 'icons/icon.svg';

/** @type {Map<number, object>} tabId -> last scan payload */
const cache = new Map();

function summarize(payload) {
    const {og, twitter} = payload.counts;
    const parts = [];
    if (og) parts.push(`${og} OpenGraph`);
    if (twitter) parts.push(`${twitter} Twitter`);
    const images = payload.images.length;
    return `OpenGraph Sniffer MHL - ${parts.join(', ')}${images ? ` · ${images} image${images === 1 ? '' : 's'}` : ''}`;
}

async function applyPageAction(tabId, payload) {
    const hasTags = payload && (payload.counts.og > 0 || payload.counts.twitter > 0);

    if (!hasTags) {
        await browser.pageAction.hide(tabId);
        return;
    }

    await browser.pageAction.setIcon({tabId, path: ICON_ACTIVE});
    await browser.pageAction.setTitle({tabId, title: summarize(payload)});
    await browser.pageAction.show(tabId);
}

// Popups open and close constantly; a short TTL keeps repeat opens of the same page
// from re-hitting the site, without ever serving stale metadata for long.
const REMOTE_TTL_MS = 60_000;
const remoteCache = new Map(); // url -> {payload, at}

/**
 * Re-requests the page the way a link-preview bot would: no cookies, so sites that
 * serve an app shell to a logged-in session (x.com does) hand over the real card
 * metadata instead. Runs here rather than in the popup because the background page
 * holds the host permissions and outlives the popup.
 */
async function fetchAnonymously(url) {
    if (!/^https?:$/i.test(new URL(url).protocol)) {
        throw new Error('Only http(s) pages can be re-fetched');
    }

    const now = Date.now();
    for (const [key, entry] of remoteCache) {
        if (now - entry.at > REMOTE_TTL_MS) remoteCache.delete(key);
    }
    const cached = remoteCache.get(url);
    if (cached) return cached.payload;

    const response = await fetch(url, {
        credentials: 'omit',
        redirect: 'follow',
        cache: 'no-cache',
        headers: {accept: 'text/html,application/xhtml+xml'},
    });
    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }

    const html = await response.text();
    // DOMParser does not run scripts, so untrusted markup is inert here.
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const finalUrl = response.url || url;

    const payload = scanDocument(doc, {url: finalUrl, base: finalUrl, view: 'remote'});
    remoteCache.set(url, {payload, at: Date.now()});
    return payload;
}

browser.runtime.onMessage.addListener((message, sender) => {
    if (message?.type === 'ogsniffer:fetch-remote' && typeof message.url === 'string') {
        return fetchAnonymously(message.url).then(
            (payload) => ({ok: true, payload}),
            (err) => ({ok: false, error: err?.message ?? String(err)})
        );
    }

    if (message?.type === 'ogsniffer:update' && sender.tab?.id != null) {
        const tabId = sender.tab.id;
        cache.set(tabId, message.payload);
        applyPageAction(tabId, message.payload).catch(() => {
            // Tab closed mid-flight.
        });
        return Promise.resolve({ok: true});
    }

    if (message?.type === 'ogsniffer:cache-get') {
        return Promise.resolve(cache.get(message.tabId) ?? null);
    }

    return undefined;
});

browser.tabs.onRemoved.addListener((tabId) => {
    cache.delete(tabId);
});

browser.tabs.onUpdated.addListener(
    (tabId, changeInfo) => {
        // A new document (or an SPA route change) invalidates whatever we cached.
        if (changeInfo.status === 'loading' || changeInfo.url) {
            cache.delete(tabId);
            browser.pageAction.hide(tabId).catch(() => {
            });
        }
        // SPA navigations do not re-inject the content script, so nudge it to rescan.
        if (changeInfo.url) {
            browser.tabs.sendMessage(tabId, {type: 'ogsniffer:scan'}).catch(() => {
            });
        }
    },
    {properties: ['status', 'url']}
);
