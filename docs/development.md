# Development

Everything runs in containers. The host needs only `make` and `podman`
(or `docker`): no Node.js, npm, Playwright or rpmbuild on the host.
`node_modules` lives in named volumes, never in the working tree.

```sh
make deps            # build the dev image (node + playwright) and npm install
make dev             # mock provider + BFF + Vite (HMR) + fake WebAdmin
                     #   UI:       http://localhost:5173/  (any user, any password)
                     #   WebAdmin: http://localhost:8080/ovirt-engine/webadmin/  -> Network -> OVN
make test            # unit tests (vitest)
make lint typecheck
make e2e             # Playwright against the mock, compared with screenshots/
make e2e-browsers    # the @browsers interaction tests in Firefox and WebKit
make screenshots     # re-take screenshots/ and build screenshots/index.html
make coverage        # contract coverage of the e2e run -> tests/e2e/COVERAGE.md
make run CMD="..."   # anything else inside the dev container
make shell
make image           # production image
make image-tar       # image tarball for the offline -image RPM (PLATFORM=linux/amd64)
make rpm             # RPMs, built in a CentOS Stream 9 container
```

## Contracts

`contracts/*.yaml` are the OpenAPI contracts of ovirt-provider-ovn, copied
from `../ovirt-provider-ovn/docs/openapi` (`contracts/SOURCE` records the
commit). After the provider changes its API:

```sh
make contracts-sync   # copy + regenerate packages/shared/src/gen/*.d.ts
make typecheck e2e    # see what broke
```

Resource types in the UI come only from the generated files
(`packages/shared/src/types.ts`). The mock provider validates every request
and response against the contracts: a test fails when the UI sends anything
the contract does not allow.

## Layout

| Path | What |
|---|---|
| `packages/shared` | generated contract types, API client (openapi-fetch), IP helpers |
| `packages/mock-provider` | in-memory provider (Networking, Identity, Load Balancer) + fake engine `/api/vms` |
| `packages/bff` | Fastify server in the container: SPA + proxy to the provider and the engine |
| `packages/ui` | React + PatternFly 5 SPA |
| `plugin/` | WebAdmin UI plugin (`ovn.json`, `ovn-resources/plugin.js`) |
| `tests/e2e` | Playwright specs, fixtures, fake WebAdmin harness |
| `screenshots/` | screenshots per UI section; the visual baseline and the review gallery |

## Screenshots

`shot(page, '<section>', '<NN-name>')` stores `screenshots/<section>/<NN-name>.png`.
`make e2e` compares with the committed files; `make screenshots` re-takes
all of them. Review the changes with `git diff --stat screenshots/` and
`screenshots/index.html`.

The mock is deterministic (seeded ids, fixed clock), the browser runs in the
dev image with bundled fonts, so screenshots are identical on any host.

## Mock provider

One process on port 9000 serves `/network/v2.0`, `/identity/v2.0`,
`/lb/v2` and `/engine/ovirt-engine/api/vms`. Each token is an isolated
provider seeded from a scenario (`default`, `empty`, `no-lb`,
`no-gateway-chassis`, `provider-1.5` without `extraroute-atomic`), so tests
run in parallel. Test control:

- `POST /__mock/sessions {scenario}` -> `{token}`
- `POST /__mock/sessions/<token>/faults {op: "network:listNetworks", status, message, times}`
- `GET /__mock/calls` -> calls per operation, contract violations

## Packaging

| Path | What |
|---|---|
| `container/Containerfile` | production image: SPA + bundled BFF on `ubi9/nodejs-22-minimal`, user 1001 |
| `packaging/ovirt-provider-ovn-ui-plugin.spec` | noarch RPMs `-podman` (quadlet unit) and `-docker` (docker unit): UI plugin, Apache config, prepare unit/script, `ui.env` |
| `packaging/ovirt-provider-ovn-ui-image.spec` | arch RPM with the image tarball (offline hosts) |
| `packaging/build-rpm.sh` | `make rpm`: rpmbuild in `quay.io/centos/centos:stream9` |
| `.github/workflows/image.yml` | publishes the image to `ghcr.io/ride7thus/ovirt-provider-ovn-ui` (amd64, arm64) |

The image workflow runs on a push of the tag `v<version>` (tags
`<version>`, `<major>.<minor>`, `latest`; the tag must match the version
in `package.json`) and on a push to `main` (tags `main`, `sha-<commit>`).
For a release made before the workflow existed, run it by hand: Actions ->
image -> Run workflow, tag `v<version>`
(`gh workflow run image.yml -f tag=v0.2.0`).

Installation and operation: [install.md](install.md).

## e2e against a real provider (`make e2e-real`)

`tests/e2e-real/compose.yaml` starts:

| Service | What |
|---|---|
| `ovn` | OVN 24.03 central from the CentOS NFV SIG: NB/SB ovsdb-server + northd, a fake gateway chassis `gw1` (no ovs-vswitchd, no kernel modules) |
| `provider` | ovirt-provider-ovn from `$(PROVIDER_SRC)` (default `../ovirt-provider-ovn`) on Python 3.12, `NoAuthPlugin`, http, LB API on 9876 |
| `e2e` | the dev image: contract proxy (:9000) -> provider, BFF, fake WebAdmin, Playwright |

- `tests/e2e-real/contract-proxy.ts` stands where the mock stands: the same
  fixtures work, every request and response is validated against
  `contracts/*.yaml`, known provider drift is listed separately.
- `tests/e2e-real/seed.ts` creates a small installation through the proxy.
- The suite (`tests/e2e-real/specs/real.spec.ts`) runs serially with unique
  names; screenshots go to `screenshots-real/` (not committed, never compared).
- The run writes `tests/e2e-real/CONTRACT-REPORT.md`: operations called,
  violations, known drift. Provider bugs found this way are in
  [provider-issues.md](provider-issues.md) and the provider's `BACKLOG.md`.
