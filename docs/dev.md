# OpenGraph Sniffer MHL dev corner

## Install

**For a quick try (temporary, disappears on restart):**
`about:debugging#/runtime/this-firefox` -> *Load Temporary Add-on…* -> pick `manifest.json`.

**For daily use:** release Firefox only installs signed add-ons. Either run
`web-ext sign` with your
own [AMO API credentials](https://addons.mozilla.org/developers/addon/api/key/), or use Developer
Edition / ESR with `xpinstall.signatures.required=false` in `about:config` and install the zip from
`make package`.

## Development

All required dev tools (Node 22, `web-ext`, Firefox) are provided in dedicated Docker container.

```bash
make image      # build the dev container (once)
make lint       # web-ext lint - manifest + source validation
make verify     # headless Firefox: install the add-on, assert scraping + popup rendering
make package    # produces release package in `web-ext-artifacts/` folder`
make run        # launch Firefox with the extension loaded (needs host X11, see below)
make shell      # poke around inside the container
```

Notes:

- artifacts are written as your host UID/GID (`HOST_UID`/`HOST_GID` are passed by the Makefile).
- the `make run` talks to the host X server through `/tmp/.X11-unix`; allow it first by running
  `xhost +SI:localuser:$(id -un)`.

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

## License

- Written and copyrighted ©2026 by Marcin Orlowski \<mail (#) marcinorlowski (.) com>
- This is open-source software licensed under the [MIT license](http://opensource.org/licenses/MIT)
