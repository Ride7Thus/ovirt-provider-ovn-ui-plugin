# oVirt WebAdmin UI plugin (Network -> OVN) for ovirt-provider-ovn.
# The plugin only adds the menu entry; the UI runs as a container on the
# engine host behind the engine's Apache. One package per container engine,
# the two conflict with each other:
#   ovirt-provider-ovn-ui-plugin-podman  quadlet unit (podman >= 4.4)
#   ovirt-provider-ovn-ui-plugin-docker  systemd unit running docker
# Both provide ovirt-provider-ovn-ui-plugin and install the same plugin,
# Apache configuration, prepare unit and ui.env; the unit is named
# ovirt-provider-ovn-ui in both.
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
License:        GPLv2+
URL:            https://github.com/Ride7Thus/ovirt-provider-ovn-ui-plugin
Source0:        %{name}-%{version}.tar.gz
BuildArch:      noarch

BuildRequires:  systemd-rpm-macros

%global common_requires \
Provides:       %{name} = %{version}-%{release} \
Requires:       httpd \
Requires:       mod_ssl \
Requires:       python3 \
Requires:       curl \
Requires(post): policycoreutils-python-utils \
Requires(postun): policycoreutils-python-utils \
Recommends:     ovirt-provider-ovn \
Recommends:     ovirt-engine-webadmin-portal

%global common_description \
Web UI to manage ovirt-provider-ovn from oVirt WebAdmin: networks, subnets,\
ports, routers (interfaces, static routes, external gateway and SNAT),\
floating IPs, security groups and load balancers, with a dashboard and an\
interactive topology. It opens from Network -> OVN.\
\
The package installs the WebAdmin UI plugin (OvnPlugin), the Apache\
configuration that serves /ovirt-provider-ovn-ui/ and the unit %{service}\
that runs the UI container (%{ui_image}).

%description
%{common_description}

%package podman
Summary:        oVirt WebAdmin UI for ovirt-provider-ovn, run with podman
%{common_requires}
Requires:       podman >= 4.4
Conflicts:      %{name}-docker

%description podman
%{common_description}
The container runs with podman: a quadlet unit in
/etc/containers/systemd.

%package docker
Summary:        oVirt WebAdmin UI for ovirt-provider-ovn, run with docker
%{common_requires}
Requires:       /usr/bin/docker
Conflicts:      %{name}-podman

%description docker
%{common_description}
The container runs with docker: a systemd unit running docker run.

%prep
%setup -q

%build

%install
install -d %{buildroot}%{_datadir}/ovirt-engine/ui-plugins/ovn-resources
install -m 0644 plugin/ovn.json %{buildroot}%{_datadir}/ovirt-engine/ui-plugins/ovn.json
install -m 0644 plugin/ovn-resources/* %{buildroot}%{_datadir}/ovirt-engine/ui-plugins/ovn-resources/
install -D -m 0644 packaging/httpd/z-ovirt-provider-ovn-ui.conf %{buildroot}%{_sysconfdir}/httpd/conf.d/z-ovirt-provider-ovn-ui.conf
install -D -m 0640 packaging/ovirt-provider-ovn-ui.env %{buildroot}%{_sysconfdir}/%{service}/ui.env
install -D -m 0755 packaging/libexec/prepare %{buildroot}%{_libexecdir}/%{service}/prepare
install -D -m 0755 packaging/libexec/engine %{buildroot}%{_libexecdir}/%{service}/engine
install -D -m 0644 packaging/systemd/%{service}-prepare.service %{buildroot}%{_unitdir}/%{service}-prepare.service

sed 's|@IMAGE@|%{ui_image}|' packaging/systemd/%{service}.container > %{service}.container
install -D -m 0644 %{service}.container %{buildroot}%{_sysconfdir}/containers/systemd/%{service}.container
install -d %{buildroot}%{_sysconfdir}/containers/systemd/%{service}.container.d

sed 's|@IMAGE@|%{ui_image}|' packaging/systemd/%{service}-docker.service > %{service}.service
install -D -m 0644 %{service}.service %{buildroot}%{_unitdir}/%{service}.service

cat > common.files <<EOF
%%license LICENSE
%%doc README.md docs/install.md
%{_datadir}/ovirt-engine/ui-plugins/ovn.json
%{_datadir}/ovirt-engine/ui-plugins/ovn-resources/
%%config(noreplace) %{_sysconfdir}/httpd/conf.d/z-ovirt-provider-ovn-ui.conf
%%dir %{_sysconfdir}/%{service}
%%config(noreplace) %%attr(0640,root,root) %{_sysconfdir}/%{service}/ui.env
%{_unitdir}/%{service}-prepare.service
%%dir %{_libexecdir}/%{service}
%{_libexecdir}/%{service}/prepare
%{_libexecdir}/%{service}/engine
EOF

%global common_post \
semanage port -a -t http_port_t -p tcp %{ui_port} 2>/dev/null || semanage port -m -t http_port_t -p tcp %{ui_port} 2>/dev/null || : \
systemctl daemon-reload >/dev/null 2>&1 || : \
if [ $1 -eq 1 ]; then \
    systemctl start %{service}.service >/dev/null 2>&1 || : \
else \
    systemctl try-restart %{service}.service >/dev/null 2>&1 || : \
fi \
systemctl try-reload-or-restart httpd.service >/dev/null 2>&1 || : \
if [ $1 -eq 1 ]; then \
    echo "ovirt-provider-ovn-ui: image %{ui_image}; reload oVirt WebAdmin to see Network -> OVN." \
fi

%global common_preun \
if [ $1 -eq 0 ]; then \
    systemctl stop %{service}.service >/dev/null 2>&1 || : \
    systemctl disable %{service}.service >/dev/null 2>&1 || : \
fi

%global common_postun \
systemctl daemon-reload >/dev/null 2>&1 || : \
if [ $1 -eq 0 ]; then \
    semanage port -d -t http_port_t -p tcp %{ui_port} 2>/dev/null || : \
    systemctl try-reload-or-restart httpd.service >/dev/null 2>&1 || : \
fi

%post podman
%{common_post}

%post docker
systemctl daemon-reload >/dev/null 2>&1 || :
systemctl enable %{service}.service >/dev/null 2>&1 || :
%{common_post}

%preun podman
%{common_preun}

%preun docker
%{common_preun}

%postun podman
%{common_postun}

%postun docker
%{common_postun}

%files podman -f common.files
%{_sysconfdir}/containers/systemd/%{service}.container
%dir %{_sysconfdir}/containers/systemd/%{service}.container.d

%files docker -f common.files
%{_unitdir}/%{service}.service

%changelog
* Sun Dec 27 2026 Ride7Thus <dred924@gmail.com> - 0.3.0-1
- Several fixed IPs on a port (needs the ovirt-provider-ovn release after 1.4.0)
- Floating IPs: the fixed IP is chosen on a port with several IPv4 addresses
- Load balancer members: any address of a port with several fixed IPs
- Port dialog: security groups filtered by name, count of the selected ones
* Fri Dec 04 2026 Ride7Thus <dred924@gmail.com> - 0.2.0-1
- Needs ovirt-provider-ovn 1.3.1
- OVN metadata service of networks (ovn_metadata_enabled)
- Addresses reserved by the provider (metadata port) shown at the address field
- Port state from status; admin_state_up shown as Enabled
- Clearing a router gateway by PUT; the Default group keeps its name on edit
* Wed Dec 02 2026 Ride7Thus <dred924@gmail.com> - 0.1.1-1
- VM names for ports of the engine (device_id = vNIC id)
- Column resizing in WebKit browsers; column separators always visible
* Wed Dec 02 2026 Ride7Thus <dred924@gmail.com> - 0.1.0-1
- Packages per container engine: -podman (quadlet) and -docker
- Local image name without registry
- License GPLv2+, as ovirt-provider-ovn
* Sun Nov 29 2026 Ride7Thus <dred924@gmail.com> - 0.1.0-1
- Network -> OVN UI plugin, UI container, Apache and quadlet setup
