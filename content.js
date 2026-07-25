'use strict';

/**
 * Scrapes OpenGraph / Twitter Card (and a few fallback) metadata from the page
 * and reports it to the background script so it can toggle the address bar icon.
 * The popup also asks this script directly for a fresh scan when it opens.
 */

const NS_PREFIXES = ['og:',
    'twitter:',
    'article:',
    'book:', 'profile:',
    'video:',
    'music:',
    'fb:'];

// Keys whose value is expected to be an image URL, in preference order.
const IMAGE_KEYS = [
    {key: 'og:image:secure_url', label: 'og:image:secure_url', source: 'og'},
    {key: 'og:image:url', label: 'og:image:url', source: 'og'},
    {key: 'og:image', label: 'og:image', source: 'og'},
    {key: 'twitter:image', label: 'twitter:image', source: 'twitter'},
    {key: 'twitter:image:src', label: 'twitter:image:src', source: 'twitter'},
];

function absolutize(value) {
    if (typeof value !== 'string') return null;
    const raw = value.trim();
    if (!raw) return null;
    if (/^data:image\//i.test(raw)) return raw;
    try {
        const url = new URL(raw, document.baseURI);
        return /^https?:$/i.test(url.protocol) ? url.href : null;
    } catch {
        return null;
    }
}

/** All meta tags belonging to one of the namespaces we care about, in document order. */
function collectMetaTags() {
    const tags = [];
    for (const el of document.querySelectorAll('meta[property], meta[name]')) {
        const key = (el.getAttribute('property') || el.getAttribute('name') || '').trim().toLowerCase();
        if (!key) continue;
        const prefix = NS_PREFIXES.find((p) => key.startsWith(p));
        if (!prefix) continue;
        const value = (el.getAttribute('content') || '').trim();
        if (!value) continue;
        tags.push({ns: prefix.slice(0, -1), key, value});
    }
    return tags;
}

/** Turns the declared og:/twitter: image tags into a deduped, ranked list of candidates. */
function buildImageCandidates(tags) {
    const byKey = new Map();
    for (const tag of tags) {
        if (!byKey.has(tag.key)) byKey.set(tag.key, []);
        byKey.get(tag.key).push(tag.value);
    }

    const alt = (byKey.get('og:image:alt') || byKey.get('twitter:image:alt') || [])[0] || '';
    const width = (byKey.get('og:image:width') || [])[0] || '';
    const height = (byKey.get('og:image:height') || [])[0] || '';
    const type = (byKey.get('og:image:type') || [])[0] || '';

    const candidates = [];
    const seen = new Set();

    const push = (url, label, source) => {
        const resolved = absolutize(url);
        if (!resolved || seen.has(resolved)) return;
        seen.add(resolved);
        candidates.push({
            url: resolved,
            label,
            source,
            alt,
            width,
            height,
            type
        });
    };

    for (const spec of IMAGE_KEYS) {
        for (const value of byKey.get(spec.key) || []) {
            push(value, spec.label, spec.source);
        }
    }

    return candidates;
}

function scan() {
    const tags = collectMetaTags();
    const images = buildImageCandidates(tags);

    const canonical = document.querySelector('link[rel="canonical" i]');

    return {
        pageUrl: location.href,
        pageTitle: document.title || '',
        canonical: canonical ? absolutize(canonical.getAttribute('href')) : null,
        tags,
        images,
        counts: {
            og: tags.filter((t) => t.ns === 'og').length,
            twitter: tags.filter((t) => t.ns === 'twitter').length,
            extra: tags.filter((t) => t.ns !== 'og' && t.ns !== 'twitter').length,
        },
        scannedAt: Date.now(),
    };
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

    const signature = JSON.stringify([payload.pageUrl, payload.tags, payload.images.map((i) => i.url)]);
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
