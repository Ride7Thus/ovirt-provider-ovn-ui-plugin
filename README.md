# ovirt-provider-ovn-ui-plugin

oVirt WebAdmin UI for [ovirt-provider-ovn](../ovirt-provider-ovn): manage
networks, subnets, ports, routers (interfaces, static routes, external
gateway / SNAT), floating IPs, security groups and load balancers, with a
dashboard and an interactive topology. Opens from **Network → OVN**.

- The WebAdmin UI plugin (`plugin/`) only adds the menu entry and hands the
  SSO token to the page.
- The page and its backend run in a container on the engine host behind
  Apache (`/ovirt-provider-ovn-ui/`), so the UI is updated by pulling a new
  image.
- The UI is built against the provider's OpenAPI contracts (`contracts/`).

Docs: [installation](docs/install.md), [architecture](docs/architecture.md),
[development](docs/development.md), [provider issues](docs/provider-issues.md).

```sh
make image rpm      # container image + RPMs (dist/rpmbuild/RPMS/)
# on the engine host, the package for its container engine:
dnf install ./ovirt-provider-ovn-ui-plugin-podman-*.noarch.rpm   # or -docker-*.noarch.rpm
```

Screenshots of every screen: [`screenshots/index.html`](screenshots/index.html).

## License

GNU General Public License, version 2 or later (GPLv2+), as
ovirt-provider-ovn. See [LICENSE](LICENSE).
