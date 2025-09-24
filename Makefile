PYTHON ?= python3
PIP ?= pip3
GAME_PORT ?= 8000
BRIDGE_HOST ?= 127.0.0.1
BRIDGE_PORT ?= 9000

.PHONY: install run-bridge run-web start lint clean

install:
	$(PIP) install --upgrade TikTokLive websockets

run-bridge:
	BRIDGE_HOST=$(BRIDGE_HOST) BRIDGE_PORT=$(BRIDGE_PORT) $(PYTHON) server.py

run-web:
	cd $(CURDIR) && $(PYTHON) -m http.server $(GAME_PORT)

start:
	@echo "Launching TikTok bridge on http://$(BRIDGE_HOST):$(BRIDGE_PORT)/next"
	@echo "Serving game on http://127.0.0.1:$(GAME_PORT)/index.html"
	$(MAKE) -j2 run-bridge run-web

lint:
	@echo "No lint configured yet"

clean:
	find . -name '__pycache__' -type d -prune -exec rm -rf {} +
