# ################################################################################ #
#
# Author: Marcin Orlowski <mail@marcinOrlowski.com>
#
# ################################################################################ #
#
# Dev/CI toolbox for the extension: Node + web-ext + a real Firefox.
# Nothing here is needed at runtime by the extension itself - it exists so the
# host stays free of npm packages and Firefox test profiles.
#
# ################################################################################ #

FROM node:22-bookworm-slim

ARG WEB_EXT_VERSION=10.5.0
ARG FIREFOX_PRODUCT=firefox-latest-ssl

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates wget xz-utils \
      libgtk-3-0 libdbus-glib-1-2 libxt6 libasound2 \
      libx11-xcb1 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 \
      libgbm1 libpango-1.0-0 libcairo2 libatk1.0-0 libatk-bridge2.0-0 \
      libcups2 libnss3 libxkbcommon0 fonts-liberation \
    && rm -rf /var/lib/apt/lists/*

# Official Mozilla build; the .tar.xz layout is what current Firefox ships.
RUN wget -qO /tmp/firefox.tar.xz "https://download.mozilla.org/?product=${FIREFOX_PRODUCT}&os=linux64&lang=en-US" \
    && tar -xJf /tmp/firefox.tar.xz -C /opt \
    && rm /tmp/firefox.tar.xz \
    && ln -s /opt/firefox/firefox /usr/local/bin/firefox

RUN npm install -g "web-ext@${WEB_EXT_VERSION}" && npm cache clean --force

# The container runs as the host UID/GID, so it needs a writable, world-open HOME.
# Headlessness is passed as an explicit --headless flag where needed, not via
# MOZ_HEADLESS, so that `web-ext run` can still open a real window.
ENV HOME=/tmp \
    npm_config_cache=/tmp/.npm

WORKDIR /ext

CMD ["web-ext", "lint"]
