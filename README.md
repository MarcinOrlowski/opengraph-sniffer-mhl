![OpenGraph Sniffer MHL logo](img/logo.webp)

# OpenGraph Sniffer MHL for Firefox

A [Firefox](https://getfirefox.com) extension that tells you at a glance whether the page you are
looking at ships [OpenGraph](https://en.wikipedia.org/wiki/Open_Graph_protocol) or Twitter Card
metadata, and lets you grab these tags with one click, including page thumbnail.

![Demo](img/demo.webp)

## Features

- Shows an icon on the address bar whenever the page declares OpenGraph or Twitter Card tags.
- Allows you to see and copy out all the tags page uses, incl. thumbnail images.
- Automatically fetch the page in anonymous crawler mode (as i.e. Slack or Signal does) for complete
  tags set.

## Requirements

- Firefox 142 or newer.
- Permissions:
  - access to page content to read the tags,
  - `downloads` for the image `Download` button,
  - `clipboardWrite` for the copy tags actions.

## Installation

- Mozzila Addons: https://addons.mozilla.org/firefox/addon/opengraph-sniffer-mhl/

## License

- Written and copyrighted ©2026 by Marcin Orlowski \<mail (#) marcinorlowski (.) com>
- This is open-source software licensed under the [MIT license](http://opensource.org/licenses/MIT)
