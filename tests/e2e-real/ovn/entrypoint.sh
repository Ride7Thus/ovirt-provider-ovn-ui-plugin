#!/bin/bash
# Starts NB/SB ovsdb-server and ovn-northd, listening on 6641/6642.
set -e
ctl=/usr/share/ovn/scripts/ovn-ctl
$ctl --db-nb-create-insecure-remote=yes --db-sb-create-insecure-remote=yes start_northd
ovn-nbctl set-connection ptcp:6641:0.0.0.0 -- set connection . inactivity_probe=60000
ovn-sbctl set-connection ptcp:6642:0.0.0.0 -- set connection . inactivity_probe=60000
# a gateway chassis so that router gateways and floating IPs can be bound
ovn-sbctl --may-exist chassis-add gw1 geneve 127.0.0.1
echo "ovn ready"
exec tail -F /var/log/ovn/ovn-northd.log
