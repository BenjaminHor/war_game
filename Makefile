PYTHON ?= python3
PIP ?= pip3
GAME_PORT ?= 8000
BRIDGE_HOST ?= 127.0.0.1
BRIDGE_PORT ?= 9000
TEAM ?= red
SIM_USER ?= Simulator

.PHONY: install run-bridge run-web start lint clean \
	gift-1 gift-10 gift-50 gift-100 gift-500 gift-1000 gift-2000 gift-5000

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

gift-1:
	@curl -sS -X POST http://$(BRIDGE_HOST):$(BRIDGE_PORT)/simulate \
		-H 'Content-Type: application/json' \
		-d '{"type":"spawn","team":"$(TEAM)","ballType":"small","count":1,"user":"$(SIM_USER)","gift":{"name":"Test 1","diamondValue":1}}'

gift-10:
	@curl -sS -X POST http://$(BRIDGE_HOST):$(BRIDGE_PORT)/simulate \
		-H 'Content-Type: application/json' \
		-d '{"type":"spawn","team":"$(TEAM)","ballType":"small","count":10,"user":"$(SIM_USER)","gift":{"name":"Test 10","diamondValue":10}}'

gift-50:
	@curl -sS -X POST http://$(BRIDGE_HOST):$(BRIDGE_PORT)/simulate \
		-H 'Content-Type: application/json' \
		-d '{"type":"spawn","team":"$(TEAM)","ballType":"small","count":50,"user":"$(SIM_USER)","gift":{"name":"Test 50","diamondValue":50}}'

gift-100:
	@curl -sS -X POST http://$(BRIDGE_HOST):$(BRIDGE_PORT)/simulate \
		-H 'Content-Type: application/json' \
		-d '{"type":"spawn","team":"$(TEAM)","ballType":"medium","count":1,"user":"$(SIM_USER)","gift":{"name":"Test 100","diamondValue":100}}'

gift-500:
	@curl -sS -X POST http://$(BRIDGE_HOST):$(BRIDGE_PORT)/simulate \
		-H 'Content-Type: application/json' \
		-d '{"type":"spawn","team":"$(TEAM)","ballType":"medium","count":10,"user":"$(SIM_USER)","gift":{"name":"Test 500","diamondValue":500}}'

gift-1000:
	@curl -sS -X POST http://$(BRIDGE_HOST):$(BRIDGE_PORT)/simulate \
		-H 'Content-Type: application/json' \
		-d '{"type":"spawn","team":"$(TEAM)","ballType":"big","count":1,"user":"$(SIM_USER)","gift":{"name":"Test 1000","diamondValue":1000}}'

gift-2000:
	@curl -sS -X POST http://$(BRIDGE_HOST):$(BRIDGE_PORT)/simulate \
		-H 'Content-Type: application/json' \
		-d '{"type":"spawn","team":"$(TEAM)","ballType":"ultra","count":1,"user":"$(SIM_USER)","gift":{"name":"Test 2000","diamondValue":2000}}'

gift-5000:
	@curl -sS -X POST http://$(BRIDGE_HOST):$(BRIDGE_PORT)/simulate \
		-H 'Content-Type: application/json' \
		-d '{"type":"spawn","team":"$(TEAM)","ballType":"big","count":0,"user":"$(SIM_USER)","gift":{"name":"Test 5000","diamondValue":5000},"power":{"type":"enemy-wipe"}}'
