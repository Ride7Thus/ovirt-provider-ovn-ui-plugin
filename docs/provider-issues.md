# ovirt-provider-ovn: issues found while building the UI

Behaviour the UI works around, and contract drift, found while building the UI
(`make e2e-real` checks against the real provider). Items marked **fixed** were
fixed in `../ovirt-provider-ovn` (PR #5, 17b8ec90) and the UI and the mock follow
the fixed behaviour.

| # | Area | Issue | UI workaround |
|---|---|---|---|
| 1 | contracts | `identity-v2.yaml`: `Service.type`/`name` enums lack `load-balancer`/`octavia`, but `POST /tokens` returns them when `octavia-port` is set. Strict clients reject real token responses. | none needed (the UI does not validate token responses) |
| 2 | security groups | `PUT /security-groups/{id}` without `name` fails with 500 (`KeyError`). Documented in the contract and BACKLOG. | **fixed** in the provider (17b8ec90); the UI uses the fixed behaviour |
| 3 | routers | `PUT /routers/{id}` without `admin_state_up` sets it to true. | always sends the current `admin_state_up` |
| 4 | routers | `PUT` with `external_gateway_info: null` or `{}` does not remove the gateway; only `remove_router_interface` with the gateway port id does. | "Clear gateway" uses `remove_router_interface` |
| 5 | ports | changing `network_id` of a port fails with 500 (`ValueError`) instead of 400. | `network_id` is read-only in the edit dialog |
| 6 | http | no CORS, `OPTIONS` answers 501. | BFF in the same origin |
| 8 | contracts/routers | `ExternalGatewayInfo.external_fixed_ips[].ip_address`/`subnet_id` are nullable in `network-v2.yaml`, but a null address passes validation and `_reserve_network_ip()` fails with `TypeError` (500) instead of 400 or allocating an address. In the provider's `BACKLOG.md`. | **fixed** in the provider (17b8ec90); the UI uses the fixed behaviour |
| 9 | security groups | `POST /security-group-rules` with `remote_ip_prefix` but without `ethertype` fails with 400 "Conflicting value ethertype None for CIDR …": the documented default `IPv4` (`SecurityGroupRuleCreate.ethertype`) is applied after the prefix check. Found by `make e2e-real`. | **fixed** in the provider (17b8ec90); the UI uses the fixed behaviour |
| 10 | contracts/routers | Not in `network-v2.yaml`: with an external gateway the provider adds a default route (`0.0.0.0/0` via the gateway subnet's gateway) that is listed in `routes`, and `PUT routes` replaces the static routes, so a client that leaves it out removes the router's default route. The default-route check only applies when the same request sets `external_gateway_info`. Found by `make e2e-real`. | **fixed** in the provider (17b8ec90); the UI uses the fixed behaviour |
| 11 | routers | `PUT /routers/{id}/remove_router_interface` with `subnet_id` removes the interface and then answers 500 "Object of type UUID is not JSON serializable": `_delete_router_interface_by_subnet()` returns the OVSDB row uuid of the LSP as `port_id` instead of the port id (the LSP name). Found by `make e2e-real`. | **fixed** in the provider (17b8ec90); the UI uses the fixed behaviour |
| 12 | security groups | Rule `description` is lost: `ovndb/acls.py` `get_acl_external_ids()` stores it under `description`, `SecurityGroupRuleMapper` reads `ovirt_rule_description`, so every rule comes back with `description: null`. Found by `make e2e-real`. | **fixed** in the provider (17b8ec90); the UI uses the fixed behaviour |
| 13 | routers | **Critical.** `PUT /routers/{id}` that changes `name` applies it in OVN, answers 404, and from then on the router is missing from `GET /routers` and `GET /routers/{id}` answers 404, until the provider restarts (its IDL cache loses the row). Meanwhile `GET /routers/<new name>` finds it. Not a regression (7f13f070 too). | the edit dialog does not offer renames (`ROUTER_RENAME_SUPPORTED = false`); `putRouter()` re-reads after a 404 |
| 14 | routers | `status` is wrong: `RouterMapper.row2rest()` tests `if row.enabled`, but `enabled` is an OVSDB optional (a list), so `[False]` gives `ACTIVE` and an unset `enabled` (`[]`, enabled) gives `INACTIVE`. | the UI shows ACTIVE/INACTIVE from `admin_state_up` |
| 7 | docs | `docs/provider_api_description.adoc` still lists SNAT/DNAT and floating IPs as not implemented. | — |

## Behaviour confirmed against the real provider (make e2e-real)

- `GET /ports` lists the localnet port of a physical network: `name: localnet_port`,
  no `device_owner`, `mac_address: "unknown"`, no fixed IPs, `admin_state_up: false`.
  The UI treats it as a service port ("Uplink to <physnet>"), the mock creates it.
- Ports of VMs are `admin_state_up: false` until a chassis binds them (no ovn-controller
  in the e2e-real setup), as documented in the contract.
