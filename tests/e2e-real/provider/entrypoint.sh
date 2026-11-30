#!/bin/sh
# python-ovs "tcp:" remotes need an IP address, not a host name: resolve the
# OVN container and write the remotes into conf.d (after 10-e2e.conf).
set -e
ovn_ip=$(python3 -c "import socket; print(socket.gethostbyname('${OVN_HOST:-ovn}'))")
printf '[OVN REMOTE]\novn-remote=tcp:%s:6641\novn-sb-remote=tcp:%s:6642\n' "$ovn_ip" "$ovn_ip" \
    > /etc/ovirt-provider-ovn/conf.d/20-ovn-ip.conf
cp /src/provider/ovirt-provider-ovn.conf /etc/ovirt-provider-ovn/ovirt-provider-ovn.conf
exec python3 ovirt_provider_ovn.py
