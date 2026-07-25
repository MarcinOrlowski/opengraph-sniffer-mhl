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

browser.runtime.onMessage.addListener((message, sender) => {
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
