/* ******************************************************************************* *
 *
 * OpenGraph Sniffer MHL
 * Exposes page OpenGraph or Twitter Card tags, and lets you copy it!
 *
 * @author    Marcin Orlowski <mail (#) marcinOrlowski (.) com>
 * @copyright ©2026 Marcin Orlowski
 * @license   http://www.opensource.org/licenses/mit-license.php MIT
 * @link      https://github.com/MarcinOrlowski/opengraph-sniffer-mhl
 *
 * ****************************************************************************** */
s
'use strict';

/**
 * Reports what the live DOM declares to the background script, so it can toggle
 * the address bar icon. The popup also asks this script directly for a fresh
 * scan when it opens. The scraping itself lives in lib/scan.js, which the
 * background page shares for its anonymous-fetch view.
 */

function scan() {
    return scanDocument(document, {
        url: location.href,
        base: document.baseURI,
        view: 'dom'
    });
}

let lastSignature = null;

function report(force = false) {
    let payload;
    try {
        payload = scan();
    } catch (err) {
        console.error('[OpenGraph Sniffer MHL] scan failed:', err);
        return;
    }

    const signature = JSON.stringify(
        [payload.pageUrl, payload.tags, payload.images.map((i) => i.url)]);
    if (!force && signature === lastSignature) return;
    lastSignature = signature;

    browser.runtime.sendMessage({type: 'ogsniffer:update', payload}).catch(() => {
        // Background page may be asleep or the tab is going away; nothing to do.
    });
}

browser.runtime.onMessage.addListener((message) => {
    if (message?.type === 'ogsniffer:scan') {
        lastSignature = null;
        const payload = scan();
        // Keep the background cache and icon in sync with what the popup is about to show.
        browser.runtime.sendMessage({
            type: 'ogsniffer:update',
            payload
        }).catch(() => {
        });
        return Promise.resolve(payload);
    }
    return undefined;
});

// Initial report, plus follow-ups for late-injected tags and SPA route changes.
report(true);

let debounceTimer = null;
const scheduleReport = () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => report(false), 400);
};

if (document.head) {
    new MutationObserver(scheduleReport).observe(document.head, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['content', 'href', 'property', 'name'],
    });
}

window.addEventListener('pageshow', () => report(true));
