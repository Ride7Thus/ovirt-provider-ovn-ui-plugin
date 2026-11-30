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
make image rpm      # container image + RPM (dist/rpmbuild/RPMS/)
dnf install ./ovirt-provider-ovn-ui-plugin-*.noarch.rpm   # on the engine host
```

Screenshots of every screen: [`screenshots/index.html`](screenshots/index.html).
