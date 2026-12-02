# Maintainers

| Name | GitHub | Email | Area |
|---|---|---|---|
| Ride7Thus | [@Ride7Thus](https://github.com/Ride7Thus) | dred924@gmail.com | everything: UI plugin, web UI and BFF, packaging, releases |

## Contributing

- Bugs and feature requests: [GitHub issues](https://github.com/Ride7Thus/ovirt-provider-ovn-ui-plugin/issues).
- Changes: pull requests against `main` from a `feature/...` or `fix/...`
  branch; CI (`make lint typecheck test e2e e2e-browsers coverage`) must pass.
- Releases: tags `v<version>` with a GitHub release and the RPMs from CI.
  Fixes and minor changes raise the patch version (`0.1.0` -> `0.1.1`), new
  functionality the minor version (`0.1.x` -> `0.2.0`).
- Problems of ovirt-provider-ovn itself go to its repository; known ones are
  listed in [docs/provider-issues.md](docs/provider-issues.md).
