# All targets run inside containers: the host only needs podman (or docker)
# and make. See docs/development.md.

ENGINE ?= $(shell command -v podman 2>/dev/null || command -v docker 2>/dev/null)
ifeq ($(ENGINE),)
$(error neither podman nor docker found in PATH)
endif

VERSION := $(shell sed -n 's/^  "version": "\(.*\)",/\1/p' package.json)
PLAYWRIGHT_VERSION := $(shell sed -n 's/.*"@playwright\/test": "\(.*\)".*/\1/p' package.json)

DEV_IMAGE ?= localhost/ovirt-provider-ovn-ui-dev:$(PLAYWRIGHT_VERSION)
# local image name without registry (podman stores it as localhost/...); the
# units on the engine use the same name. To publish: make image IMAGE=<registry>/...
IMAGE ?= ovirt-provider-ovn-ui:$(VERSION)
# build of the image: commit (-dirty with uncommitted changes) and UTC date
COMMIT := $(shell git describe --always --dirty --abbrev=7 2>/dev/null || echo unknown)
BUILD_DATE := $(shell date -u +%Y-%m-%dT%H:%M:%SZ)
BUILD_ARGS = --build-arg APP_VERSION=$(VERSION) --build-arg APP_COMMIT=$(COMMIT) --build-arg APP_BUILD_DATE=$(BUILD_DATE)
NODE_MODULES_VOLUME ?= ovirt-provider-ovn-ui-node-modules
PROVIDER_SRC ?= ../ovirt-provider-ovn

# Files created in the bind mount belong to the host user (rootless podman
# maps root to the user already; docker on Linux needs --user).
ifneq ($(findstring docker,$(ENGINE)),)
ifeq ($(shell uname -s),Linux)
USER_FLAGS := --user $(shell id -u):$(shell id -g)
endif
endif

TTY := $(shell [ -t 0 ] && echo -it)

PACKAGES := shared mock-provider bff ui
# node_modules (root and the nested ones npm creates for version conflicts)
# live in named volumes, never on the host.
NM_VOLUMES := -v $(NODE_MODULES_VOLUME):/work/node_modules \
	$(foreach p,$(PACKAGES),-v $(NODE_MODULES_VOLUME)-$(p):/work/packages/$(p)/node_modules)

RUN = $(ENGINE) run --rm $(TTY) $(USER_FLAGS) \
	-v $(CURDIR):/work:z $(NM_VOLUMES) \
	-w /work $(RUN_FLAGS) $(DEV_IMAGE)

.PHONY: help dev-image deps gen contracts-sync typecheck lint test e2e e2e-browsers screenshots \
	coverage dev shell run build image image-tar rpm srpm e2e-real clean

help:
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | sed 's/:.*## /\t/' | column -t -s "$$(printf '\t')"

dev-image: ## Build the development/test image (node + playwright)
	$(ENGINE) build --build-arg PLAYWRIGHT_VERSION=$(PLAYWRIGHT_VERSION) \
		-t $(DEV_IMAGE) -f container/Containerfile.dev container

deps: dev-image ## Install npm dependencies into the node_modules volume
	$(RUN) npm install --no-audit

contracts-sync: ## Copy the OpenAPI contracts from $(PROVIDER_SRC) and regenerate types
	cp $(PROVIDER_SRC)/docs/openapi/network-v2.yaml \
	   $(PROVIDER_SRC)/docs/openapi/identity-v2.yaml \
	   $(PROVIDER_SRC)/docs/openapi/load-balancer-v2.yaml contracts/
	printf 'repository: ovirt-provider-ovn\ncommit: %s\npath: docs/openapi\n' \
		"$$(git -C $(PROVIDER_SRC) rev-parse HEAD)" > contracts/SOURCE
	$(MAKE) gen

gen: ## Generate TypeScript types from contracts/*.yaml
	$(RUN) npm run gen

typecheck: ## TypeScript type check of all packages
	$(RUN) npm run typecheck

lint: ## ESLint
	$(RUN) npm run lint

test: ## Unit tests (vitest)
	$(RUN) npm test

e2e: ## Playwright tests against the mock provider, compared with screenshots/
	$(RUN) sh -c 'npm run build && npm run e2e'

e2e-browsers: ## The @browsers tests (interaction) in Firefox and WebKit, without screenshot comparison
	$(RUN) sh -c 'npm run build && npx playwright install --with-deps firefox webkit >/dev/null && \
		for b in firefox webkit; do PW_BROWSER=$$b npx playwright test -c tests/e2e/playwright.config.ts --grep @browsers --ignore-snapshots || exit 1; done'

screenshots: ## Re-take all screenshots into screenshots/ and build screenshots/index.html
	$(RUN) sh -c 'npm run build && npm run screenshots'

coverage: ## Check that every operationId of the contracts is exercised by e2e
	$(RUN) npm run coverage:check -- --strict

dev: RUN_FLAGS = -p 8099:8099 -p 5173:5173 -p 8080:8080
dev: ## UI dev server with hot reload on http://localhost:5173 (mock provider)
	$(RUN) npm run dev

shell: ## Shell in the development container
	$(RUN) bash

run: ## Run CMD="..." in the development container
	$(RUN) sh -c '$(CMD)'

build: ## Build UI and BFF
	$(RUN) npm run build

image: ## Build the production image $(IMAGE) (also tagged :latest)
	$(ENGINE) build $(BUILD_ARGS) -t $(IMAGE) -t $(firstword $(subst :, ,$(IMAGE))):latest -f container/Containerfile .

LOCAL_IMAGE := localhost/ovirt-provider-ovn-ui:$(VERSION)
PLATFORM ?=

image-tar: ## Image tarball for the offline -image RPM (PLATFORM=linux/amd64 to cross-build)
	mkdir -p dist
	$(ENGINE) build $(if $(PLATFORM),--platform $(PLATFORM)) $(BUILD_ARGS) \
		-t $(LOCAL_IMAGE) -f container/Containerfile .
	$(ENGINE) save -o dist/ovirt-provider-ovn-ui-image.tar $(LOCAL_IMAGE)

srpm rpm: ## Build the (s)rpm in an EL9 container
	./packaging/build-rpm.sh $@ $(VERSION) $(IMAGE)

e2e-real: ## Playwright against a real ovirt-provider-ovn ($(PROVIDER_SRC)) + OVN; report in tests/e2e-real/CONTRACT-REPORT.md
	PROVIDER_SRC=$(abspath $(PROVIDER_SRC)) DEV_IMAGE=$(DEV_IMAGE) \
		$(ENGINE) compose -f tests/e2e-real/compose.yaml up --build \
		--abort-on-container-exit --exit-code-from e2e; \
	rc=$$?; $(ENGINE) compose -f tests/e2e-real/compose.yaml down -v >/dev/null 2>&1; exit $$rc

clean: ## Remove build output and the node_modules volume
	rm -rf dist packages/*/dist test-results playwright-report
	-$(ENGINE) volume rm $(NODE_MODULES_VOLUME) $(foreach p,$(PACKAGES),$(NODE_MODULES_VOLUME)-$(p))
