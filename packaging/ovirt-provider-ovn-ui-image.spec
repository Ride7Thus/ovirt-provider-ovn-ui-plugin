# Offline installation: the UI container image as an RPM. Loads the image
# into the storage of the engine that runs the UI (podman or docker, as the
# installed -podman or -docker plugin package says) under the name the units
# use (no registry access needed on the engine host). Podman resolves the
# short name to localhost/..., docker gets a tag with the short name.
#
#   rpmbuild -bb --define 'ui_version 0.1.0' --target x86_64 ...

%{!?ui_version: %global ui_version 0.0.0}
%global service ovirt-provider-ovn-ui
%global local_image localhost/ovirt-provider-ovn-ui:%{ui_version}
%global unit_image ovirt-provider-ovn-ui:%{ui_version}
# the tarball is a container image, nothing to strip or inspect
%global debug_package %{nil}
%global __os_install_post %{nil}

Name:           ovirt-provider-ovn-ui-image
Version:        %{ui_version}
Release:        1%{?dist}
Summary:        Container image of the oVirt OVN UI, for hosts without registry access
License:        GPLv2+
URL:            https://github.com/Ride7Thus/ovirt-provider-ovn-ui-plugin
Source0:        ovirt-provider-ovn-ui-image.tar
Source1:        LICENSE
ExclusiveArch:  x86_64 aarch64

Requires:       ovirt-provider-ovn-ui-plugin = %{version}
Requires:       (podman >= 4.4 or /usr/bin/docker)

%description
The container image of ovirt-provider-ovn-ui (%{unit_image}). Installing
it loads the image into podman or docker, whichever runs the %{service}
unit, and restarts the unit with it.

%prep
cp %{SOURCE1} .

%build

%install
install -D -m 0644 %{SOURCE0} %{buildroot}%{_datadir}/%{service}/image.tar

%post
if [ "$(%{_libexecdir}/%{service}/engine 2>/dev/null)" = docker ]; then
    docker load -q -i %{_datadir}/%{service}/image.tar >/dev/null && \
        docker tag %{local_image} %{unit_image} || :
else
    podman load -q -i %{_datadir}/%{service}/image.tar >/dev/null || :
fi
systemctl daemon-reload >/dev/null 2>&1 || :
systemctl try-restart %{service}.service >/dev/null 2>&1 || systemctl start %{service}.service >/dev/null 2>&1 || :

%postun
systemctl daemon-reload >/dev/null 2>&1 || :
if [ $1 -eq 0 ]; then
    if command -v podman >/dev/null 2>&1; then podman rmi %{local_image} >/dev/null 2>&1 || :; fi
    if command -v docker >/dev/null 2>&1; then docker rmi %{unit_image} %{local_image} >/dev/null 2>&1 || :; fi
    systemctl try-restart %{service}.service >/dev/null 2>&1 || :
fi

%files
%license LICENSE
%{_datadir}/%{service}/image.tar

%changelog
* Sun Dec 27 2026 Ride7Thus <dred924@gmail.com> - 0.3.0-1
- Image of version 0.3.0
* Fri Dec 04 2026 Ride7Thus <dred924@gmail.com> - 0.2.0-1
- Image of version 0.2.0
* Wed Dec 02 2026 Ride7Thus <dred924@gmail.com> - 0.1.1-1
- Image of version 0.1.1
* Wed Dec 02 2026 Ride7Thus <dred924@gmail.com> - 0.1.0-1
- Load the image into docker when it runs the UI (-docker plugin package)
- No quadlet drop-in: the units use the short image name
* Sun Nov 29 2026 Ride7Thus <dred924@gmail.com> - 0.1.0-1
- Container image of ovirt-provider-ovn-ui for offline installation
