# ################################################################################ #
#
# OpenGraph Sniffer MHL
# Exposes page OpenGraph or Twitter Card tags, and lets you copy it!
#
# @author    Marcin Orlowski <mail (#) marcinOrlowski (.) com>
# @copyright ©2026 Marcin Orlowski
# @license   http://www.opensource.org/licenses/mit-license.php MIT
# @link      https://github.com/MarcinOrlowski/opengraph-sniffer-mhl
#
# ################################################################################ #

# All tooling runs inside the docker/ image - nothing is installed on the host.
COMPOSE := HOST_UID=$(shell id -u) HOST_GID=$(shell id -g) docker compose

.PHONY: help image lint verify package run shell clean

help:
	@echo "make image    - build the dev container (Node + web-ext + Firefox)"
	@echo "make lint     - web-ext lint (manifest + source validation)"
	@echo "make verify   - headless Firefox: install the extension, assert scraping + popup"
	@echo "make package  - build a signable .zip into web-ext-artifacts/"
	@echo "make run      - launch Firefox with the extension loaded (needs host X11)"
	@echo "make shell    - interactive shell in the dev container"
	@echo "make clean    - remove build artifacts"

image:
	$(COMPOSE) build dev

lint:
	$(COMPOSE) run --rm dev web-ext lint

verify:
	$(COMPOSE) run --rm dev node tools/verify.mjs

package:
	$(COMPOSE) run --rm dev web-ext build --overwrite-dest

# Needs the host to allow container clients: xhost +SI:localuser:$(shell id -un)
run:
	$(COMPOSE) run --rm gui

shell:
	$(COMPOSE) run --rm --entrypoint bash dev

clean:
	rm -rf web-ext-artifacts
