/* ==========================================================================
   Regression Guard - privacy-first website analytics (no dependencies)

   Loaded on every page by src/layout.html. Nothing loads and nothing is sent
   unless ALL of:
     1) window.RG_ANALYTICS_CONFIG.enabled is true (site operator switch),
     2) the visitor explicitly chose "allow analytics" (localStorage
        rg_analytics_consent = 'analytics_allowed'). The default and only
        valid default is 'essential_only': continuing to browse is never
        treated as consent.
     3) the specific provider has its own valid public configuration.

   One Consent Manager is the single authorisation source:
     essential_only    default; no provider loads
     analytics_allowed providers load; events flow
     analytics_denied  refused; no provider loads, attribution is cleared

   Providers are independent and never gate each other:
     posthog     conversion events (5 allowlisted events, before_send filter)
     cloudflare  pageviews (official beacon, no client opt-out API)
     la51        pageviews (51LA V6 official SDK, China market)
     baidu       pageviews (Baidu Analytics official hm.js, China market)
   Each provider owns its own configuration check and lifecycle state:
   UNINITIALIZED -> LOADING -> INITIALIZED | FAILED | EXTERNAL, DISABLED.
   The pageview-only providers (Cloudflare, 51LA, Baidu) load at most one SDK
   script per page load: a repeated allow, a withdraw + re-allow on the same
   page or a withdraw while the script is in flight never appends a second
   script (51LA's LA.init also runs at most once per page load). A re-allow
   reuses the SDK that already loaded and reports INITIALIZED again. A failed
   load is terminal for that page load; an SDK node put on the page by another
   installer is reported EXTERNAL and nothing is appended.

   PostHog data minimisation (enforced in before_send, i.e. BEFORE the
   network request, not by a denylist alone):
     - Only the 5 allowlisted events pass; every other event is dropped.
     - Event properties are rebuilt from scratch: the site allowlist (13
       names) plus the four fields the SDK needs to transport an event
       (token, distinct_id, $insert_id, $process_person_profile=false).
       URL, referrer, user agent, timezone, screen, session, $set and every
       other automatic property the SDK assembles are removed.
     - The SDK is pinned to a versioned bundle URL (never "latest").
     - automatic capture, pageviews, pageleave, session replay, surveys,
       heatmaps, dead clicks, rageclick, exception capture, feature-flag
       requests, person profiles and cookie/localStorage persistence are off.

   Consent restore: the SDK starts opted out (opt_out_capturing_by_default)
   and RG calls opt_in_capturing({captureEventName:false}) when allowed, so
   withdrawing and allowing again always recovers. On withdrawal the SDK is
   opted out and its consent-mirror keys are deleted; RG's consent key stays
   the single source of truth.

   Attribution (localStorage rg_analytics_utm, only while allowed):
     v2 record {v:2, first, last, firstTs, lastTs}; each part lives 90 days
     from its own write timestamp. Expired parts are dropped and physically
     removed from storage on read. first_touch is written once as a whole
     record and never merged or overwritten; last_touch is replaced as a
     whole record on every landing URL that carries at least one valid UTM
     parameter; a landing without UTM parameters overwrites nothing.

   Public interface: window.RGAnalytics.track / setConsent / getConsent /
   disable / getProviderStates.
   ========================================================================== */

(function () {
  'use strict';

  var ALLOWED_EVENTS = {
    product_intro_clicked: true,
    download_entry_clicked: true,
    download_clicked: true,
    docs_opened: true,
    github_opened: true,
  };

  var ALLOWED_PROPS = {
    platform: true,
    version: true,
    package_type: true,
    placement: true,
    page: true,
    language: true,
    utm_source: true,
    utm_medium: true,
    utm_campaign: true,
    utm_content: true,
    last_utm_source: true,
    last_utm_medium: true,
    last_utm_campaign: true,
  };

  var UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
  var FIRST_UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'];
  var LAST_UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign'];
  var ATTR_STORE = 'rg_analytics_utm';
  var ATTR_VERSION = 2;
  var ATTR_TTL = 90 * 24 * 60 * 60 * 1000;
  var CONSENT_KEY = 'rg_analytics_consent';
  var LEGACY_OPT_OUT_KEY = 'rg_analytics_opt_out';
  var CONSENT_VALUES = ['essential_only', 'analytics_allowed', 'analytics_denied'];
  var PH_CONSENT_KEY = 'rg_analytics_ph_consent';
  var PH_KEY_RE = /^phc_[A-Za-z0-9]+$/;
  var PH_HOST_RE = /^https:\/\/[a-z0-9.-]+\.i\.posthog\.com$/;
  var PH_SDK_URL_RE = /^https:\/\/cdn\.jsdelivr\.net\/npm\/posthog-js@\d+\.\d+\.\d+\/dist\/array\.js$/;
  var CF_TOKEN_RE = /^[a-f0-9]{32}$/i;
  var LA_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
  var LA51_SDK_URL = 'https://sdk.51.la/js-sdk-pro.min.js';
  var BAIDU_ID_RE = /^[a-f0-9]{16,64}$/i;
  var BAIDU_SDK_PREFIX = 'https://hm.baidu.com/hm.js?';
  var CF_BEACON_URL = 'https://static.cloudflareinsights.com/beacon.min.js';
  var UTM_VALUE_RE = /^[A-Za-z0-9._-]{1,80}$/;
  var SDK_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
  var PH_SCRIPT_ID = 'rg-posthog-sdk';
  var CF_SCRIPT_ID = 'rg-cf-beacon';
  var LA_SCRIPT_ID = 'rg-51la-sdk';
  var BD_SCRIPT_ID = 'rg-baidu-hm';
  var QUEUE_LIMIT = 20;

  /* Properties the SDK assembles that must never leave the browser. before_send
   * rebuilds the properties object from the allowlist; this denylist is a
   * second, belt-and-braces layer kept on the SDK config. */
  var PH_DENYLIST = [
    '$current_url', '$initial_current_url', '$referrer', '$initial_referrer',
    '$referring_domain', '$initial_referring_domain', '$host', '$pathname',
    '$search_engine', '$user_id', '$email', '$name', '$first_name', '$last_name',
    '$session_entry_url', '$session_entry_referrer', '$session_entry_referring_domain',
    '$session_entry_host', '$session_entry_pathname',
    '$raw_user_agent', '$timezone', '$timezone_offset', '$browser_language',
    '$browser_language_prefix', '$screen_height', '$screen_width',
    '$viewport_height', '$viewport_width', '$device_type', '$os', '$os_version',
    '$browser', '$browser_version', '$device_id', '$session_id', '$window_id',
  ];

  var cfg = window.RG_ANALYTICS_CONFIG;
  var ph = cfg && cfg.posthog;
  var cf = cfg && cfg.cloudflare;
  var la = cfg && cfg.la51;
  var bd = cfg && cfg.baidu;
  var apiHost = ph && typeof ph.apiHost === 'string' ? ph.apiHost.replace(/\/+$/, '') : '';
  var uiHost = ph && typeof ph.uiHost === 'string' ? ph.uiHost.replace(/\/+$/, '') : '';

  var clickBound = false;
  var queue = [];
  var attr = { first: {}, last: {} };

  /* ---------------- consent manager: the single authorisation source ------- */

  function getConsent() {
    try {
      if (window.localStorage) {
        var v = window.localStorage.getItem(CONSENT_KEY);
        if (CONSENT_VALUES.indexOf(v) >= 0) return v;
        if (window.localStorage.getItem(LEGACY_OPT_OUT_KEY) === '1') return 'analytics_denied';
      }
    } catch (e) {
      /* Storage may be blocked; fall back to the configured default. */
    }
    var d = cfg && cfg.consent && cfg.consent.default;
    return CONSENT_VALUES.indexOf(d) >= 0 ? d : 'essential_only';
  }

  function setConsent(state) {
    if (CONSENT_VALUES.indexOf(state) < 0) return getConsent();
    try {
      if (window.localStorage) {
        window.localStorage.setItem(CONSENT_KEY, state);
        if (state === 'analytics_allowed') window.localStorage.removeItem(LEGACY_OPT_OUT_KEY);
      }
    } catch (e) {
      /* Storage blocked: consent applies to this page view only. */
    }
    applyConsent(state);
    return state;
  }

  /* ---------------- shared script helper ----------------------------------- */

  function injectScript(id, src, onload, onerror) {
    try {
      var s = document.createElement('script');
      s.id = id;
      s.async = true;
      s.src = src;
      if (/^https:\/\/cdn\.jsdelivr\.net\//.test(src)) s.crossOrigin = 'anonymous';
      s.onload = onload;
      s.onerror = onerror;
      document.head.appendChild(s);
      return s;
    } catch (e) {
      return null;
    }
  }

  /* ---------------- PostHog provider (conversion events) ------------------ */

  var phState = 'UNINITIALIZED';
  var phInitialized = false;

  function phConfigured() {
    return !!(cfg && cfg.enabled === true && ph && ph.enabled === true
      && typeof ph.projectKey === 'string' && PH_KEY_RE.test(ph.projectKey)
      && PH_HOST_RE.test(apiHost)
      && typeof ph.sdkUrl === 'string' && PH_SDK_URL_RE.test(ph.sdkUrl));
  }

  /** Keep a value only when it is a short plain token (no control chars). */
  function sdkField(value) {
    return typeof value === 'string' && SDK_ID_RE.test(value) ? value : '';
  }

  /** Rebuild an SDK capture from the allowlist: nothing else can be sent. */
  function sanitizePostHogEvent(cr) {
    try {
      if (!cr || typeof cr !== 'object' || typeof cr.event !== 'string') return null;
      if (!ALLOWED_EVENTS[cr.event]) return null;
      var src = cr.properties && typeof cr.properties === 'object' ? cr.properties : {};
      var props = {};
      var key;
      for (key in ALLOWED_PROPS) {
        if (!Object.prototype.hasOwnProperty.call(ALLOWED_PROPS, key)) continue;
        var value = clean(src[key]);
        if (value) props[key] = value;
      }
      /* Transport fields the SDK needs to deliver an event. All four are
       * non-identifying: the public project token, a random per-page-view
       * distinct_id (memory persistence), a random dedupe id, and the constant
       * "do not create a person" flag. */
      var token = sdkField(src.token);
      if (token) props.token = token;
      var distinctId = sdkField(src.distinct_id);
      if (distinctId) props.distinct_id = distinctId;
      var insertId = sdkField(src.$insert_id);
      if (insertId) props.$insert_id = insertId;
      if (src.$process_person_profile === false) props.$process_person_profile = false;
      return { uuid: cr.uuid, event: cr.event, properties: props, timestamp: cr.timestamp };
    } catch (e) {
      return null;
    }
  }

  function phInitOptions() {
    return {
      api_host: apiHost,
      ui_host: uiHost || apiHost,
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      capture_dead_clicks: false,
      capture_heatmaps: false,
      capture_performance: false,
      capture_exceptions: false,
      rageclick: false,
      disable_session_recording: true,
      disable_surveys: true,
      disable_conversations: true,
      disable_product_tours: true,
      disable_web_experiments: true,
      disable_external_dependency_loading: true,
      advanced_disable_flags: true,
      person_profiles: 'never',
      persistence: 'memory',
      opt_out_capturing_by_default: true,
      consent_persistence_name: PH_CONSENT_KEY,
      respect_dnt: true,
      property_denylist: PH_DENYLIST,
      before_send: sanitizePostHogEvent,
    };
  }

  function clearQueue() {
    queue.length = 0;
  }

  function flushQueue() {
    if (phState !== 'INITIALIZED') return;
    while (queue.length) {
      var item = queue.shift();
      try {
        if (window.posthog && typeof window.posthog.capture === 'function') {
          window.posthog.capture(item[0], item[1]);
        } else {
          break;
        }
      } catch (e) {
        break;
      }
    }
  }

  function phFinishLoad() {
    if (phState !== 'LOADING') return;
    if (!window.posthog || typeof window.posthog.init !== 'function') {
      phState = 'FAILED';
      return;
    }
    if (getConsent() !== 'analytics_allowed') {
      phState = 'DISABLED';
      return;
    }
    try {
      window.posthog.init(ph.projectKey, phInitOptions());
      phInitialized = true;
      /* opt_out_capturing_by_default keeps the SDK inert until this explicit
       * opt-in; captureEventName:false suppresses the automatic $opt_in event. */
      window.posthog.opt_in_capturing({ captureEventName: false });
      phState = 'INITIALIZED';
      flushQueue();
    } catch (e) {
      phState = 'FAILED';
    }
  }

  function phStart() {
    if (!phConfigured()) return;
    if (phState === 'LOADING' || phState === 'INITIALIZED' || phState === 'FAILED') return;
    if (phInitialized && window.posthog && typeof window.posthog.opt_in_capturing === 'function') {
      /* Re-allowed after a withdrawal on the same page: recover the SDK. */
      try {
        window.posthog.opt_in_capturing({ captureEventName: false });
      } catch (e) {
        /* ignore */
      }
      phState = 'INITIALIZED';
      flushQueue();
      return;
    }
    if (window.posthog && typeof window.posthog.init === 'function') {
      phState = 'LOADING';
      phFinishLoad();
      return;
    }
    if (document.getElementById(PH_SCRIPT_ID)) {
      /* A previous request is still in flight: its onload handler will pick
       * the page up again now that the state is LOADING. */
      phState = 'LOADING';
      return;
    }
    phState = 'LOADING';
    var el = injectScript(PH_SCRIPT_ID, ph.sdkUrl, function () {
      if (phState !== 'LOADING') return;
      if (getConsent() !== 'analytics_allowed') {
        phState = 'DISABLED';
        return;
      }
      phFinishLoad();
    }, function () {
      if (phState === 'LOADING') phState = 'FAILED';
    });
    if (!el) phState = 'FAILED';
  }

  function phStop() {
    if (phState === 'INITIALIZED' && phInitialized) {
      try {
        if (window.posthog && typeof window.posthog.opt_out_capturing === 'function') {
          window.posthog.opt_out_capturing();
        }
      } catch (e) {
        /* ignore */
      }
      try {
        if (window.localStorage) {
          window.localStorage.removeItem(PH_CONSENT_KEY);
          window.localStorage.removeItem(PH_CONSENT_KEY + '_out_at');
        }
      } catch (e) {
        /* ignore */
      }
    }
    if (phState !== 'UNINITIALIZED') phState = 'DISABLED';
    clearQueue();
  }

  function phTrack(event, props) {
    if (!phConfigured()) return;
    if (getConsent() !== 'analytics_allowed') return;
    if (phState === 'INITIALIZED' && window.posthog && typeof window.posthog.capture === 'function') {
      try {
        window.posthog.capture(event, props);
      } catch (e) {
        /* Analytics must never break site behaviour. */
      }
      return;
    }
    /* The SDK is still loading: buffer a bounded number of clicks once. */
    if (phState === 'LOADING' && queue.length < QUEUE_LIMIT) queue.push([event, props]);
  }

  /* ---------------- Cloudflare Web Analytics provider ---------------------- */

  var cfState = 'UNINITIALIZED';
  var cfAttempted = false; /* a beacon request was started on this page */
  var cfLoaded = false;    /* the beacon executed on this page */

  function cfConfigured() {
    return !!(cfg && cfg.enabled === true && cf && cf.enabled === true
      && typeof cf.token === 'string' && CF_TOKEN_RE.test(cf.token));
  }

  function cfStart() {
    if (!cfConfigured()) return;
    if (cfState === 'LOADING' || cfState === 'INITIALIZED' || cfState === 'FAILED') return;
    if (cfAttempted) {
      /* One beacon per page load. Re-allowing after a withdrawal on the same
       * page reuses the beacon that already executed: appending a second one
       * would send a second pageview. */
      if (cfLoaded) cfState = 'INITIALIZED';
      return;
    }
    cfAttempted = true;
    cfState = 'LOADING';
    try {
      var s = document.createElement('script');
      s.id = CF_SCRIPT_ID;
      s.defer = true;
      s.src = CF_BEACON_URL;
      s.setAttribute('data-cf-beacon', JSON.stringify({ token: cf.token }));
      s.onload = function () {
        if (cfLoaded) return;
        cfLoaded = true;
        cfState = getConsent() === 'analytics_allowed' ? 'INITIALIZED' : 'DISABLED';
      };
      s.onerror = function () {
        if (cfLoaded) return;
        /* A failed load is terminal for this page load: never retried. */
        if (cfState === 'LOADING') cfState = 'FAILED';
        else if (cfState === 'DISABLED' && getConsent() === 'analytics_allowed') cfState = 'FAILED';
      };
      document.head.appendChild(s);
    } catch (e) {
      cfState = 'FAILED';
    }
  }

  function cfStop() {
    /* Cloudflare's beacon has no client-side opt-out API. Withdrawal removes
     * the script node and blocks future loads; a beacon that already executed
     * has already sent its one pageview for this load (disclosed in the
     * privacy policy and docs/ANALYTICS-EVENTS.md). A load already in flight
     * is not cancelled by removing the node - it stays DISABLED and is not
     * counted as initialised. */
    var el = document.getElementById(CF_SCRIPT_ID);
    if (el && el.parentNode) {
      try {
        el.parentNode.removeChild(el);
      } catch (e) {
        /* ignore */
      }
    }
    if (cfState === 'LOADING' || cfState === 'INITIALIZED') cfState = 'DISABLED';
  }

  /* ---------------- 51LA V6 provider (pageviews, China market) ------------- */

  /* The 51LA SDK counts one pageview when LA.init runs. Two rules follow:
   * one SDK script per page load, and LA.init at most once per page load.
   * Once a request was started on this page RG never appends another copy -
   * not on a repeated allow, not after a withdrawal, not when a manual
   * install already put the SDK on the page. Re-allowing after a withdrawal
   * recovers the SDK that is already loaded (LA.init is called if it never
   * ran) instead of loading it a second time. */
  var laState = 'UNINITIALIZED';
  var laAttempted = false; /* a 51LA SDK request was started on this page */
  var laLoaded = false;    /* the SDK executed on this page */
  var laInited = false;    /* LA.init already ran on this page */

  function laConfigured() {
    return !!(cfg && cfg.enabled === true && la && la.enabled === true
      && LA_ID_RE.test(String(la.id || '')) && LA_ID_RE.test(String(la.ck || ''))
      && la.sdkUrl === LA51_SDK_URL);
  }

  /* Any 51LA SDK node counts: ours by id, or one a manual install created. */
  function laExistingNode() {
    var nodes = document.getElementsByTagName('script');
    for (var i = 0; i < nodes.length; i++) {
      var src = nodes[i].getAttribute('src') || '';
      if (src.indexOf('sdk.51.la') !== -1) return nodes[i];
    }
    return null;
  }

  /** Call LA.init at most once per page load. */
  function laInitOnce() {
    if (laInited) return 'INITIALIZED';
    try {
      if (window.LA && typeof window.LA.init === 'function') {
        /* Official init parameters only. autoTrack (click/event capture)
         * and screenRecord (session recording) stay off; hashMode is for
         * hash-routed SPAs and this site is static multi-page. */
        window.LA.init({ id: la.id, ck: la.ck, autoTrack: false, hashMode: false });
        laInited = true;
        return 'INITIALIZED';
      }
    } catch (e) {
      return 'FAILED';
    }
    return 'FAILED';
  }

  function laStart() {
    if (!laConfigured()) return;
    if (laState === 'LOADING' || laState === 'INITIALIZED' || laState === 'FAILED'
      || laState === 'EXTERNAL') return;
    if (laAttempted) {
      /* Same page: no second SDK script and no second LA.init. A loaded SDK
       * is initialised now if it was not while consent was withdrawn. */
      if (laLoaded) laState = laInitOnce();
      return;
    }
    if (laExistingNode()) {
      laAttempted = true;
      laState = 'EXTERNAL';
      return;
    }
    laAttempted = true;
    laState = 'LOADING';
    try {
      var s = document.createElement('script');
      s.id = LA_SCRIPT_ID;
      s.async = true;
      s.setAttribute('charset', 'UTF-8');
      s.src = LA51_SDK_URL;
      s.onload = function () {
        if (laLoaded) return;
        laLoaded = true;
        if (getConsent() !== 'analytics_allowed') {
          if (laState === 'LOADING') laState = 'DISABLED';
          return;
        }
        laState = laInitOnce();
      };
      s.onerror = function () {
        if (laLoaded) return;
        if (laState === 'LOADING') laState = 'FAILED';
        else if (laState === 'DISABLED' && getConsent() === 'analytics_allowed') laState = 'FAILED';
      };
      document.head.appendChild(s);
    } catch (e) {
      laState = 'FAILED';
    }
  }

  function laStop() {
    /* 51LA V6 has no documented client-side stop/opt-out API. Withdrawal
     * removes the script node and blocks future loads; a pageview already
     * sent on this load cannot be recalled (disclosed). A load in flight is
     * not cancelled by removing the node: it arrives DISABLED and LA.init is
     * not called while consent is withdrawn. */
    var el = document.getElementById(LA_SCRIPT_ID);
    if (el && el.parentNode) {
      try {
        el.parentNode.removeChild(el);
      } catch (e) {
        /* ignore */
      }
    }
    if (laState === 'LOADING' || laState === 'INITIALIZED') laState = 'DISABLED';
  }

  /* ---------------- Baidu Analytics provider (pageviews, China market) ----- */

  /* hm.js has no client-side stop API and sends one automatic pageview when
   * it executes. One hm.js per page load is therefore the rule: once a
   * request was started on this page RG never appends another copy - not on
   * a repeated allow, not after a withdrawal, not when a manual install
   * already put hm.js on the page. Re-allowing after a withdrawal recovers
   * the SDK that is already loaded (state INITIALIZED again) without a second
   * request. A failed load is terminal for this page load. */
  var bdState = 'UNINITIALIZED';
  var bdAttempted = false; /* a hm.js request was started on this page */
  var bdLoaded = false;    /* hm.js executed on this page: the SDK is live */

  function bdConfigured() {
    return !!(cfg && cfg.enabled === true && bd && bd.enabled === true
      && BAIDU_ID_RE.test(String(bd.siteId || '')));
  }

  /* Any hm.js node counts: ours by id, or one a manual install created. A
   * second hm.js for the same page would send a second automatic pageview. */
  function bdExistingNode() {
    var nodes = document.getElementsByTagName('script');
    for (var i = 0; i < nodes.length; i++) {
      var src = nodes[i].getAttribute('src') || '';
      if (src.indexOf('hm.baidu.com/hm.js') !== -1) return nodes[i];
    }
    return null;
  }

  function bdStart() {
    if (!bdConfigured()) return;
    if (bdState === 'LOADING' || bdState === 'INITIALIZED' || bdState === 'FAILED'
      || bdState === 'EXTERNAL') return;
    if (bdAttempted) {
      /* Same page: no second hm.js. A loaded SDK is active again (re-allowed);
       * a request still in flight finishes on its own and a provider withdrawn
       * while loading stays DISABLED until the SDK arrives. */
      if (bdLoaded) bdState = 'INITIALIZED';
      return;
    }
    if (bdExistingNode()) {
      bdAttempted = true;
      bdState = 'EXTERNAL';
      return;
    }
    bdAttempted = true;
    bdState = 'LOADING';
    try {
      window._hmt = window._hmt || [];
      var s = document.createElement('script');
      s.id = BD_SCRIPT_ID;
      s.async = true;
      s.src = BAIDU_SDK_PREFIX + bd.siteId;
      s.onload = function () {
        if (bdLoaded) return;
        bdLoaded = true;
        bdState = getConsent() === 'analytics_allowed' ? 'INITIALIZED' : 'DISABLED';
      };
      s.onerror = function () {
        if (bdLoaded) return;
        if (bdState === 'LOADING') bdState = 'FAILED';
        else if (bdState === 'DISABLED' && getConsent() === 'analytics_allowed') bdState = 'FAILED';
      };
      document.head.appendChild(s);
    } catch (e) {
      bdState = 'FAILED';
    }
  }

  function bdStop() {
    /* Baidu hm.js has no documented client-side stop API. This is a static
     * multi-page site: hm.js sends exactly one automatic pageview per load and
     * no manual _trackPageview is ever pushed, so auto and manual PV can never
     * double count. Withdrawal removes the script node and blocks future
     * loads; a pageview already sent on this load cannot be recalled. A load
     * in flight is not cancelled by removing the node: it arrives DISABLED
     * and is not counted as initialised. */
    var el = document.getElementById(BD_SCRIPT_ID);
    if (el && el.parentNode) {
      try {
        el.parentNode.removeChild(el);
      } catch (e) {
        /* ignore */
      }
    }
    if (bdState === 'LOADING' || bdState === 'INITIALIZED') bdState = 'DISABLED';
  }

  /* ---------------- provider orchestration -------------------------------- */

  var PROVIDERS = [
    { id: 'posthog', start: phStart, stop: phStop },
    { id: 'cloudflare', start: cfStart, stop: cfStop },
    { id: 'la51', start: laStart, stop: laStop },
    { id: 'baidu', start: bdStart, stop: bdStop },
  ];

  function startProviders() {
    for (var i = 0; i < PROVIDERS.length; i++) {
      try {
        PROVIDERS[i].start();
      } catch (e) {
        /* One provider must never block another. */
      }
    }
  }

  function stopProviders() {
    for (var i = 0; i < PROVIDERS.length; i++) {
      try {
        PROVIDERS[i].stop();
      } catch (e) {
        /* ignore */
      }
    }
  }

  function providerStates() {
    return { posthog: phState, cloudflare: cfState, la51: laState, baidu: bdState };
  }

  /* ---------------- attribution: first/last touch, 90-day records ---------- */

  function validMap(obj) {
    if (!obj || typeof obj !== 'object') return null;
    var out = null;
    for (var i = 0; i < UTM_KEYS.length; i++) {
      var key = UTM_KEYS[i];
      var value = obj[key];
      if (typeof value === 'string' && UTM_VALUE_RE.test(value)) {
        if (!out) out = {};
        out[key] = value;
      }
    }
    return out;
  }

  /** Only the five standard UTM parameters, each validated; no unknown keys. */
  function landingMap() {
    var params;
    try {
      params = new URLSearchParams(window.location.search || '');
    } catch (e) {
      return null;
    }
    var out = null;
    for (var i = 0; i < UTM_KEYS.length; i++) {
      var key = UTM_KEYS[i];
      var value = (params.get(key) || '').trim();
      if (!UTM_VALUE_RE.test(value)) continue;
      if (!out) out = {};
      out[key] = value;
    }
    return out;
  }

  /** Read, validate, expire and clean up the stored record. */
  function loadAttribution() {
    var rec = null;
    var rawPresent = false;
    try {
      if (window.localStorage) {
        var raw = window.localStorage.getItem(ATTR_STORE);
        if (raw) {
          rawPresent = true;
          rec = JSON.parse(raw);
        }
      }
    } catch (e) {
      rec = null;
    }
    if (!rec || typeof rec !== 'object') {
      /* A corrupt record is removed on the next read, not left behind. */
      return { first: null, last: null, firstTs: 0, lastTs: 0, dirty: rawPresent };
    }
    var first = null;
    var last = null;
    var firstTs = 0;
    var lastTs = 0;
    var dirty = false;
    var now = Date.now();
    if (rec.v === ATTR_VERSION) {
      first = validMap(rec.first);
      last = validMap(rec.last);
      firstTs = typeof rec.firstTs === 'number' ? rec.firstTs : 0;
      lastTs = typeof rec.lastTs === 'number' ? rec.lastTs : 0;
      if (!first) firstTs = 0;
      if (!last) lastTs = 0;
    } else if (rec.first || rec.last) {
      /* Legacy v1 {first, last, ts}: the shared ts is the write time of both;
       * rewrite in v2 shape on the next store. */
      first = validMap(rec.first);
      last = validMap(rec.last);
      firstTs = lastTs = typeof rec.ts === 'number' ? rec.ts : 0;
      dirty = true;
    } else {
      dirty = true;
    }
    if (first && (firstTs <= 0 || now - firstTs > ATTR_TTL)) {
      first = null;
      firstTs = 0;
      dirty = true;
    }
    if (last && (lastTs <= 0 || now - lastTs > ATTR_TTL)) {
      last = null;
      lastTs = 0;
      dirty = true;
    }
    return { first: first, last: last, firstTs: firstTs, lastTs: lastTs, dirty: dirty };
  }

  function writeAttribution(first, last, firstTs, lastTs) {
    try {
      if (!window.localStorage) return;
      if (!first && !last) {
        window.localStorage.removeItem(ATTR_STORE);
        return;
      }
      window.localStorage.setItem(ATTR_STORE, JSON.stringify({
        v: ATTR_VERSION,
        first: first || null,
        last: last || null,
        firstTs: firstTs || 0,
        lastTs: lastTs || 0,
      }));
    } catch (e) {
      /* Storage is optional; UTM still applies to this page's events. */
    }
  }

  function clearAttribution() {
    try {
      if (window.localStorage) window.localStorage.removeItem(ATTR_STORE);
    } catch (e) {
      /* ignore */
    }
  }

  /** Update attribution for this page view; only called while allowed. */
  function readAttribution() {
    var stored = loadAttribution();
    var first = stored.first;
    var last = stored.last;
    var firstTs = stored.firstTs;
    var lastTs = stored.lastTs;
    var dirty = stored.dirty;
    var landing = landingMap();
    var now = Date.now();
    if (landing) {
      /* Whole-record replacement: no field-level merge between landings. */
      last = landing;
      lastTs = now;
      if (!first) {
        first = landing;
        firstTs = now;
      }
      dirty = true;
    }
    if (dirty) writeAttribution(first, last, firstTs, lastTs);
    return { first: first || {}, last: last || {} };
  }

  /* ---------------- event payload and dispatch ----------------------------- */

  function clean(value) {
    if (typeof value !== 'string') return '';
    return value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120);
  }

  function payload(extra) {
    var out = { page: clean(window.location.pathname) || '/' };
    var lang = clean(document.documentElement.getAttribute('lang'));
    if (lang) out.language = lang;
    var i;
    var key;
    var value;
    for (i = 0; i < FIRST_UTM_KEYS.length; i++) {
      key = FIRST_UTM_KEYS[i];
      value = clean(attr.first[key] || '');
      if (value) out[key] = value;
    }
    for (i = 0; i < LAST_UTM_KEYS.length; i++) {
      key = LAST_UTM_KEYS[i];
      value = clean(attr.last[key] || '');
      if (value) out['last_' + key] = value;
    }
    var extraKeys = ['platform', 'version', 'package_type', 'placement'];
    for (i = 0; i < extraKeys.length; i++) {
      key = extraKeys[i];
      value = clean(extra && extra[key]);
      if (value) out[key] = value;
    }
    return out;
  }

  function dispatch(event, extra) {
    if (!ALLOWED_EVENTS[event]) return;
    if (getConsent() !== 'analytics_allowed') return;
    var props;
    try {
      props = payload(extra);
    } catch (e) {
      return;
    }
    phTrack(event, props);
  }

  function placementOf(el) {
    if (el.closest('.mk-nav')) return 'nav';
    if (el.closest('.mk-foot')) return 'footer';
    return 'content';
  }

  /** One delegated listener: a single click dispatches at most one event. */
  function onClick(e) {
    try {
      var target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      var el = target.closest('a');
      if (!el) return;
      var href = el.getAttribute('href') || '';

      // Download buttons carry explicit attributes generated by tools/build.mjs.
      if (el.getAttribute('data-rg-event') === 'download_clicked') {
        dispatch('download_clicked', {
          platform: el.getAttribute('data-rg-platform') || '',
          package_type: el.getAttribute('data-rg-package-type') || '',
          version: el.getAttribute('data-rg-version') || '',
          placement: el.closest('#macos-cli') ? 'cli_section' : 'os_card',
        });
        return;
      }

      if (el.closest('.mk-hero .mk-cta')) {
        if (/^#capability$/.test(href)) {
          dispatch('product_intro_clicked', { placement: 'hero' });
        } else if (/download\.html$/.test(href.split('#')[0])) {
          dispatch('download_entry_clicked', { placement: 'hero' });
        }
        return;
      }

      if (/(^|\/)docs\.html$/.test(href.split('#')[0])) {
        dispatch('docs_opened', { placement: placementOf(el) });
        return;
      }

      if (/^https:\/\/github\.com\//.test(href) && !/\/releases\/download\//.test(href)) {
        dispatch('github_opened', { placement: placementOf(el) });
      }
    } catch (err) {
      /* Analytics must never break navigation. */
    }
  }

  function attachClick() {
    if (clickBound) return;
    document.addEventListener('click', onClick, false);
    clickBound = true;
  }

  function detachClick() {
    if (!clickBound) return;
    document.removeEventListener('click', onClick, false);
    clickBound = false;
  }

  /* ---------------- consent control on the privacy page -------------------- */

  function updateConsentUi(state) {
    try {
      var visible = cfg && cfg.enabled === true;
      var blocks = document.querySelectorAll('[data-rg-consent]');
      for (var i = 0; i < blocks.length; i++) blocks[i].hidden = !visible;
      if (!visible) return;
      var status = document.querySelector('[data-rg-consent-status]');
      if (status) {
        var text = status.getAttribute('data-rg-consent-text-' + state) || '';
        if (text) status.textContent = text;
      }
      var buttons = document.querySelectorAll('[data-rg-consent-option]');
      for (var j = 0; j < buttons.length; j++) {
        var on = buttons[j].getAttribute('data-rg-consent-option') === state;
        buttons[j].setAttribute('aria-pressed', on ? 'true' : 'false');
      }
    } catch (e) {
      /* ignore */
    }
  }

  function bindConsentUi() {
    try {
      var buttons = document.querySelectorAll('[data-rg-consent-option]');
      for (var i = 0; i < buttons.length; i++) {
        buttons[i].addEventListener('click', function () {
          setConsent(this.getAttribute('data-rg-consent-option'));
        }, false);
      }
    } catch (e) {
      /* ignore */
    }
  }

  /* ---------------- apply consent: start or fully stop --------------------- */

  function applyConsent(state) {
    updateConsentUi(state);
    if (state === 'analytics_allowed' && cfg && cfg.enabled === true) {
      if (phConfigured()) {
        attr = readAttribution();
      } else {
        attr = { first: {}, last: {} };
        clearAttribution();
      }
      attachClick();
      startProviders();
    } else {
      detachClick();
      stopProviders();
      clearAttribution();
      attr = { first: {}, last: {} };
    }
  }

  /* ---------------- public interface --------------------------------------- */

  window.RGAnalytics = {
    track: function (event, properties) {
      dispatch(event, properties);
    },
    setConsent: setConsent,
    getConsent: getConsent,
    disable: function () {
      return setConsent('analytics_denied');
    },
    getProviderStates: providerStates,
  };

  /* ---------------- boot ---------------------------------------------------- */

  bindConsentUi();
  applyConsent(getConsent());
})();
