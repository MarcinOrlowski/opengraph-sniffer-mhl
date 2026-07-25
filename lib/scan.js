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
 * ******************************************************************************* *
 *
 * The scraper, shared by both views so they cannot drift apart:
 *  - the content script runs it against the live DOM;
 *  - the background page runs it against a DOMParser document built from an
 *    anonymous crawler fetch, i.e. what a link-preview bot would receive.
 *
 * Loaded as a plain script (not a module) because Firefox content scripts do not
 * support ES modules; manifest.json lists it ahead of its two consumers.
 *
 * ****************************************************************************** */

'use strict';

const NS_PREFIXES = ['og:',
    'twitter:',
    'article:',
    'book:',
    'profile:',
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

/** A DOMParser document has no base URI of its own, so the base is always passed in. */
function absolutize(value, base) {
    if (typeof value !== 'string') return null;
    const raw = value.trim();
    if (!raw) return null;
    if (/^data:image\//i.test(raw)) return raw;
    try {
        const url = new URL(raw, base);
        return /^https?:$/i.test(url.protocol) ? url.href : null;
    } catch {
        return null;
    }
}

/** All meta tags belonging to one of the namespaces we care about, in document order. */
function collectMetaTags(doc) {
    const tags = [];
    for (const el of doc.querySelectorAll('meta[property], meta[name]')) {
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

/** Turns the declared og:/twitter: image tags into a deduped, ranked list. */
function buildImageCandidates(tags, base) {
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
        const resolved = absolutize(url, base);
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

/**
 * @param doc  live document or DOMParser result
 * @param url  address the document came from
 * @param base base for resolving relative URLs (document.baseURI or response URL)
 * @param view 'dom' | 'remote' - which of the popup's two views this payload feeds
 */
function scanDocument(doc, {url, base, view}) {
    const tags = collectMetaTags(doc);
    const images = buildImageCandidates(tags, base);
    const canonical = doc.querySelector('link[rel="canonical" i]');

    return {
        view,
        pageUrl: url,
        pageTitle: doc.title || '',
        canonical: canonical ? absolutize(canonical.getAttribute('href'), base) : null,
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
