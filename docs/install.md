# Installation on the engine host

Requirements: oVirt Engine 4.5 on EL9 (CentOS Stream 9, AlmaLinux, Rocky),
podman 4.4 or newer **or** docker (20.10 or newer), ovirt-provider-ovn
1.3.1 or newer configured (by `engine-setup`). The UI reads the port `status`
and the network `ovn_metadata_enabled` of 1.3.x; with an older provider ports
show as down and responses fall outside the contracts. Several fixed IPs on a
port and choosing the address of a floating IP (`fixed_ip_address`) need
1.5.0; 1.3.1 and 1.4.0 refuse a port with more than one address (400), the
rest of the UI works with them. DNS names of ports (the DNS domain of a
network, the DNS name of a port) are shown only when the provider lists the
`dns-integration` extension: a provider with DNS support and
`[NETWORK] ovn-dns-enabled = true`. A load balancer gets its DNS name on its
own pages; it is the name of its VIP port (see `docs/provider-issues.md`,
#17). Names resolve fully only on EL9 or later
hosts with ovn-controller 24.03 or later; EL8 hosts can not have it (see the
provider's README).

## Packages

| Package | Content |
|---|---|
| `ovirt-provider-ovn-ui-plugin-podman` (noarch) | for hosts with **podman**: WebAdmin UI plugin `OvnPlugin` (Network -> OVN), Apache config, quadlet unit `ovirt-provider-ovn-ui`, `/etc/ovirt-provider-ovn-ui/ui.env` |
| `ovirt-provider-ovn-ui-plugin-docker` (noarch) | for hosts with **docker**: the same, with a systemd unit `ovirt-provider-ovn-ui` that runs `docker run` |
| `ovirt-provider-ovn-ui-image` (x86_64, aarch64) | optional: the container image, loaded into podman or docker |

The `-podman` and `-docker` packages conflict with each other; install the
one for the container engine of the host.

```sh
dnf install ./ovirt-provider-ovn-ui-plugin-podman-<version>-1.el9.noarch.rpm
# or, on a docker host:
dnf install ./ovirt-provider-ovn-ui-plugin-docker-<version>-1.el9.noarch.rpm
# switching: dnf swap ovirt-provider-ovn-ui-plugin-podman ./ovirt-provider-ovn-ui-plugin-docker-<version>-1.el9.noarch.rpm
# the image: from the RPM ...
dnf install ./ovirt-provider-ovn-ui-image-<version>-1.el9.x86_64.rpm
# ... or built or pulled by hand, see "The image" below
```

Then reload WebAdmin: **Network -> OVN**.

## What the packages set up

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
- The unit `ovirt-provider-ovn-ui.service` (started on boot): host network,
  BFF on `127.0.0.1:8099`, read-only root, no capabilities, user 1001
  (`/usr/libexec/ovirt-provider-ovn-ui/engine` prints the engine):
  - `-podman`: systemd generates the unit from the quadlet file
    `/etc/containers/systemd/ovirt-provider-ovn-ui.container`.
  - `-docker`: `/usr/lib/systemd/system/ovirt-provider-ovn-ui.service` runs
    `docker run`; the package enables it.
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

## The image

The units use a local image named `ovirt-provider-ovn-ui:<version>` (the
version of the RPM), without a registry, and never pull it. Provide it in one
of these ways:

```sh
# the -image RPM (podman load / docker load)
dnf install ./ovirt-provider-ovn-ui-image-<version>-1.el9.x86_64.rpm
# pulled from GitHub Container Registry and tagged with the local name
podman pull ghcr.io/ride7thus/ovirt-provider-ovn-ui:<version>
podman tag ghcr.io/ride7thus/ovirt-provider-ovn-ui:<version> ovirt-provider-ovn-ui:<version>
# (docker: the same with docker pull / docker tag)
# built on the host from the sources (tags :<version> and :latest)
make image ENGINE=podman            # or ENGINE=docker
```

Images in `ghcr.io/ride7thus/ovirt-provider-ovn-ui` (linux/amd64 and
linux/arm64):

| Tag | Image |
|---|---|
| `<version>`, for example `0.2.0` | the release `v<version>` |
| `<major>.<minor>`, for example `0.2` | the latest release of that line |
| `latest` | the latest release |
| `main`, `sha-<commit>` | the current `main`, not a release |

## Updating the UI

Provide the new image (as above), then point the unit at it if the tag
changed and restart:

```sh
# podman: a drop-in of the quadlet unit
mkdir -p /etc/containers/systemd/ovirt-provider-ovn-ui.container.d
printf '[Container]\nImage=ovirt-provider-ovn-ui:latest\n' \
  > /etc/containers/systemd/ovirt-provider-ovn-ui.container.d/60-image.conf
systemctl daemon-reload
# docker: IMAGE= in /etc/ovirt-provider-ovn-ui/ui.env
echo IMAGE=ovirt-provider-ovn-ui:latest >> /etc/ovirt-provider-ovn-ui/ui.env

systemctl restart ovirt-provider-ovn-ui
```

The RPM changes only when the plugin, the Apache config or the units change.

## Checks

```sh
/usr/libexec/ovirt-provider-ovn-ui/engine     # podman or docker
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
make image            # production image ovirt-provider-ovn-ui:<version> and :latest
make image-tar PLATFORM=linux/amd64   # image tarball for the -image RPM
make rpm              # dist/rpmbuild/RPMS/...: -podman and -docker (the -image RPM too when the tarball exists)
```
