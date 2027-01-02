# ovirt-provider-ovn: issues found while building the UI

Behaviour the UI works around, and contract drift, found while building the UI
(`make e2e-real` checks against the real provider). Items marked **fixed** were
fixed in `../ovirt-provider-ovn` (PR #5, 17b8ec90; PR #6, 8d25ac07; PR #13, 0889a16, not merged
yet) and the UI and the mock follow the fixed behaviour. Checked against PR #13 (1.3.1): #3, #5–#7
and #16 are still open.

| # | Area | Issue | UI workaround |
|---|---|---|---|
| 1 | contracts | `identity-v2.yaml`: `Service.type`/`name` enums lack `load-balancer`/`octavia`, but `POST /tokens` returns them when `octavia-port` is set. Strict clients reject real token responses. | **fixed** in the provider (PR #13) |
| 2 | security groups | `PUT /security-groups/{id}` without `name` fails with 500 (`KeyError`). Documented in the contract and BACKLOG. | **fixed** in the provider (17b8ec90); the UI uses the fixed behaviour |
| 3 | routers | `PUT /routers/{id}` without `admin_state_up` sets it to true. | always sends the current `admin_state_up` |
| 4 | routers | `PUT` with `external_gateway_info: null` or `{}` does not remove the gateway; only `remove_router_interface` with the gateway port id does. | **fixed** in the provider (PR #13); "Clear gateway" sends `external_gateway_info: null` |
| 5 | ports | changing `network_id` of a port fails with 500 (`ValueError`) instead of 400. | `network_id` is read-only in the edit dialog |
| 6 | http | no CORS, `OPTIONS` answers 501. | BFF in the same origin |
| 8 | contracts/routers | `ExternalGatewayInfo.external_fixed_ips[].ip_address`/`subnet_id` are nullable in `network-v2.yaml`, but a null address passes validation and `_reserve_network_ip()` fails with `TypeError` (500) instead of 400 or allocating an address. In the provider's `BACKLOG.md`. | **fixed** in the provider (17b8ec90); the UI uses the fixed behaviour |
| 9 | security groups | `POST /security-group-rules` with `remote_ip_prefix` but without `ethertype` fails with 400 "Conflicting value ethertype None for CIDR …": the documented default `IPv4` (`SecurityGroupRuleCreate.ethertype`) is applied after the prefix check. Found by `make e2e-real`. | **fixed** in the provider (17b8ec90); the UI uses the fixed behaviour |
| 10 | contracts/routers | Not in `network-v2.yaml`: with an external gateway the provider adds a default route (`0.0.0.0/0` via the gateway subnet's gateway) that is listed in `routes`, and `PUT routes` replaces the static routes, so a client that leaves it out removes the router's default route. The default-route check only applies when the same request sets `external_gateway_info`. Found by `make e2e-real`. | **fixed** in the provider (17b8ec90); the UI uses the fixed behaviour |
| 11 | routers | `PUT /routers/{id}/remove_router_interface` with `subnet_id` removes the interface and then answers 500 "Object of type UUID is not JSON serializable": `_delete_router_interface_by_subnet()` returns the OVSDB row uuid of the LSP as `port_id` instead of the port id (the LSP name). Found by `make e2e-real`. | **fixed** in the provider (17b8ec90); the UI uses the fixed behaviour |
| 12 | security groups | Rule `description` is lost: `ovndb/acls.py` `get_acl_external_ids()` stores it under `description`, `SecurityGroupRuleMapper` reads `ovirt_rule_description`, so every rule comes back with `description: null`. Found by `make e2e-real`. | **fixed** in the provider (17b8ec90); the UI uses the fixed behaviour |
| 13 | routers | **Critical.** `PUT /routers/{id}` that changes `name` applies it in OVN, answers 404, and from then on the router is missing from `GET /routers` and `GET /routers/{id}` answers 404, until the provider restarts (its IDL cache loses the row). Meanwhile `GET /routers/<new name>` finds it. Not a regression (7f13f070 too). | **fixed** in the provider (8d25ac07) |
| 14 | routers | `status` is wrong: `RouterMapper.row2rest()` tests `if row.enabled`, but `enabled` is an OVSDB optional (a list), so `[False]` gives `ACTIVE` and an unset `enabled` (`[]`, enabled) gives `INACTIVE`. | **fixed** in the provider (8d25ac07) |
| 15 | ports | **A failed `POST /ports` still creates the port.** `OvnTransactionManager.transaction()` commits in `finally`, also when the block raises, and `add_port()` adds the LSP to the transaction before `_get_port_addesses_suffix()` checks the fixed IP. A static IP that is taken answers 400 "The ip X specified is already in use on network N" and leaves a port without an address on the network; the network then can not be removed ("Ports exist for the network"). The UI checks the addresses it knows, but the metadata port's (1.3.0) is not in `GET /ports`, so asking for it always hits this. `update_port()` has the same pattern (the other changes of the PUT are committed). Found by `make e2e-real` (1.3.0). | **fixed** in the provider (PR #13: a failed request commits nothing) |
| 16 | ports/contracts | The IP of a network's metadata port (1.3.0) is not in the API (`GET /ports` leaves the port out, the network and subnet do not name it), so a client can not tell it apart from a free address before the request. | the "already in use" / "already allocated" answer is shown at the address field and remembered for the session |
| 17 | load balancers/DNS | A load balancer has no DNS name: Octavia has no such attribute, and the provider (1.6.0, `dns-integration`) names the VIP the way Neutron does, through the `dns_name` of the VIP port (`device_owner: Octavia`). So a load balancer is named by a second request, `PUT /v2.0/ports/{vip_port_id}` with `{"port": {"dns_name": …}}`, which the provider accepts on a VIP port; its `fixed_ips` and MAC stay refused (409). By design, not a bug (provider `docs/specs/dns.md`, "Names of load balancers"). | The VIP port stays a service port (no Edit on the port pages). The DNS name is on the load balancer pages instead: the details show it with its full names, Edit changes it (the port PUT goes first, so a refused name changes nothing), and the create wizard sends the port PUT after the POST and shows it in Review. If that PUT fails, the load balancer is kept, a toast reports the error, and the name can be set again in Edit. |
| 7 | docs | `docs/provider_api_description.adoc` still lists SNAT/DNAT and floating IPs as not implemented. | — |

## Behaviour confirmed against the real provider (make e2e-real)

- `GET /ports` lists the localnet port of a physical network: `name: localnet_port`,
  no `device_owner`, `mac_address: "unknown"`, no fixed IPs, `status: DOWN`.
  The UI treats it as a service port ("Uplink to <physnet>"), the mock creates it.
- Since 1.3.1 (PR #13) `admin_state_up` of a port is the administrative setting and
  `status` tells whether it is up: `ACTIVE` once a chassis binds it, `DOWN` before (no
  ovn-controller in the e2e-real setup). Router ports are `ACTIVE` (ovn-northd sets them
  up) and have `mac_address: "router"`; floating IP ports are named `fip-<id>`. The UI
  shows `status` as the port state and `admin_state_up` as "Enabled".
