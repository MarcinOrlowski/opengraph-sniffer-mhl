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

// The three addresses one og:image entry can carry, in preference order.
const OG_IMAGE_SLOTS = [
    ['secure', 'og:image:secure_url'],
    ['url', 'og:image:url'],
    ['plain', 'og:image'],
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

/**
 * Turns the declared og:/twitter: image tags into a deduped, ranked list.
 *
 * OpenGraph is a structured format read in document order: og:image:width and its
 * siblings describe the og:image above them, not every image on the page. A page
 * declaring og:image plus a different twitter:image is common, so the og metadata
 * must not follow the twitter one - it would describe another picture. Twitter
 * Cards define no dimensions or type at all, only twitter:image:alt.
 */
function buildImageCandidates(tags, base) {
    const ogEntries = [];
    const twitterImages = [];
    let twitterAlt = '';

    // og:image:url and og:image:secure_url are addresses of the entry already open,
    // not pictures of their own; a page that leads with one still gets an entry.
    const openEntry = () => {
        if (!ogEntries.length) {
            ogEntries.push({secure: '', url: '', plain: '', alt: '', width: '', height: '', type: ''});
        }
        return ogEntries[ogEntries.length - 1];
    };

    for (const {key, value} of tags) {
        switch (key) {
            case 'og:image':
                ogEntries.push({secure: '', url: '', plain: value, alt: '', width: '', height: '', type: ''});
                break;

            case 'og:image:secure_url':
            case 'og:image:url': {
                const entry = openEntry();
                const slot = key === 'og:image:url' ? 'url' : 'secure';
                if (!entry[slot]) entry[slot] = value;
                break;
            }

            case 'og:image:alt':
            case 'og:image:width':
            case 'og:image:height':
            case 'og:image:type': {
                // Metadata ahead of any og:image describes nothing; drop it.
                if (!ogEntries.length) break;
                const entry = ogEntries[ogEntries.length - 1];
                const field = key.slice('og:image:'.length);
                if (!entry[field]) entry[field] = value;
                break;
            }

            case 'twitter:image':
            case 'twitter:image:src':
                twitterImages.push({url: value, label: key});
                break;

            case 'twitter:image:alt':
                if (!twitterAlt) twitterAlt = value;
                break;
        }
    }

    const candidates = [];
    const seen = new Set();

    const push = (url, label, source, meta) => {
        const resolved = absolutize(url, base);
        if (!resolved || seen.has(resolved)) return;
        seen.add(resolved);
        candidates.push({
            url: resolved,
            label,
            source,
            alt: meta.alt,
            width: meta.width,
            height: meta.height,
            type: meta.type
        });
    };

    for (const entry of ogEntries) {
        for (const [slot, label] of OG_IMAGE_SLOTS) {
            if (entry[slot]) push(entry[slot], label, 'og', entry);
        }
    }

    const twitterMeta = {alt: twitterAlt, width: '', height: '', type: ''};
    for (const image of twitterImages) {
        push(image.url, image.label, 'twitter', twitterMeta);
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
