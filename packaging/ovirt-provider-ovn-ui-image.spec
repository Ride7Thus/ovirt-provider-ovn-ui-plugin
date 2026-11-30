# Offline installation: the UI container image as an RPM. Installs the
# image into the local podman storage and points the quadlet unit at it
# (no registry access needed on the engine host).
#
#   rpmbuild -bb --define 'ui_version 0.1.0' --target x86_64 ...

%{!?ui_version: %global ui_version 0.0.0}
%global service ovirt-provider-ovn-ui
%global local_image localhost/ovirt-provider-ovn-ui:%{ui_version}
# the tarball is a container image, nothing to strip or inspect
%global debug_package %{nil}
%global __os_install_post %{nil}

Name:           ovirt-provider-ovn-ui-image
Version:        %{ui_version}
Release:        1%{?dist}
Summary:        Container image of the oVirt OVN UI, for hosts without registry access
License:        Apache-2.0
URL:            https://github.com/Ride7Thus/ovirt-provider-ovn-ui-plugin
Source0:        ovirt-provider-ovn-ui-image.tar
ExclusiveArch:  x86_64 aarch64

Requires:       ovirt-provider-ovn-ui-plugin = %{version}
Requires:       podman >= 4.4

%description
The container image of ovirt-provider-ovn-ui (%{local_image}). Installing
it loads the image into podman and makes the %{service} unit use it instead
of pulling from the registry.

%prep

%build

%install
install -D -m 0644 %{SOURCE0} %{buildroot}%{_datadir}/%{service}/image.tar
install -d %{buildroot}%{_sysconfdir}/containers/systemd/%{service}.container.d
cat > %{buildroot}%{_sysconfdir}/containers/systemd/%{service}.container.d/50-local-image.conf <<EOF
# installed by %{name}: use the image loaded from the RPM, never pull
[Container]
Image=%{local_image}
Pull=never
AutoUpdate=local
EOF

%post
podman load -q -i %{_datadir}/%{service}/image.tar >/dev/null || :
systemctl daemon-reload >/dev/null 2>&1 || :
systemctl try-restart %{service}.service >/dev/null 2>&1 || systemctl start %{service}.service >/dev/null 2>&1 || :

%postun
systemctl daemon-reload >/dev/null 2>&1 || :
if [ $1 -eq 0 ]; then
    podman rmi %{local_image} >/dev/null 2>&1 || :
    systemctl try-restart %{service}.service >/dev/null 2>&1 || :
fi

%files
%{_datadir}/%{service}/image.tar
%config %{_sysconfdir}/containers/systemd/%{service}.container.d/50-local-image.conf

%changelog
* Sun Nov 29 2026 Ride7Thus <noreply@example.com> - %{ui_version}-1
- Container image of ovirt-provider-ovn-ui for offline installation
