# Installation on the engine host

Requirements: oVirt Engine 4.5 on EL9 (CentOS Stream 9, AlmaLinux, Rocky),
podman 4.4 or newer, ovirt-provider-ovn configured (by `engine-setup`).

## Packages

| Package | Content |
|---|---|
| `ovirt-provider-ovn-ui-plugin` (noarch) | WebAdmin UI plugin `OvnPlugin` (Network -> OVN), Apache config, podman quadlet unit `ovirt-provider-ovn-ui`, `/etc/ovirt-provider-ovn-ui/ui.env` |
| `ovirt-provider-ovn-ui-image` (x86_64, aarch64) | optional: the container image, for hosts without registry access |

```sh
dnf install ./ovirt-provider-ovn-ui-plugin-<version>-1.el9.noarch.rpm
# without registry access, in addition:
dnf install ./ovirt-provider-ovn-ui-image-<version>-1.el9.x86_64.rpm
```

Then reload WebAdmin: **Network -> OVN**.

## What the package sets up

```
Browser ──https──> Apache (engine) ──/ovirt-provider-ovn-ui/──> 127.0.0.1:8099
                                                                 container ovirt-provider-ovn-ui
                                                                 ├─> provider :9696 / :35357 / :9876
                                                                 └─> engine /ovirt-engine/api (VM names)
```

- `/usr/share/ovirt-engine/ui-plugins/ovn.json` and `ovn-resources/`: the UI
  plugin. `config.menuContainerId` in `ovn.json` is the WebAdmin primary menu
  (`network`); `config.uiUrl` the page.
- `/etc/httpd/conf.d/z-ovirt-provider-ovn-ui.conf`: `ProxyPass` of
  `/ovirt-provider-ovn-ui/` to `127.0.0.1:8099`, frames allowed for the same
  origin only. SELinux: port 8099 gets the `http_port_t` type.
- `/etc/containers/systemd/ovirt-provider-ovn-ui.container`: quadlet unit,
  systemd generates `ovirt-provider-ovn-ui.service` (started on boot).
  Host network, BFF on `127.0.0.1:8099`, read-only root, no capabilities,
  user 1001, `AutoUpdate=registry`.
- `ovirt-provider-ovn-ui-prepare.service` (`/usr/libexec/ovirt-provider-ovn-ui/prepare`,
  run before every start of the container) reads the
  ovirt-provider-ovn configuration (`/etc/ovirt-provider-ovn/*.conf`, `conf.d`)
  at every start and writes `/run/ovirt-provider-ovn-ui/auto.env`: the
  provider URLs (`provider-host`, ports, `https-enabled`), the load balancer
  API (`octavia-port`, 0 = disabled), the engine URL (`ovirt-host` +
  `ovirt-base`), and copies the engine CA (`ovirt-ca-file`).
- `/etc/ovirt-provider-ovn-ui/ui.env`: overrides of those values.

## Authentication

The UI uses the SSO token of the WebAdmin session (handed over by the UI
plugin) as `X-Auth-Token`. The provider validates it with its auth plugin
(`[AUTH] auth-plugin`): with `AuthorizationByUserName` only
`ovirt-admin-user-name` (default `admin@internal`) may manage OVN; use
`AuthorizationByRole` or `AuthorizationByGroup` for other users.

## Updating the UI

```sh
podman auto-update            # pulls a newer image of the same tag and restarts
# or another version:
mkdir -p /etc/containers/systemd/ovirt-provider-ovn-ui.container.d
printf '[Container]\nImage=ghcr.io/ride7thus/ovirt-provider-ovn-ui:<version>\n' \
  > /etc/containers/systemd/ovirt-provider-ovn-ui.container.d/60-image.conf
systemctl daemon-reload && systemctl restart ovirt-provider-ovn-ui
```

The RPM changes only when the plugin, the Apache config or the unit change.

## Checks

```sh
systemctl status ovirt-provider-ovn-ui
curl -s http://127.0.0.1:8099/healthz
curl -sk https://$(hostname -f)/ovirt-provider-ovn-ui/healthz
cat /run/ovirt-provider-ovn-ui/auto.env
journalctl -u ovirt-provider-ovn-ui
```

Provider unreachable from the UI (`502` in the UI): check the URLs in
`auto.env`; with `https-enabled=true` the provider certificate is issued for
`provider-host`, so `localhost` does not match.

## Building

```sh
make image            # production image (ghcr.io/ride7thus/ovirt-provider-ovn-ui:<version>)
make image-tar PLATFORM=linux/amd64   # image tarball for the -image RPM
make rpm              # dist/rpmbuild/RPMS/... (the -image RPM too when the tarball exists)
```
