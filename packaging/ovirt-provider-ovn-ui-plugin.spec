# oVirt WebAdmin UI plugin (Network -> OVN) for ovirt-provider-ovn.
# The plugin only adds the menu entry; the UI runs as a container on the
# engine host behind the engine's Apache: a podman quadlet unit, or a docker
# unit of the same name when podman is not installed.
#
#   rpmbuild -ba --define 'ui_version 0.1.0' [--define 'ui_image ovirt-provider-ovn-ui:latest'] ...

%{!?ui_version: %global ui_version 0.0.0}
# a local image name without registry: built, loaded (the -image RPM) or
# pulled and tagged on the host; the units never pull
%{!?ui_image: %global ui_image ovirt-provider-ovn-ui:%{ui_version}}
%global service ovirt-provider-ovn-ui
%global ui_port 8099

Name:           ovirt-provider-ovn-ui-plugin
Version:        %{ui_version}
Release:        1%{?dist}
Summary:        oVirt WebAdmin UI for ovirt-provider-ovn (Network -> OVN)
License:        Apache-2.0
URL:            https://github.com/Ride7Thus/ovirt-provider-ovn-ui-plugin
Source0:        %{name}-%{version}.tar.gz
BuildArch:      noarch

BuildRequires:  systemd-rpm-macros
Requires:       httpd
Requires:       mod_ssl
Requires:       (podman >= 4.4 or /usr/bin/docker)
Requires:       python3
Requires:       curl
Requires(post): policycoreutils-python-utils
Requires(postun): policycoreutils-python-utils
Recommends:     ovirt-provider-ovn
Recommends:     ovirt-engine-webadmin-portal

%description
Web UI to manage ovirt-provider-ovn from oVirt WebAdmin: networks, subnets,
ports, routers (interfaces, static routes, external gateway and SNAT),
floating IPs, security groups and load balancers, with a dashboard and an
interactive topology. It opens from Network -> OVN.

The package installs the WebAdmin UI plugin (OvnPlugin), the Apache
configuration that serves /ovirt-provider-ovn-ui/ and the unit %{service}
that runs the UI container (%{ui_image}) with podman (quadlet) or, when
podman is not installed, with docker.
The UI is updated with a newer image.

%prep
%setup -q

%build
# nothing to build: the UI is the container image

%install
install -d %{buildroot}%{_datadir}/ovirt-engine/ui-plugins/ovn-resources
install -m 0644 plugin/ovn.json %{buildroot}%{_datadir}/ovirt-engine/ui-plugins/ovn.json
install -m 0644 plugin/ovn-resources/* %{buildroot}%{_datadir}/ovirt-engine/ui-plugins/ovn-resources/

install -D -m 0644 packaging/httpd/z-ovirt-provider-ovn-ui.conf %{buildroot}%{_sysconfdir}/httpd/conf.d/z-ovirt-provider-ovn-ui.conf
install -D -m 0640 packaging/ovirt-provider-ovn-ui.env %{buildroot}%{_sysconfdir}/%{service}/ui.env
install -D -m 0755 packaging/libexec/prepare %{buildroot}%{_libexecdir}/%{service}/prepare
install -d %{buildroot}%{_sysconfdir}/containers/systemd/%{service}.container.d
sed 's|@IMAGE@|%{ui_image}|' packaging/systemd/%{service}.container > %{service}.container
install -D -m 0644 %{service}.container %{buildroot}%{_sysconfdir}/containers/systemd/%{service}.container
# docker variant: shadowed by the unit podman generates from the quadlet file
sed 's|@IMAGE@|%{ui_image}|' packaging/systemd/%{service}-docker.service > %{service}.service
install -D -m 0644 %{service}.service %{buildroot}%{_unitdir}/%{service}.service
install -D -m 0755 packaging/libexec/engine %{buildroot}%{_libexecdir}/%{service}/engine
install -D -m 0644 packaging/systemd/%{service}-prepare.service %{buildroot}%{_unitdir}/%{service}-prepare.service

%post
# Apache may connect to the UI port
semanage port -a -t http_port_t -p tcp %{ui_port} 2>/dev/null || \
    semanage port -m -t http_port_t -p tcp %{ui_port} 2>/dev/null || :
systemctl daemon-reload >/dev/null 2>&1 || :
# podman: the generated unit is enabled by its [Install] section;
# docker: the unit in %{_unitdir} is enabled here
if [ "$(%{_libexecdir}/%{service}/engine 2>/dev/null)" = docker ]; then
    systemctl enable %{service}.service >/dev/null 2>&1 || :
fi
if [ $1 -eq 1 ]; then
    systemctl start %{service}.service >/dev/null 2>&1 || :
else
    systemctl try-restart %{service}.service >/dev/null 2>&1 || :
fi
systemctl try-reload-or-restart httpd.service >/dev/null 2>&1 || :
if [ $1 -eq 1 ]; then
    echo "ovirt-provider-ovn-ui: container engine $(%{_libexecdir}/%{service}/engine 2>&1), image %{ui_image}."
    echo "ovirt-provider-ovn-ui: reload oVirt WebAdmin to see Network -> OVN."
fi

%preun
if [ $1 -eq 0 ]; then
    systemctl stop %{service}.service >/dev/null 2>&1 || :
    systemctl disable %{service}.service >/dev/null 2>&1 || :
fi

%postun
systemctl daemon-reload >/dev/null 2>&1 || :
if [ $1 -eq 0 ]; then
    semanage port -d -t http_port_t -p tcp %{ui_port} 2>/dev/null || :
    systemctl try-reload-or-restart httpd.service >/dev/null 2>&1 || :
fi

%files
%doc README.md docs/install.md
%{_datadir}/ovirt-engine/ui-plugins/ovn.json
%{_datadir}/ovirt-engine/ui-plugins/ovn-resources/
%config(noreplace) %{_sysconfdir}/httpd/conf.d/z-ovirt-provider-ovn-ui.conf
%dir %{_sysconfdir}/%{service}
%config(noreplace) %attr(0640,root,root) %{_sysconfdir}/%{service}/ui.env
%{_sysconfdir}/containers/systemd/%{service}.container
%{_unitdir}/%{service}-prepare.service
%{_unitdir}/%{service}.service
%dir %{_sysconfdir}/containers/systemd/%{service}.container.d
%dir %{_libexecdir}/%{service}
%{_libexecdir}/%{service}/prepare
%{_libexecdir}/%{service}/engine

%changelog
* Wed Dec 02 2026 Ride7Thus <noreply@example.com> - %{ui_version}-1
- docker when podman is not installed; local image name without registry
* Sun Nov 29 2026 Ride7Thus <noreply@example.com> - %{ui_version}-1
- Network -> OVN UI plugin, UI container, Apache and quadlet setup
