import { LOAD_ORIGIN } from '@rudderstack/analytics-js-legacy-utilities/constants';

function loadNativeSdk(customDomain, enableCookieSync, clientAuthId, integrity) {
  const host = customDomain ? customDomain : 'getrockerbox.com';
  const library = customDomain && enableCookieSync ? 'wxyz.rb' : 'wxyz.v2';
  (function (d, RB) {
    if (!window.RB) {
      window.RB = RB;
      RB.queue = RB.queue || [];
      RB.track =
        RB.track ||
        function () {
          RB.queue.push(Array.prototype.slice.call(arguments));
        };
      RB.initialize = function (s) {
        RB.source = s;
      };
      const a = d.createElement('script');
      a.type = 'text/javascript';
      a.async = !0;
      a.src = `https://${host}/assets/${library}.js`;
      if (integrity) {
        a.integrity = integrity;
        a.crossOrigin = 'anonymous';
      }
      a.dataset.loader = LOAD_ORIGIN;
      const f = d.getElementsByTagName('script')[0];
      f.parentNode.insertBefore(a, f);
    }
  })(document, window.RB || {});
  window.RB.disablePushState = true;
  window.RB.queue = [];
  window.RB.initialize(clientAuthId);
}

export { loadNativeSdk };
