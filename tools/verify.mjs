#!/usr/bin/env node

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
 * End-to-end check, meant to be run inside the docker/ image (`make verify`).
 *
 *  1. boots headless Firefox with WebDriver BiDi enabled
 *  2. installs this extension as a temporary add-on -> proves the manifest is valid
 *  3. loads a fixture page and runs content.js's scan() in it -> proves the scraping
 *  4. loads popup.html against a stubbed `browser` API -> proves the UI renders
 *
 * Exits non-zero on the first failed assertion set.
 *
 * ****************************************************************************** */

'use strict';

import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {connect} from 'node:net';
import {readFile} from 'node:fs/promises';
import {mkdtempSync, readFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {tmpdir} from 'node:os';
import {extname, join, normalize, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const manifest = JSON.parse(readFileSync(resolve(ROOT, 'manifest.json'), 'utf8'));
const HTTP_PORT = 8765;
const BIDI_PORT = 9222;

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
};

/*  assertions -------------------------------------------------------------- */

const failures = [];

function check(name, ok, detail = '') {
    const mark = ok ? 'ok  ' : 'FAIL';
    console.log(`  ${mark} ${name}${ok || !detail ? '' : `\n        ${detail}`}`);
    if (!ok) failures.push(name);
}

/* static server ------------------------------------------------------------ */

function startServer() {
    const server = createServer(async (req, res) => {
        const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
        // Serve the repo, so both tools/fixtures/* and popup/* are reachable.
        const filePath = join(ROOT, normalize(urlPath).replace(/^(\.\.[/\\])+/, ''));
        if (!filePath.startsWith(ROOT)) {
            res.writeHead(403).end('forbidden');
            return;
        }
        try {
            const body = await readFile(filePath);
            res.writeHead(200, {'content-type': MIME[extname(filePath)] || 'application/octet-stream'});
            res.end(body);
        } catch {
            res.writeHead(404).end('not found');
        }
    });
    return new Promise((ok) => server.listen(HTTP_PORT, '127.0.0.1', () => ok(server)));
}

/* firefox ------------------------------------------------------------------ */

function startFirefox() {
    const profile = mkdtempSync(join(tmpdir(), 'ogsniffer-profile-'));
    const proc = spawn(
        'firefox',
        [
            '--headless',
            '--no-remote',
            '--profile', profile,
            '--remote-debugging-port', String(BIDI_PORT),
            '--remote-allow-system-access',
            'about:blank',
        ],
        {stdio: ['ignore', 'pipe', 'pipe']}
    );
    proc.stderr.on('data', (chunk) => {
        const text = String(chunk);
        if (/error|fatal/i.test(text) && !/GFX1-/.test(text)) process.stderr.write(`  [firefox] ${text}`);
    });
    return proc;
}

async function waitForPort(port, timeoutMs = 60000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const up = await new Promise((ok) => {
            const socket = connect(port, '127.0.0.1');
            socket.once('connect', () => (socket.destroy(), ok(true)));
            socket.once('error', () => ok(false));
        });
        if (up) return true;
        await delay(250);
    }
    return false;
}

/* bidi client -------------------------------------------------------------- */

class Bidi {
    constructor(ws) {
        this.ws = ws;
        this.nextId = 1;
        this.pending = new Map();
        this.logErrors = [];
        ws.addEventListener('message', (event) => {
            const msg = JSON.parse(event.data);
            if (msg.method === 'log.entryAdded' && msg.params?.level === 'error') {
                this.logErrors.push(msg.params.text);
            }
            const entry = this.pending.get(msg.id);
            if (!entry) return;
            this.pending.delete(msg.id);
            msg.type === 'error' ? entry.reject(new Error(`${msg.error}: ${msg.message}`)) : entry.resolve(msg.result);
        });
    }

    static async connect(port) {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/session`);
        await new Promise((ok, fail) => {
            ws.addEventListener('open', ok, {once: true});
            ws.addEventListener('error', () => fail(new Error('BiDi websocket refused')), {once: true});
        });
        return new Bidi(ws);
    }

    send(method, params = {}) {
        const id = this.nextId++;
        return new Promise((resolve_, reject) => {
            this.pending.set(id, {resolve: resolve_, reject});
            this.ws.send(JSON.stringify({id, method, params}));
            setTimeout(() => {
                if (this.pending.delete(id)) reject(new Error(`BiDi timeout: ${method}`));
            }, 30000);
        });
    }

    async evaluate(context, expression) {
        const res = await this.send('script.evaluate', {
            expression,
            target: {context},
            awaitPromise: true,
        });
        if (res.type === 'exception') {
            throw new Error(`page threw: ${res.exceptionDetails?.text ?? 'unknown'}`);
        }
        return res.result;
    }
}

/* main --------------------------------------------------------------------- */

let server;
let firefox;

try {
    server = await startServer();
    firefox = startFirefox();

    if (!(await waitForPort(BIDI_PORT))) {
        throw new Error('Firefox never opened the BiDi port');
    }
    const bidi = await Bidi.connect(BIDI_PORT);
    await bidi.send('session.new', {capabilities: {alwaysMatch: {}}});
    await bidi.send('session.subscribe', {events: ['log.entryAdded']});

    // --- 1. manifest / temporary install -------------------------------------
    console.log('\n[1] extension installs');
    try {
        const installed = await bidi.send('webExtension.install', {
            extensionData: {type: 'path', path: ROOT},
        });
        check('temporary add-on installs (manifest accepted)',
            Boolean(installed.extension), JSON.stringify(installed));
    } catch (err) {
        check('temporary add-on installs (manifest accepted)', false, err.message);
    }

    const {contexts} = await bidi.send('browsingContext.getTree', {});
    const context = contexts[0].context;

    // --- 2. content.js scraping ----------------------------------------------
    console.log('\n[2] content.js scan() against the fixture page');
    const fixtureUrl = `http://127.0.0.1:${HTTP_PORT}/tools/fixtures/index.html`;
    await bidi.send('browsingContext.navigate', {
        context,
        url: fixtureUrl,
        wait: 'complete'
    });

    // lib/scan.js is pure DOM work, so it can be evaluated straight into the page.
    const libSource = readFileSync(join(ROOT, 'lib/scan.js'), 'utf8');
    const scanResult = await bidi.evaluate(context,
        `(() => { ${libSource}; return JSON.stringify(scanDocument(document, {url: location.href, base: document.baseURI, view: 'dom'})); })()`);
    const scan = JSON.parse(scanResult.value);

    const keys = scan.tags.map((t) => t.key);
    const urls = scan.images.map((i) => i.url);
    const base = `http://127.0.0.1:${HTTP_PORT}`;

    check('og tags counted', scan.counts.og === 12, `got ${scan.counts.og}, keys: ${keys.join(', ')}`);
    check('twitter tags counted', scan.counts.twitter === 3, `got ${scan.counts.twitter}`);
    check('article: namespace captured', keys.includes('article:published_time'));
    check('plain name=description ignored', !keys.includes('description'));
    check('empty-content tag dropped', !keys.includes('og:empty'));

    check(
        'og:image:secure_url wins as primary image',
        scan.images[0]?.url === 'https://cdn.example.com/secure-thumb.png',
        `got ${scan.images[0]?.url}`
    );
    check('primary image carries width/height/alt', scan.images[0]?.width === '1200'
        && scan.images[0]?.height === '630' && scan.images[0]?.alt === 'A fixture thumbnail');
    // Relative values resolve against the document base URI, i.e. the fixture's directory.
    check('relative og:image resolved absolute',
        urls.includes(`${base}/tools/fixtures/img/relative-thumb.png`), urls.join('\n        '));
    check('protocol-relative twitter:image resolved',
        urls.includes('http://cdn.example.com/protocol-relative.png'));
    check('second og:image kept', urls.includes('https://cdn.example.com/second.png'));
    // og:image:width/height/type describe og:image. They must not be pinned onto a
    // twitter:image, which is frequently a different picture entirely.
    const twitterCandidate = scan.images.find((i) => i.source === 'twitter');
    check('twitter:image carries no og:image dimensions',
        Boolean(twitterCandidate) && !twitterCandidate.width && !twitterCandidate.height,
        JSON.stringify(twitterCandidate));
    check('twitter:image carries no og:image type',
        Boolean(twitterCandidate) && !twitterCandidate.type,
        JSON.stringify(twitterCandidate));
    check('twitter:image carries no og:image alt',
        Boolean(twitterCandidate) && !twitterCandidate.alt,
        JSON.stringify(twitterCandidate));

    check('no duplicate image URLs', new Set(urls).size === urls.length);

    check('link[rel=image_src] NOT picked up', !urls.includes(`${base}/image-src.png`));
    check('itemprop=image NOT picked up', !urls.includes(`${base}/itemprop.png`));
    check(
        'JSON-LD images NOT picked up',
        !urls.some((u) => u.includes('ld-one') || u.includes('ld-two') || u.includes('logo')),
        urls.join('\n        ')
    );
    check('apple-touch-icon NOT picked up', !urls.includes(`${base}/apple-touch.png`));
    check('every candidate comes from a declared tag',
        scan.images.every((i) => i.source === 'og' || i.source === 'twitter'),
        `sources: ${scan.images.map((i) => i.source).join(',')}`);
    check('exactly the four declared images', scan.images.length === 4,
        `got ${scan.images.length}`);
    check('counts no longer report fallbacks',
        scan.counts.fallbackImages === undefined, JSON.stringify(scan.counts));
    check('canonical resolved absolute',
        scan.canonical === `${base}/canonical-path`, String(scan.canonical));

    // --- 2b. the anonymous-fetch path (fetch -> DOMParser -> scanDocument) -----
    console.log('\n[2b] background parse path over the wire');
    const parsed = JSON.parse((await bidi.evaluate(
        context,
        `(async () => {
            ${libSource};
            const response = await fetch(location.href, {credentials: 'omit', cache: 'no-cache'});
            const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
            const url = response.url;
            return JSON.stringify(scanDocument(doc, {url, base: url, view: 'remote'}));
        })()`
    )).value);

    check('parsed document yields the same tags as the live DOM',
        JSON.stringify(parsed.tags) === JSON.stringify(scan.tags),
        `${parsed.tags.length} vs ${scan.tags.length}`);
    check('parsed document resolves images against the response URL',
        JSON.stringify(parsed.images.map((i) => i.url)) === JSON.stringify(urls),
        parsed.images.map((i) => i.url).join('\n        '));
    check('payload is tagged as the remote view', parsed.view === 'remote', String(parsed.view));

    // --- 3. popup rendering --------------------------------------------------
    console.log('\n[3] popup renders the scan payload');
    const stub = `() => {
    const payload = ${JSON.stringify(scan)};
    globalThis.browser = {
      tabs: {
        query: async () => [{ id: 1, url: 'http://127.0.0.1/fixture' }],
        sendMessage: async () => payload,
        create: async () => {},
      },
      runtime: {
        getManifest: () => (${JSON.stringify({homepage_url: manifest.homepage_url})}),
        sendMessage: async (msg) => {
          if (msg?.type === 'ogsniffer:fetch-remote') {
            // Stands in for the anonymous crawler fetch. ?same=1 makes it agree with the DOM.
            if (location.search.includes('same=1')) return {ok: true, payload: {...payload, view: 'remote'}};
            return {ok: true, payload: {...payload, view: 'remote',
              tags: [...payload.tags, {ns: 'og', key: 'og:remote-only', value: 'served to bots'}],
              counts: {...payload.counts, og: payload.counts.og + 1}}};
          }
          return null;
        },
      },
      downloads: {
        download: async (options) => {
          globalThis.__lastDownload = options;
          return 1;
        },
      },
    };
  }`;
    await bidi.send('script.addPreloadScript', {functionDeclaration: stub});
    bidi.logErrors.length = 0;
    await bidi.send('browsingContext.navigate', {
        context,
        url: `http://127.0.0.1:${HTTP_PORT}/popup/popup.html`,
        wait: 'complete',
    });

    let dom = null;
    for (let attempt = 0; attempt < 40 && !dom; attempt += 1) {
        const probe = await bidi.evaluate(
            context,
            `(() => {
        const card = document.querySelector('.card');
        if (!card) return null;
        return JSON.stringify({
          tagRows: document.querySelectorAll('.tag').length,
          sections: [...document.querySelectorAll('.section h2')].map(h => h.textContent),
          foldable: document.querySelectorAll('details.section > summary').length,
          openOnArrival: [...document.querySelectorAll('details.section')].filter(d => d.open).length,
          // The fixture points at fake CDN hosts, so the <img> is expected to fail
          // and be swapped for the .preview-missing placeholder.
          previewSrc: document.querySelector('.preview')?.src ?? null,
          previewFallback: Boolean(document.querySelector('.preview-missing')),
          thumbs: document.querySelectorAll('.thumb').length,
          buttons: [...document.querySelectorAll('.btn')].map(b => b.textContent),
          copyButtons: document.querySelectorAll('.btn-copy').length,
          copyIcons: document.querySelectorAll('.btn-copy > svg').length,
          copyLabel: document.querySelector('.btn-copy')?.getAttribute('aria-label') ?? null,
          copyTextLeft: [...document.querySelectorAll('.btn-copy')].some(b => b.textContent.trim() !== ''),
          brandLoaded: (document.querySelector('.brand')?.naturalWidth ?? 0) > 0,
          homepageTitle: document.getElementById('homepage')?.title ?? null,
          homepageIcon: Boolean(document.querySelector('#homepage svg')),
          homepageHidden: document.getElementById('homepage')?.hidden ?? true,
          viewButtons: [...document.querySelectorAll('.views .btn')].map(b => b.textContent),
          pressed: [...document.querySelectorAll('.btn-view')].map(b => b.getAttribute('aria-pressed')),
        });
      })()`
        );
        if (probe.value) dom = JSON.parse(probe.value);
        else await delay(100);
    }

    if (!dom) {
        check('popup rendered a card', false, 'no .card element appeared');
    } else {
        check('popup rendered every tag row', dom.tagRows === scan.tags.length, `${dom.tagRows} rows vs ${scan.tags.length} tags`);
        check(
            'popup previews it, or degrades to the placeholder',
            dom.previewSrc === scan.images[0].url || dom.previewFallback,
            `src=${dom.previewSrc} fallback=${dom.previewFallback}`
        );
        check(
            'popup offers the image actions',
            ['Download', 'Open', 'Copy as Markdown'].every((label) => dom.buttons.includes(label)),
            dom.buttons.join(' | ')
        );
        check('one copy button per tag row', dom.copyButtons === scan.tags.length, `${dom.copyButtons} buttons vs ${scan.tags.length} tags`);
        check('every copy button renders an icon', dom.copyIcons === dom.copyButtons, `${dom.copyIcons} icons vs ${dom.copyButtons} buttons`);
        check('no leftover "Copy" label text', !dom.copyTextLeft);
        check('icon button keeps an accessible name', (dom.copyLabel ?? '').startsWith('Copy: '), String(dom.copyLabel));
        check('popup shows a thumbnail per candidate', dom.thumbs === scan.images.length, `${dom.thumbs} thumbs vs ${scan.images.length} images`);
        check('popup groups OpenGraph / Twitter / Other', dom.sections.length === 3, dom.sections.join(' | '));
        check('every tag group folds', dom.foldable === dom.sections.length, `${dom.foldable} summaries vs ${dom.sections.length} groups`);
        check('groups start collapsed', dom.openOnArrival === 0, `${dom.openOnArrival} open`);
        check('header icon resolves and renders', dom.brandLoaded);
        check('header offers the project website button', !dom.homepageHidden && dom.homepageIcon,
            `hidden=${dom.homepageHidden} icon=${dom.homepageIcon}`);
        check('website button points at manifest homepage_url',
            dom.homepageTitle === manifest.homepage_url, String(dom.homepageTitle));
    }
    check('popup logged no errors', bidi.logErrors.length === 0, bidi.logErrors.join('\n        '));

    // --- 3b. folding ----------------------------------------------------------
    console.log('\n[3b] tag groups fold on demand');
    const folding = JSON.parse((await bidi.evaluate(
        context,
        `(async () => {
            document.querySelector('details.section > summary').click();
            await new Promise(r => setTimeout(r, 50));
            const opened = document.querySelectorAll('details.section[open]');
            const snapshot = {
                openAfterClick: opened.length,
                openedLabel: opened[0]?.querySelector('h2')?.textContent ?? null,
                rowsRevealed: document.querySelectorAll('details.section[open] .tag').length,
            };
            // Re-render with the same image selected, so section 4 still sees images[0].
            document.querySelectorAll('.thumb')[0]?.click();
            await new Promise(r => setTimeout(r, 50));
            snapshot.openAfterRerender = document.querySelectorAll('details.section[open]').length;
            return JSON.stringify(snapshot);
        })()`
    )).value);

    check('clicking a group opens exactly that one', folding.openAfterClick === 1, `${folding.openAfterClick} open`);
    check('the first group is OpenGraph', (folding.openedLabel ?? '').startsWith('OpenGraph ('), String(folding.openedLabel));
    check("opening reveals that group's rows", folding.rowsRevealed === scan.counts.og,
        `${folding.rowsRevealed} rows vs ${scan.counts.og}`);
    check('the open group survives a re-render', folding.openAfterRerender === 1, `${folding.openAfterRerender} open`);

    // --- 4. Save button ------------------------------------------------------
    console.log('\n[4] Download button hands the right request to browser.downloads');
    const saveProbe = await bidi.evaluate(
        context,
        `(async () => {
      const btn = [...document.querySelectorAll('.btn')].find(b => b.textContent === 'Download');
      if (!btn) return JSON.stringify({ missing: true });
      btn.click();
      await new Promise(r => setTimeout(r, 50));
      const shift = new MouseEvent('click', { shiftKey: true, bubbles: true });
      const plain = { ...globalThis.__lastDownload };
      btn.dispatchEvent(shift);
      await new Promise(r => setTimeout(r, 50));
      return JSON.stringify({
        plain,
        shifted: globalThis.__lastDownload,
        names: {
          basename: suggestedFilename({ url: 'https://cdn.example.com/a/b/photo.png' }),
          fromMime: suggestedFilename({ url: 'https://cdn.example.com/img?id=7', type: 'image/jpeg' }),
          noPath: suggestedFilename({ url: 'https://cdn.example.com/' }),
          sanitised: suggestedFilename({ url: 'https://cdn.example.com/we%20ird/na:me.png' }),
          dataUrl: suggestedFilename({ url: 'data:image/gif;base64,R0lGOD', type: 'image/gif' }),
        },
      });
    })()`
    );
    const save = JSON.parse(saveProbe.value);

    if (save.missing) {
        check('popup offers a Download button', false, 'no button labelled "Download"');
    } else {
        check('Download fetches the selected image', save.plain.url === scan.images[0].url, String(save.plain.url));
        check('Download writes straight to Downloads', save.plain.saveAs === false, `saveAs=${save.plain.saveAs}`);
        check('Download uniquifies instead of overwriting', save.plain.conflictAction === 'uniquify');
        check('shift-click asks where to save', save.shifted.saveAs === true, `saveAs=${save.shifted.saveAs}`);
        check('filename from URL basename', save.names.basename === 'photo.png', save.names.basename);
        check('extension filled in from og:image:type', save.names.fromMime === 'img.jpg', save.names.fromMime);
        check('pathless URL falls back to <host>-og', save.names.noPath === '127.0.0.1-og', save.names.noPath);
        check('reserved characters stripped', save.names.sanitised === 'na_me.png', save.names.sanitised);
        check('data: URL gets a synthetic name', save.names.dataUrl === '127.0.0.1-og.gif', save.names.dataUrl);
    }

    // --- 5. anonymous-fetch view ---------------------------------------------
    console.log('\n[5] the anonymous fetch runs unprompted and is offered, not imposed');
    const remote = JSON.parse((await bidi.evaluate(
        context,
        `(async () => {
            for (let i = 0; i < 60 && document.querySelectorAll('.btn-view[aria-pressed]').length < 2; i++) {
                await new Promise(r => setTimeout(r, 50));
            }
            const buttons = [...document.querySelectorAll('.btn-view')];
            const domRows = document.querySelectorAll('.tag').length;
            buttons.find(b => b.textContent.startsWith('Crawler'))?.click();
            await new Promise(r => setTimeout(r, 50));
            return JSON.stringify({
                labels: buttons.map(b => b.textContent),
                pressedOnArrival: buttons.map(b => b.getAttribute('aria-pressed')),
                marked: buttons.filter(b => b.querySelector('.dot')).map(b => b.textContent),
                domRows,
                remoteRows: document.querySelectorAll('.tag').length,
                pressedAfterSwitch: [...document.querySelectorAll('.btn-view')].map(b => b.getAttribute('aria-pressed')),
            });
        })()`
    )).value);

    check('both views appear without any click', remote.labels.length === 2, remote.labels.join(' | '));
    check('each view is labelled with its own tag count',
        remote.labels[0].startsWith('DOM (') && remote.labels[1].startsWith('Crawler ('),
        remote.labels.join(' | '));
    check('the DOM view stays active on arrival',
        JSON.stringify(remote.pressedOnArrival) === JSON.stringify(['true', 'false']),
        JSON.stringify(remote.pressedOnArrival));
    check('the DOM view is rendered, not the fetched one',
        remote.domRows === scan.tags.length,
        `${remote.domRows} rows vs ${scan.tags.length}`);
    check('only the disagreeing view is marked',
        remote.marked.length === 1 && remote.marked[0].startsWith('Crawler'),
        remote.marked.join(' | '));
    check('switching shows the fetched payload',
        remote.remoteRows === scan.tags.length + 1,
        `${remote.remoteRows} rows vs ${scan.tags.length + 1} expected`);
    check('only the active view is pressed',
        JSON.stringify(remote.pressedAfterSwitch) === JSON.stringify(['false', 'true']),
        JSON.stringify(remote.pressedAfterSwitch));

    // Same page, but with the stub agreeing: the marker must stay away.
    await bidi.send('browsingContext.navigate', {
        context,
        url: `http://127.0.0.1:${HTTP_PORT}/popup/popup.html?same=1`,
        wait: 'complete',
    });
    const agreeing = JSON.parse((await bidi.evaluate(
        context,
        `(async () => {
            for (let i = 0; i < 60 && document.querySelectorAll('.btn-view[aria-pressed]').length < 2; i++) {
                await new Promise(r => setTimeout(r, 50));
            }
            return JSON.stringify({dots: document.querySelectorAll('.btn-view .dot').length});
        })()`
    )).value);
    check('agreeing views carry no marker', agreeing.dots === 0, `${agreeing.dots} dots`);

    console.log(
        failures.length ? `\n${failures.length} check(s) FAILED:\n  - ${failures.join('\n  - ')}\n` : '\nall checks passed\n'
    );
    process.exitCode = failures.length ? 1 : 0;
} catch (err) {
    console.error(`\nverify aborted: ${err.stack || err.message}\n`);
    process.exitCode = 1;
} finally {
    firefox?.kill('SIGKILL');
    server?.close();
}
