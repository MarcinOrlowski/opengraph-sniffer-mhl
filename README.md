# OpenGraph Sniffer MHL

A Firefox extension that tells you at a glance whether the page you are looking at ships OpenGraph /
Twitter Card metadata, and lets you grab the thumbnail URL in one click.

![Demo](docs/demo.webp)

## Features

- Adds an icon to the address bar whenever the current page declares OpenGraph or Twitter Card
  tags. Nothing else. **Icon means the tags are there; no icon means they are not** - the
  extension never infers a thumbnail from other markup (`link[rel=image_src]`, `itemprop=image`,
  JSON-LD, `apple-touch-icon`), because then the icon would only ever mean "probably".
- Clicking the icon opens a popup with:
  - a preview of the social thumbnail, its dimensions/type/alt text and the tag it came from,
  - **Copy image URL**, **Save**, **Open image**, **Copy as Markdown**,
  - *Save* drops the image straight into your downloads folder, naming it after the URL (extension
    filled in from `og:image:type` when the URL has none); shift-click it to pick the location
    instead,
  - a **Page DOM / Anonymous fetch** switch. On opening, the extension also re-requests the
    URL *without your cookies*, the way Slack, Signal or Discord fetch it. The DOM view stays
    selected and a dot marks the fetched view when the two disagree: it is a second opinion,
    never a silent substitution, because on a page you are logged into an anonymous request
    returns a *different* page (login wall, 404) whose tags may well be richer while
    describing something else. Sites that serve an app shell to logged-in sessions (x.com
    does exactly this) declare placeholder tags in your browser and the real card metadata to
    anonymous fetchers; this shows you both. Results are cached for a minute, so reopening
    the popup does not re-hit the site,
  - a thumbnail strip when the page declares more than one image candidate,
  - every `og:`, `twitter:`, `article:`, `book:`, `profile:`, `video:`, `music:` and `fb:`
    tag, each with its own copy button.

Image URLs are resolved against the document base URI, so relative and protocol-relative
`og:image` values come out as absolute URLs.

## Requirements

Firefox 127 or newer (Manifest V3 with host permissions granted at install time). Verified against
Firefox 152.

Permissions requested: access to page content (to read the meta tags), `downloads`
(for the *Save* button) and `clipboardWrite` (for the copy buttons).

## Install

**For a quick try (temporary, disappears on restart):**
`about:debugging#/runtime/this-firefox` -> *Load Temporary Add-on…* -> pick `manifest.json`.

**For daily use:** release Firefox only installs signed add-ons. Either run
`web-ext sign` with your
own [AMO API credentials](https://addons.mozilla.org/developers/addon/api/key/), or use Developer
Edition / ESR with `xpinstall.signatures.required=false` in `about:config` and install the zip from
`make package`.

## Development - everything runs in Docker

All required dev tools (Node 22, `web-ext`, Firefox) are provided in dedicated Docker container.

```bash
make image      # build the dev container (once)
make lint       # web-ext lint - manifest + source validation
make verify     # headless Firefox: install the add-on, assert scraping + popup rendering
make package    # produces release package in `web-ext-artifacts/` folder`
make run        # launch Firefox with the extension loaded (needs host X11, see below)
make shell      # poke around inside the container
```

Artifacts are written as your host UID/GID (`HOST_UID`/`HOST_GID` are passed by the Makefile).

`make run` talks to the host X server through `/tmp/.X11-unix`; allow it first with:

```bash
xhost +SI:localuser:$(id -un)
```

### What `make verify` actually checks

`tools/verify.mjs` boots headless Firefox with WebDriver BiDi and asserts:

1. the extension installs as a temporary add-on - i.e. the MV3 manifest is accepted;
1. `content.js`'s `scan()` run against `tools/fixtures/index.html` finds the right tags, ranks
   `og:image:secure_url` above `og:image` above `twitter:image`, resolves relative/protocol-relative
   URLs, drops empty tags, and never emits duplicates. The fixture also carries `image_src`,
   `itemprop=image`, JSON-LD and `apple-touch-icon` markup, and the checks assert that none of it
   reaches the results;
1. `popup.html` renders that payload - every tag row, the primary image URL, the button set, the
   thumbnail strip - with no console errors;
1. the *Save* button hands `browser.downloads` the right URL and a sane filename, honours
   shift-click for "save as", and never overwrites an existing file.

Not covered automatically: the address bar icon show/hide and the content↔background messaging,
which need an interactive browser. Check those with `make run`.

## Layout

| File                                 | Role                                                              |
| ------------------------------------ | ----------------------------------------------------------------- |
| `manifest.json`                      | Declares the page action and the content script                   |
| `lib/scan.js`                        | The scraper, shared by the content script and the background page |
| `content.js`                         | Reports what the live DOM declares to the background              |
| `background.js`                      | Event page; drives the address bar icon                           |
| `popup/`                             | The sniffer UI                                                    |
| `icons/`                             | SVG icons                                                         |
| `docker/`, `Makefile`, `compose.yml` | Host-free toolchain                                               |
| `tools/`                             | BiDi-driven verification and its fixture page                     |

## License

- Written and copyrighted ©2026 by Marcin Orlowski \<mail (#) marcinorlowski (.) com>
- This is open-source software licensed under the [MIT license](http://opensource.org/licenses/MIT)
