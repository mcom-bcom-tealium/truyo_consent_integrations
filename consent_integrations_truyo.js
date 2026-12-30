//tv:1.0.0
//base:truyo
/**
 * @module utcm/integration
 * @description CMP-specific component for Truyo.
 *
 * 1.3.0
 *  - Reads window.truyoConfig (currentConsent, defaults, lockedPurposes, gpc) once geoLoaded is true.
 *  - Protects categories placed in necessaryCookieCategory (e.g. Functionality) across Opt-In and geo fallback.
 *  - Enforces early GPC opt-out for Advertising before cookie-plugin.js finishes loading.
 *  - Supports interim US Opt-Out Performance lock (INTERIM_LOCK_US_PERFORMANCE) alongside future native lockedPurposes.
 *  - Treats only consumerCookieId in truyoConsent cookie as explicit consent (never truyoConsentOptOut alone).
 *  - Hooks window.truyoOnGeoReady + window.truyoConfigUpdated in addition to truyoCookieSettingsUpdateEvent.
 *
 * 1.2.0
 *  - Sets tealiumCmpIntegration.tiqGroupName ('necessary') to prevent framework blocking.
 *  - Handles implicit consent for US/Opt-out visitors when LocalStorage is empty.
 *  - Reads window.truyoConfig and listens for truyoGeoResolved.
 *
 * 1.0.0
 *  - Initial version for Truyo consent integration.
 */

;(function truyoConsentIntegration(window, document) {
  var TIQ_GROUP_NAME = 'necessary';
  var FALLBACK_PURPOSES = ['necessary', 'functionality', 'advertising', 'performance'];

  // Interim US Opt-Out Performance lock until Truyo's native lockedPurposes ships in Feb
  var INTERIM_LOCK_US_PERFORMANCE = true;

  window.tealiumCmpIntegration = window.tealiumCmpIntegration || {};

  window.tealiumCmpIntegration.cmpName = 'Truyo';
  window.tealiumCmpIntegration.cmpIntegrationVersion = 'truyo-1.3.0';
  window.tealiumCmpIntegration.tiqGroupName = window.tealiumCmpIntegration.tiqGroupName || TIQ_GROUP_NAME;

  // Attach framework methods
  window.tealiumCmpIntegration.cmpFetchCurrentConsentDecision = cmpFetchCurrentConsentDecision;
  window.tealiumCmpIntegration.cmpFetchCurrentLookupKey = cmpFetchCurrentLookupKey;
  window.tealiumCmpIntegration.cmpCheckIfOptInModel = cmpCheckIfOptInModel;
  window.tealiumCmpIntegration.cmpCheckForWellFormedDecision = cmpCheckForWellFormedDecision;
  window.tealiumCmpIntegration.cmpCheckForExplicitConsentDecision = cmpCheckForExplicitConsentDecision;
  window.tealiumCmpIntegration.cmpCheckForTiqConsent = cmpCheckForTiqConsent;
  window.tealiumCmpIntegration.cmpConvertResponseToGroupList = cmpConvertResponseToGroupList;
  window.tealiumCmpIntegration.cmpAddCallbackToTriggerRecheck = cmpAddCallbackToTriggerRecheck;

  function getAllPurposes() {
    var map = window.tealiumCmpIntegration.map;
    var key = cmpFetchCurrentLookupKey();
    return (map && map[key]) ? Object.keys(map[key]) : FALLBACK_PURPOSES;
  }

  // Only consumerCookieId in truyoConsent counts as explicit user consent
  function hasExplicitCookie() {
    var cookieMatch = document.cookie.match(/(^|;\s*)truyoConsent=([^;]*)/);
    if (!cookieMatch) return false;
    try {
      var parsed = JSON.parse(decodeURIComponent(cookieMatch[2]));
      return typeof parsed.consumerCookieId === 'string' && parsed.consumerCookieId.length > 0;
    } catch (e) {
      return /"consumerCookieId"\s*:\s*"[^"]+"/.test(cookieMatch[2]);
    }
  }

  function readStoredOptOut() {
    try {
      var raw = localStorage.getItem('truyoConsentOptOut');
      if (!raw) return null;
      var stored = JSON.parse(atob(raw));
      if (stored && typeof stored === 'object' && Array.isArray(stored.optedOutCookiePurposes)) {
        return stored;
      }
    } catch (e) {}
    return null;
  }

  function getLockedPurposesSet() {
    var locked = { necessary: true };
    var cfg = window.truyoConfig;

    // 1. Native lockedPurposes from loader (Feb release)
    if (cfg && Array.isArray(cfg.lockedPurposes)) {
      for (var i = 0; i < cfg.lockedPurposes.length; i++) {
        var lp = String(cfg.lockedPurposes[i] || '').toLowerCase();
        if (lp) locked[lp] = true;
      }
    }

    // 2. Any category placed in necessaryCookieCategory (e.g., Functionality)
    try {
      var necList = (window.cookieTopicListResponse &&
        window.cookieTopicListResponse.response &&
        window.cookieTopicListResponse.response.necessaryCookieCategory) || [];
      for (var j = 0; j < necList.length; j++) {
        var pName = necList[j] && necList[j].purpose && necList[j].purpose.name;
        if (pName) locked[String(pName).toLowerCase()] = true;
      }
    } catch (e) {}

    // 3. Interim US Opt-Out Performance lock (matched to isOptInModel === false)
    if (INTERIM_LOCK_US_PERFORMANCE && cfg && String(cfg.country || '').toUpperCase() === 'US' && cfg.isOptInModel === false) {
      locked.performance = true;
    }

    return locked;
  }

  // 1. Operating Model
  function cmpCheckIfOptInModel() {
    var cfg = window.truyoConfig;
    if (cfg && cfg.geoLoaded && typeof cfg.isOptInModel === 'boolean') {
      return cfg.isOptInModel;
    }
    // Fail-safe default: Opt-in while geo is unresolved
    return true;
  }

  // 2. Fetch Normalized Consent Decision from truyoConfig + LocalStorage
  function cmpFetchCurrentConsentDecision() {
    var cfg = window.truyoConfig;

    // Pause Tealium while geo lookup is still in flight
    if (cfg && cfg.geoLoaded === false) {
      return {};
    }

    var stored = readStoredOptOut();
    var locked = getLockedPurposesSet();
    var explicit = hasExplicitCookie();
    var gpc = (cfg && typeof cfg.gpc === 'boolean') ? cfg.gpc : (navigator.globalPrivacyControl === true);

    // Preferred path: geo-aware loader with window.truyoConfig
    if (cfg && cfg.geoLoaded === true) {
      var baseMap = (cfg.currentConsent && typeof cfg.currentConsent === 'object')
        ? cfg.currentConsent
        : ((cfg.defaults && typeof cfg.defaults === 'object') ? cfg.defaults : {});

      var effective = {};
      var allPurposes = getAllPurposes();
      var defaultAllowed = !cfg.isOptInModel;

      for (var i = 0; i < allPurposes.length; i++) {
        var key = String(allPurposes[i]).toLowerCase();
        effective[key] = Object.prototype.hasOwnProperty.call(baseMap, key)
          ? !!baseMap[key]
          : defaultAllowed;
      }

      // If explicit choice exists in LocalStorage, ensure effective map reflects it immediately
      if (explicit && stored) {
        var storedLower = stored.optedOutCookiePurposes.map(function (p) {
          return String(p || '').toLowerCase();
        });
        for (var p in effective) {
          if (Object.prototype.hasOwnProperty.call(effective, p)) {
            effective[p] = storedLower.indexOf(p) === -1;
          }
        }
      } else if (!explicit && gpc) {
        // Honor GPC immediately before cookie-plugin.js finishes loading
        effective.advertising = false;
      }

      // Enforce locked purposes (necessary, necessaryCookieCategory, lockedPurposes, interim US perf)
      for (var lk in locked) {
        if (Object.prototype.hasOwnProperty.call(locked, lk) && locked[lk]) {
          effective[lk] = true;
        }
      }

      var optedOut = [];
      for (var k in effective) {
        if (Object.prototype.hasOwnProperty.call(effective, k) && effective[k] === false) {
          optedOut.push(k);
        }
      }

      return {
        source: 'truyoConfig',
        explicit: explicit,
        gpc: gpc,
        country: cfg.country || '',
        consentMap: effective,
        optedOutCookiePurposes: optedOut
      };
    }

    // Legacy fallback (older loaders without window.truyoConfig)
    if (stored) {
      var filtered = stored.optedOutCookiePurposes
        .map(function (p) { return String(p || '').toLowerCase(); })
        .filter(function (p) { return !locked[p]; });
      return {
        source: 'localStorage',
        explicit: explicit,
        gpc: gpc,
        optedOutCookiePurposes: filtered
      };
    }

    return {};
  }

  // 3. Dynamic Key Scraper (Prod, Staging, Dev, and Local/MinIO Test)
  function cmpFetchCurrentLookupKey() {
    var scripts = document.getElementsByTagName('script');
    var cdnRe = /(?:truyoproductionuscdn|truyodevelopmentcdn|truyostagingcdn)\.truyo\.com\/js\/([a-f0-9]+)\.js/i;
    var localRe = /\/consent\/js\/([a-f0-9]{16,})\.js/i;

    for (var i = 0; i < scripts.length; i++) {
      var src = scripts[i].src || '';
      var match = cdnRe.exec(src) || localRe.exec(src);
      if (match && match[1]) return match[1];
    }

    return (window.tealiumCmpIntegration &&
            window.tealiumCmpIntegration.map &&
            Object.keys(window.tealiumCmpIntegration.map)[0]) || 'truyo-default';
  }

  // 4. Validate Decision Object
  function cmpCheckForWellFormedDecision(cmpRawOutput) {
    if (window.truyoConfig && window.truyoConfig.geoLoaded === false) {
      return false;
    }

    return typeof cmpRawOutput === 'object' &&
           cmpRawOutput !== null &&
           Array.isArray(cmpRawOutput.optedOutCookiePurposes);
  }

  // 5. Check Explicit Consent via truyoConsent Cookie
  function cmpCheckForExplicitConsentDecision(cmpRawOutput) {
    if (!cmpCheckForWellFormedDecision(cmpRawOutput)) return false;
    return cmpRawOutput.explicit === true || hasExplicitCookie();
  }

  // 6. Convert Truyo Opt-Outs to Consented Group List
  function cmpConvertResponseToGroupList(cmpRawOutput) {
    if (!cmpCheckForWellFormedDecision(cmpRawOutput)) return [];

    var optedOutLower = (cmpRawOutput.optedOutCookiePurposes || []).map(function (p) {
      return String(p || '').toLowerCase();
    });

    return getAllPurposes().filter(function (purpose) {
      return optedOutLower.indexOf(String(purpose).toLowerCase()) === -1;
    });
  }

  // 7. Check TiQ Consent
  function cmpCheckForTiqConsent(cmpRawOutput, tiqGroupName) {
    if (!cmpCheckForWellFormedDecision(cmpRawOutput)) return false;
    var target = String(tiqGroupName || TIQ_GROUP_NAME).toLowerCase();
    return cmpConvertResponseToGroupList(cmpRawOutput).some(function (group) {
      return String(group).toLowerCase() === target;
    });
  }

  // 8. Event Listeners for Rechecks
  function cmpAddCallbackToTriggerRecheck(triggerRecheck) {
    if (typeof triggerRecheck !== 'function') return;

    // Fires when user clicks Accept / Decline / Save
    document.addEventListener('truyoCookieSettingsUpdateEvent', function (e) {
      setTimeout(function () { triggerRecheck(e); }, 150);
    });

    // Fires when geo resolves AND whenever truyoSyncConfig() updates consent
    window.addEventListener('truyoConfigUpdated', function (e) {
      triggerRecheck(e);
    });

    // Catch geo resolution if registered while geo is still in flight
    if (typeof window.truyoOnGeoReady === 'function' && !(window.truyoConfig && window.truyoConfig.geoLoaded)) {
      window.truyoOnGeoReady(function (cfg) {
        triggerRecheck(cfg);
      });
    }

    // Legacy interim pre-loader compatibility
    document.addEventListener('truyoGeoResolved', function (e) {
      triggerRecheck(e);
    });
  }
})(window, document);

/*
// --- Debugging / Development Output ---
// Uncomment and paste the entire template into the browser console to validate state changes.
(function runDiagnostics() {
  if (!window.tealiumCmpIntegration) return console.error('Tealium CMP Integration not loaded.');
  var raw = window.tealiumCmpIntegration.cmpFetchCurrentConsentDecision();
  console.log(
    'CMP Found: ' + window.tealiumCmpIntegration.cmpName +
    ' (' + (window.tealiumCmpIntegration.cmpCheckIfOptInModel() ? 'Opt-in' : 'Opt-out') + ' Model)\n' +
    'Checks:\n' +
    '- version:     ' + window.tealiumCmpIntegration.cmpIntegrationVersion + '\n' +
    '- id:          ' + window.tealiumCmpIntegration.cmpFetchCurrentLookupKey() + '\n' +
    '- well-formed: ' + window.tealiumCmpIntegration.cmpCheckForWellFormedDecision(raw) + '\n' +
    '- explicit:    ' + window.tealiumCmpIntegration.cmpCheckForExplicitConsentDecision(raw) + '\n' +
    '- tiq consent: ' + window.tealiumCmpIntegration.cmpCheckForTiqConsent(raw) + '\n' +
    '- group list:  ' + JSON.stringify(window.tealiumCmpIntegration.cmpConvertResponseToGroupList(raw))
  );
})();
*/
