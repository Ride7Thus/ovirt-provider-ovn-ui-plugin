# CLAUDE.md

oVirt WebAdmin UI for ovirt-provider-ovn (Network -> OVN). The plugin
(`plugin/`) only adds the menu entry. The UI is a React + PatternFly 5 SPA
served by a Fastify BFF in a container on the engine host. The BFF proxies
the provider (Networking, Identity, Load Balancer APIs) and the engine
`/api` (VM names). Details: `docs/development.md`, `docs/architecture.md`,
`docs/install.md`.

## Rules

- Edit and create files only with the Edit/Write tools, so the user sees
  them as diffs in VS Code. Never edit files with python, sed, heredocs or
  `cat >` in Bash. Bash is for builds, tests, git and reading.
- Nothing is installed on the host: every command runs in containers
  through `make` (node, npm, Playwright, rpmbuild live in the dev image).
  Use `make run CMD='...'`: single quotes outside, double quotes inside,
  and no `$var` (make expands it).
- `../ovirt-provider-ovn` is a separate repository that the user maintains.
  Read it, but do not commit there. Provider bugs found here go to
  `docs/provider-issues.md`. Change the provider's `BACKLOG.md` only when
  the user asks.
- The provider's OpenAPI contracts are the source of truth. Resource types
  come only from the generated `packages/shared/src/gen` (via
  `packages/shared/src/types.ts`). After the provider changes:
  `make contracts-sync`.
- Commit or push only when asked. Work on a feature branch (`feature/...`,
  `fix/...`) and merge into `main` through a pull request.

## Versions

The version lives in `package.json` (RPMs, image tag and the dashboard take
it from there). Releases are git tags `v<version>` with a GitHub release.

- `0.X.Y` -> `0.X.(Y+1)`: fixes and minor changes.
- `0.X.Y` -> `0.(X+1).0`: new functionality.

## Checks

```sh
make typecheck lint test        # TypeScript, ESLint, vitest
make e2e                        # Playwright against the mock provider, compared with screenshots/
make e2e-browsers               # @browsers tests (pointer, iframe, postMessage) in Firefox and WebKit
make screenshots                # re-take screenshots/ and rebuild screenshots/index.html
make e2e-real                   # against a real provider (../ovirt-provider-ovn) + OVN, in compose
make rpm                        # RPMs in a CentOS Stream 9 container
```

One spec with updated screenshots:
`make run CMD='npm run build && npx playwright test -c tests/e2e/playwright.config.ts --update-snapshots=changed specs/05'`.
After new screenshots: `make run CMD='npx tsx tests/e2e/gallery.ts'`.

## Tests and screenshots

- Every UI feature gets a Playwright test in `tests/e2e/specs/NN-<section>.spec.ts`
  and screenshots via `shot(page, '<section>', '<NN-name>')`. They are
  stored in `screenshots/<section>/`: the visual baseline and the user's
  review gallery. Look at new or changed screenshots before reporting.
- The mock (`packages/mock-provider`) behaves like the real provider,
  including its quirks. It validates every request and response against
  `contracts/`, so a test fails on traffic outside the contract. When the
  provider's behavior changes, change the mock too.
- Every `operationId` of the contracts must be exercised by e2e
  (`make coverage`).
- Test hooks: `?noanim=1&autorefresh=0`, `window.__ovnCy` (topology).
  Fields are addressed by `#id`; selecting an already selected row
  deselects it.

## Packaging

- One spec, two noarch packages that conflict with each other, both with the
  plugin, Apache config and unit `ovirt-provider-ovn-ui`:
  `ovirt-provider-ovn-ui-plugin-podman` (quadlet file) and
  `ovirt-provider-ovn-ui-plugin-docker` (systemd unit running `docker run`).
- `ovirt-provider-ovn-ui-image` (arch): image tarball, loaded into podman or
  docker.
- The units use the local image `ovirt-provider-ovn-ui:<version>`, with no
  registry, and never pull. `make image` passes the version, commit and
  build date, which the dashboard shows.

## UI conventions

- WebAdmin look: compact tables (`ResourceList`), list -> details with
  sub-tabs in the URL, New/Edit/Remove toolbar, oVirt-style dialogs.
- Every user-visible text goes through `useT()` with keys in
  `packages/ui/src/i18n/en.ts`, plus a Russian translation in `ru.ts`.
- The topology graph comes from the pure function `buildTopology` in
  `packages/shared/src/topology.ts` (unit tested). Rendering is done by
  `TopologyGraph` (Cytoscape + ELK).
