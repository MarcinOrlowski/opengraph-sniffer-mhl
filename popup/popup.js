'use strict';

const contentEl = document.getElementById('content');
const toastEl = document.getElementById('toast');

let currentPayload = null;
let selectedImageIndex = 0;

// 'dom' is what this page declares right now; 'remote' is what an anonymous GET of
// the same URL returns, which is what Slack/Signal/Discord actually preview.
const views = {dom: null, remote: null};
let activeView = 'dom';
let remoteState = 'idle'; // idle | loading
let tabUrl = null;

/* helpers ------------------------------------------------------------------ */

let toastTimer = null;

function toast(text) {
    toastEl.textContent = text;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        toastEl.hidden = true;
    }, 1400);
}

async function copy(text, label = 'Copied') {
    try {
        await navigator.clipboard.writeText(text);
        toast(label);
    } catch (err) {
        console.error('[OpenGraph Sniffer MHL] clipboard write failed:', err);
        toast('Copy failed');
    }
}

function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key.startsWith('on')) node.addEventListener(key.slice(2).toLowerCase(), value);
        else if (value !== null && value !== undefined) node.setAttribute(key, value);
    }
    for (const child of [].concat(children)) {
        if (child) node.appendChild(child);
    }
    return node;
}

const MIME_EXT = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'image/avif': '.avif',
    'image/svg+xml': '.svg',
};

/** Best-effort download filename: the URL's basename, sanitised, extension filled in from og:image:type. */
function suggestedFilename(image) {
    let base = '';
    if (!/^data:/i.test(image.url)) {
        try {
            const {pathname} = new URL(image.url);
            base = decodeURIComponent(pathname.split('/').filter(Boolean).pop() || '');
        } catch {
            base = '';
        }
    }

    // Firefox rejects path separators and reserved characters in `filename`.
    base = base.replace(/[\\/:*?"<>|]+/g, '_').replace(/^\.+/, '').trim();

    if (!base || base === '_') {
        let host = 'image';
        try {
            host = new URL(currentPayload?.pageUrl ?? '').hostname || 'image';
        } catch {
            /* keep the default */
        }
        base = `${host}-og`;
    }

    if (!/\.[a-z0-9]{2,5}$/i.test(base)) {
        base += MIME_EXT[(image.type || '').toLowerCase()] ?? '';
    }

    return base.slice(0, 100);
}

async function save(image, saveAs) {
    try {
        await browser.downloads.download({
            url: image.url,
            filename: suggestedFilename(image),
            conflictAction: 'uniquify',
            saveAs,
        });
        toast(saveAs ? 'Save dialog opened' : 'Saving…');
    } catch (err) {
        console.error('[OpenGraph Sniffer MHL] download failed:', err);
        toast('Download failed');
    }
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Two overlapping sheets; strokes use currentColor so the button styles it. */
function copyIcon() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', '13');
    svg.setAttribute('height', '13');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');

    const back = document.createElementNS(SVG_NS, 'path');
    back.setAttribute('d', 'M5.4 3.6V2.9a1.6 1.6 0 0 1 1.6-1.6h5.1a1.6 1.6 0 0 1 1.6 1.6V8a1.6 1.6 0 0 1-1.6 1.6h-.7');
    back.setAttribute('fill', 'none');
    back.setAttribute('stroke', 'currentColor');
    back.setAttribute('stroke-width', '1.4');
    back.setAttribute('stroke-linecap', 'round');

    const front = document.createElementNS(SVG_NS, 'rect');
    front.setAttribute('x', '2.1');
    front.setAttribute('y', '5.4');
    front.setAttribute('width', '8.5');
    front.setAttribute('height', '9.3');
    front.setAttribute('rx', '1.6');
    front.setAttribute('fill', 'none');
    front.setAttribute('stroke', 'currentColor');
    front.setAttribute('stroke-width', '1.4');

    svg.append(back, front);
    return svg;
}

function copyButton(value, label = 'Copy') {
    return el(
        'button',
        {
            type: 'button',
            class: 'btn btn-copy',
            // The icon carries no text, so the value doubles as the accessible name.
            'aria-label': `${label}: ${value}`,
            title: value,
            onclick: () => copy(value),
        },
        [copyIcon()]
    );
}

/* render ------------------------------------------------------------------- */

function renderImageCard(images) {
    if (!images.length) {
        return el('div', {class: 'card'}, [
            el('div', {
                class: 'preview-missing',
                text: 'No image tag found on this page'
            }),
        ]);
    }

    const image = images[Math.min(selectedImageIndex, images.length - 1)];
    const card = el('div', {class: 'card'});

    const preview = el('img', {
        class: 'preview',
        src: image.url,
        alt: image.alt || ''
    });
    preview.addEventListener('error', () => {
        preview.replaceWith(el('div', {
            class: 'preview-missing',
            text: 'Preview unavailable (blocked or broken URL)'
        }));
    });
    card.appendChild(preview);

    const meta = el('p', {class: 'meta-line'}, [
        el('span', {class: `badge ${image.source}`, text: image.label}),
    ]);
    // The URL and alt text have their own rows in the tag list below; no need to repeat them.
    if (image.width && image.height) meta.appendChild(el('span', {text: `${image.width}×${image.height}`}));
    if (image.type) meta.appendChild(el('span', {text: image.type}));
    card.appendChild(meta);

    card.appendChild(
        el('div', {class: 'row-actions'}, [
            el('button', {
                type: 'button',
                class: 'btn',
                text: 'Save',
                title: 'Save the image. Shift-click to choose target folder',
                onclick: (event) => save(image, event.shiftKey),
            }),
            el('button', {
                type: 'button',
                class: 'btn',
                text: 'Open',
                onclick: () => browser.tabs.create({url: image.url}),
            }),
            el('button', {
                type: 'button',
                class: 'btn',
                text: 'Copy as Markdown',
                onclick: () => copy(`![${image.alt || currentPayload?.pageTitle || ''}](${image.url})`, 'Markdown copied'),
            }),
        ])
    );

    return card;
}

function renderThumbs(images) {
    if (images.length < 2) return null;

    const strip = el('div', {class: 'thumbs'});
    images.forEach((image, index) => {
        const button = el(
            'button',
            {
                type: 'button',
                class: 'thumb',
                title: `${image.label}\n${image.url}`,
                'aria-current': String(index === selectedImageIndex),
                onclick: () => {
                    selectedImageIndex = index;
                    render();
                },
            },
            [el('img', {src: image.url, alt: ''})]
        );
        strip.appendChild(button);
    });
    return strip;
}

function renderTagSection(title, tags) {
    if (!tags.length) return null;

    const section = el('section', {class: 'section'}, [el('h2', {text: `${title} (${tags.length})`})]);
    for (const tag of tags) {
        section.appendChild(
            el('div', {class: 'tag'}, [
                el('span', {class: 'tag-key', text: tag.key}),
                el('span', {class: 'tag-val', text: tag.value}),
                copyButton(tag.value),
            ])
        );
    }
    return section;
}

function tagTotal(payload) {
    return payload ? payload.counts.og + payload.counts.twitter : 0;
}

/** Either the "check as crawler" trigger, or a DOM/crawler switch once both exist. */
function renderSourceBar() {
    const bar = el('div', {class: 'views'});

    if (!views.remote) {
        if (!tabUrl || !/^https?:/i.test(tabUrl)) return null;
        bar.appendChild(
            el('button', {
                type: 'button',
                class: 'btn',
                text: remoteState === 'loading' ? 'Fetching…' : 'Check as crawler',
                title: 'Re-request this URL without your cookies, the way a link preview would',
                disabled: remoteState === 'loading' ? '' : null,
                onclick: loadRemote,
            })
        );
        return bar;
    }

    for (const [key, label] of [['dom', 'Page DOM'], ['remote', 'Anonymous fetch']]) {
        bar.appendChild(
            el('button', {
                type: 'button',
                class: 'btn btn-view',
                text: `${label} (${tagTotal(views[key])})`,
                'aria-pressed': String(activeView === key),
                onclick: () => {
                    activeView = key;
                    selectedImageIndex = 0;
                    render();
                },
            })
        );
    }
    return bar;
}

function render() {
    contentEl.replaceChildren();
    currentPayload = views[activeView];

    const sourceBar = renderSourceBar();
    if (sourceBar) contentEl.appendChild(sourceBar);

    if (!currentPayload) {
        contentEl.appendChild(el('p', {
            class: 'empty',
            text: 'No metadata available for this page.'
        }));
        return;
    }

    const {tags, images} = currentPayload;

    contentEl.appendChild(renderImageCard(images));
    const thumbs = renderThumbs(images);
    if (thumbs) contentEl.appendChild(thumbs);

    const og = tags.filter((t) => t.ns === 'og');
    const twitter = tags.filter((t) => t.ns === 'twitter');
    const other = tags.filter((t) => t.ns !== 'og' && t.ns !== 'twitter');

    for (const section of [
        renderTagSection('OpenGraph', og),
        renderTagSection('Twitter Card', twitter),
        renderTagSection('Other', other),
    ]) {
        if (section) contentEl.appendChild(section);
    }

    if (!tags.length && !images.length) {
        contentEl.appendChild(el('p', {
            class: 'empty',
            text: 'No OpenGraph or Twitter tags found.'
        }));
    }
}

/* loading ------------------------------------------------------------------ */

async function activeTab() {
    const [tab] = await browser.tabs.query({active: true, currentWindow: true});
    return tab;
}

async function loadRemote() {
    if (remoteState === 'loading' || !tabUrl) return;

    remoteState = 'loading';
    render();

    let result = null;
    try {
        result = await browser.runtime.sendMessage({type: 'ogsniffer:fetch-remote', url: tabUrl});
    } catch (err) {
        result = {ok: false, error: err?.message ?? String(err)};
    }

    remoteState = 'idle';
    if (result?.ok) {
        views.remote = result.payload;
        activeView = 'remote';
        selectedImageIndex = 0;
    } else {
        console.error('[OpenGraph Sniffer MHL] anonymous fetch failed:', result?.error);
        toast(`Fetch failed: ${result?.error ?? 'unknown error'}`);
    }
    render();
}

async function load() {
    const tab = await activeTab();
    if (!tab) return;

    tabUrl = tab.url ?? null;

    let payload = null;
    try {
        // Fresh scan straight from the page - authoritative.
        payload = await browser.tabs.sendMessage(tab.id, {type: 'ogsniffer:scan'});
    } catch {
        // Content script not present (restricted page, or it was never injected).
        payload = await browser.runtime.sendMessage({
            type: 'ogsniffer:cache-get',
            tabId: tab.id
        });
    }

    views.dom = payload;
    activeView = 'dom';
    render();
}

// Opening the popup is the scan: every open re-reads the live DOM.
load();
