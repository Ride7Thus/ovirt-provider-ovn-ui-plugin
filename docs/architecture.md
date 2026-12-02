# Architecture

```
Browser (oVirt WebAdmin)
 └─ UI plugin OvnPlugin (/usr/share/ovirt-engine/ui-plugins/ovn.json + ovn-resources/plugin.js)
     └─ addSecondaryMenuPlace('network', 'OVN', 'ovn', '/ovirt-provider-ovn-ui/?embedded=1')
         └─ iframe ──(same origin, Apache)──► /ovirt-provider-ovn-ui/ ─ProxyPass─► 127.0.0.1:8099
                                                   container ovirt-provider-ovn-ui (Fastify BFF)
                                                    ├─ static SPA (React + PatternFly 5)
                                                    ├─ /api/network/*  → provider :9696/v2.0
                                                    ├─ /api/identity/* → provider :35357/v2.0
                                                    ├─ /api/lb/*       → provider :9876/v2
                                                    ├─ /api/engine/vms → engine /ovirt-engine/api/vms
                                                    └─ /api/capabilities, /healthz
```

## Token handshake

1. The UI in the iframe posts `{type: 'ovn-ui:ready'}` to WebAdmin.
2. WebAdmin passes it to `MessageReceived` of OvnPlugin (the origin must be
   in `allowedMessageOrigins`, by default the origin of `uiUrl`).
3. The plugin answers `{type: 'ovn-ui:token', token: api.ssoToken(), locale}`.
   The plugin code runs in its own hidden iframe, so the UI accepts the reply
   from any same-origin frame of its parent.
4. The UI sends the token as `X-Auth-Token`. The BFF passes it unchanged to
   the provider and as `Authorization: Bearer` to the engine. The provider
   validates it against the engine SSO (`AuthorizationByUserName`/`ByRole`/
   `ByGroup`). The BFF neither validates nor stores tokens.
5. On 401/403 the UI asks the plugin for a fresh token (`ovn-ui:token-request`).

Standalone (UI opened directly), the UI logs in with `POST /v2.0/tokens` of
the Identity API.

## Why a BFF

- The provider has no CORS (`OPTIONS` answers 501), so the browser must call
  a same-origin server.
- VM names, status and cluster come from the engine REST API.
- The UI is updated with a new image; the RPM only carries the plugin
  descriptor, the Apache config and the unit (quadlet in `-podman`, docker
  unit in `-docker`).
