/*
 * oVirt WebAdmin UI plugin "OvnPlugin".
 *
 * Adds Network -> OVN. The page itself is served by the
 * ovirt-provider-ovn-ui container behind Apache (same origin as the engine)
 * and receives the SSO token of the logged-in user through postMessage:
 *
 *   UI iframe  --{type: 'ovn-ui:ready'}-->            WebAdmin -> MessageReceived
 *   UI iframe  <--{type: 'ovn-ui:token', token, ...}-- plugin
 *
 * Plain ES5 on purpose: it runs inside WebAdmin without a build step.
 */
(function () {
  'use strict';

  var api = parent.pluginApi('OvnPlugin');
  var conf = api.configObject() || {};
  var uiUrl = conf.uiUrl || '/ovirt-provider-ovn-ui/?embedded=1';
  var containerId = conf.menuContainerId || 'network';
  var label = conf.menuLabel || 'OVN';
  var priority = typeof conf.menuPriority === 'number' ? conf.menuPriority : 10;

  function engineOrigin() {
    try {
      return parent.location.origin || (parent.location.protocol + '//' + parent.location.host);
    } catch (e) {
      return '';
    }
  }

  function absoluteUrl(url) {
    if (/^https?:\/\//.test(url)) return url;
    return engineOrigin() + (url.charAt(0) === '/' ? '' : '/') + url;
  }

  function originOf(url) {
    var m = /^(https?:\/\/[^/]+)/.exec(absoluteUrl(url));
    return m ? m[1] : engineOrigin();
  }

  var uiOrigin = originOf(uiUrl);
  var allowed = (conf.allowedMessageOrigins && conf.allowedMessageOrigins.length)
    ? conf.allowedMessageOrigins
    : [uiOrigin];

  api.options({ allowedMessageOrigins: allowed });

  function isAllowed(origin) {
    for (var i = 0; i < allowed.length; i++) {
      if (allowed[i] === '*' || allowed[i] === origin) return true;
    }
    return false;
  }

  function sendToken(target) {
    if (!target || !target.postMessage) return;
    target.postMessage({
      type: 'ovn-ui:token',
      token: api.ssoToken(),
      locale: api.currentLocale ? api.currentLocale() : 'en_US',
      engineBaseUrl: api.engineBaseUrl ? api.engineBaseUrl() : ''
    }, isAllowed('*') ? '*' : uiOrigin);
  }

  api.register({
    UiInit: function () {
      var sep = uiUrl.indexOf('?') >= 0 ? '&' : '?';
      var locale = api.currentLocale ? api.currentLocale() : 'en_US';
      api.addSecondaryMenuPlace(containerId, label, 'ovn', absoluteUrl(uiUrl + sep + 'locale=' + encodeURIComponent(locale)), {
        priority: priority
      });
    },

    // WebAdmin calls this for window messages from allowed origins.
    MessageReceived: function (data, sourceWindow) {
      var msg = data;
      if (typeof msg === 'string') {
        try { msg = JSON.parse(msg); } catch (e) { return; }
      }
      if (msg && (msg.type === 'ovn-ui:ready' || msg.type === 'ovn-ui:token-request')) {
        sendToken(sourceWindow);
      }
    }
  });

  api.ready();
})();
