/**
 * Truyo Regional Interim Bridge — Option B (With Hard Reload)
 * Temporary Jan 19 bridge; remove once native Portal Locked Purposes, Regional Banner, & Reload controls ship in Feb.
 * Placement: Immediately after the Truyo loader <script> tag. Do NOT load alongside Option A.
 */
(function () {
    var RELOAD_ON_GPC_US = true;          // Set false if all Ad tags are in Tealium (avoids cutting off Load-1 GPC notice)
    var RELOAD_GPC_OUTSIDE_US = false;    // Opt-In already blocks optional tags by default; keep false
    var RELOAD_ON_BANNER_DECLINE = true;  // Reload after international sticky-footer Decline click
    var RELOAD_ON_TOGGLE_OFF_SAVE = true; // Reload when Save is clicked with any editable toggle turned OFF
    var GPC_RELOAD_DELAY_MS = 300;        // Raise to 3500 only if delayed gpcSavePreferences() audit must finish pre-reload
    var GPC_WAIT_MS = 15000;
    var SAVE_WAIT_MS = 3000;
  
    var bodyObs, modalObs, watchedModal, perfIds = null, geoReady = false, reloading = false, savePending = false;
  
    function getConsent() {
      try {
        var m = document.cookie.match(/(?:^|;\s*)truyoConsent=([^;]*)/);
        return m ? JSON.parse(decodeURIComponent(m[1])) : {};
      } catch (e) { return {}; }
    }
  
    // Only consumerCookieId in truyoConsent counts as explicit user consent
    function hasExplicitConsent() {
      var id = getConsent().consumerCookieId;
      return typeof id === 'string' && id.length > 0;
    }
  
    // Used strictly as a US GPC reload-loop guard (never treated as consent)
    function hasGpcAdvOptOut() {
      try {
        var raw = localStorage.getItem('truyoConsentOptOut');
        var d = raw ? JSON.parse(atob(raw)) : null;
        return !!(d && Array.isArray(d.optedOutCookiePurposes) &&
          d.optedOutCookiePurposes.some(function (p) {
            return String(p || '').toLowerCase() === 'advertising';
          }));
      } catch (e) { return false; }
    }
  
    var hadExplicitOnLoad = hasExplicitConsent();
    var hadAdvOptOutOnLoad = hasGpcAdvOptOut();
  
    function reload() {
      if (reloading) return;
      reloading = true;
      window.location.reload();
    }
  
    function reloadAfterSave(prevDate) {
      if (savePending || reloading) return;
      savePending = true;
      var start = Date.now(), t = setInterval(function () {
        var cur = getConsent().consentRecordDate || '';
        if ((cur && cur !== prevDate) || Date.now() - start >= SAVE_WAIT_MS) {
          clearInterval(t);
          reload();
        }
      }, 100);
    }
  
    function isUs() {
      var c = window.truyoConfig;
      return !!(c && String(c.country || '').toUpperCase() === 'US' && c.isOptInModel === false);
    }
  
    function protectNonUsBanner() {
      if (!geoReady || isUs() || hasExplicitConsent()) return;
  
      var rec = getConsent();
      if (rec && (rec.displayCookieBar === '0' || rec.displayCookieBar === 0)) {
        delete rec.displayCookieBar;
        document.cookie = Object.keys(rec).length
          ? 'truyoConsent=' + encodeURIComponent(JSON.stringify(rec)) + '; path=/; SameSite=Lax'
          : 'truyoConsent=; path=/; max-age=0; SameSite=Lax';
      }
  
      var banner = document.getElementById('truyo-consent-module');
      if (banner) {
        if (banner.classList.contains('d-none')) banner.classList.remove('d-none');
        if (banner.style.display === 'none') banner.style.display = '';
      }
    }
  
    function watchGpc() {
      var isGpc = navigator.globalPrivacyControl === true || !!(window.truyoConfig && window.truyoConfig.gpc === true);
      if (!isGpc || hadExplicitOnLoad || hadAdvOptOutOnLoad) return;
      if (isUs() ? !RELOAD_ON_GPC_US : !RELOAD_GPC_OUTSIDE_US) return;
      try { if (sessionStorage.getItem('truyo_gpc_reloaded') === '1') return; } catch (e) {}
  
      var start = Date.now(), t = setInterval(function () {
        if (hasGpcAdvOptOut()) {
          clearInterval(t);
          try { sessionStorage.setItem('truyo_gpc_reloaded', '1'); } catch (e) {}
          setTimeout(reload, GPC_RELOAD_DELAY_MS);
        } else if (Date.now() - start >= GPC_WAIT_MS) {
          clearInterval(t);
        }
      }, 150);
    }
  
    function getPerfIds() {
      if (perfIds) return perfIds;
      var list = (window.cookieTopicListResponse && window.cookieTopicListResponse.response && window.cookieTopicListResponse.response.optedInOutCookieCategory) || [];
      if (!list.length) return [];
      perfIds = list.filter(function (t) {
        return t && t.purpose && String(t.purpose.name || '').toLowerCase() === 'performance';
      }).map(function (t) { return t.topicId; });
      return perfIds;
    }
  
    function stripFocus(input) {
      var wrap = input && input.closest('.switchbtn');
      if (!wrap) return;
      if (wrap.hasAttribute('tabindex')) wrap.removeAttribute('tabindex');
      if (wrap.hasAttribute('onkeypress')) wrap.removeAttribute('onkeypress');
    }
  
    function lockUsPerf(input) {
      if (!input) return;
      if (!input.checked) input.checked = true;
      if (!input.disabled) input.disabled = true;
      input.classList.remove('optedInOutCookieCategory');
      input.classList.add('necessaryCookieCategory');
      var p = input.parentElement, lbl = p && p.querySelector('.switch-label'), st = p && p.querySelector('.state');
      if (lbl && !lbl.classList.contains('disabled')) lbl.classList.add('disabled');
      if (st && !st.querySelector('.alwaysOnLabel')) {
        st.textContent = '';
        var span = document.createElement('span');
        span.className = 'on switchOn alwaysOnLabel';
        span.textContent = 'Always On';
        st.appendChild(span);
      }
      stripFocus(input);
    }
  
    function patchModal() {
      var modal = document.getElementById('truyoConsentCookieSettings');
      if (!modal) return;
      modal.querySelectorAll('input.necessaryCookieCategory, input.switch-input[disabled]').forEach(stripFocus);
      if (isUs()) {
        getPerfIds().forEach(function (id) { lockUsPerf(document.getElementById('_switchbtn_' + id)); });
      }
    }
  
    function syncObserver() {
      protectNonUsBanner();
      var modal = document.getElementById('truyoConsentCookieSettings');
      if (modal === watchedModal) return;
      if (modalObs) { modalObs.disconnect(); modalObs = null; }
      if ((watchedModal = modal)) {
        patchModal();
        modalObs = new MutationObserver(patchModal);
        modalObs.observe(modal, { childList: true, subtree: true });
      }
    }
  
    function startObserver() {
      if (!document.body) return document.addEventListener('DOMContentLoaded', startObserver, { once: true });
      if (bodyObs) return;
      syncObserver();
      bodyObs = new MutationObserver(syncObserver);
      bodyObs.observe(document.body, { childList: true });
    }
  
    function onGeo() {
      if (window.truyoConfig && window.truyoConfig.geoLoaded === false) return;
      if (geoReady) return;
      geoReady = true;
  
      if (isUs()) {
        var head = document.head || document.documentElement;
        if (head && !document.getElementById('truyo-us-hide')) {
          var style = document.createElement('style');
          style.id = 'truyo-us-hide';
          style.textContent = 'html body #truyo-consent-module.sticky-footer, html body #truyo-consent-module.sticky-footer.d-flex { display: none !important; }';
          head.appendChild(style);
        }
      } else {
        protectNonUsBanner();
      }
  
      patchModal();
      watchGpc();
  
      window.addEventListener('click', function (e) {
        if (!e.target || !e.target.closest) return;
        var declineBtn = e.target.closest('#truyoAcceptOnlyNecessary');
        if (declineBtn) {
          var prevDate = getConsent().consentRecordDate || '';
          if (isUs()) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            patchModal();
            document.querySelectorAll('.optedInOutCookieCategory').forEach(function (el) { el.checked = false; });
            reloadAfterSave(prevDate);
            var saveBtn = document.querySelector('#cookieSettingsModalForm button[data-i18n="buttons.saveBtn"]');
            if (saveBtn) saveBtn.click();
            else {
              var form = document.getElementById('cookieSettingsModalForm');
              if (form) form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
            }
          } else {
            reloadAfterSave(prevDate);
          }
          return;
        }
        if (RELOAD_ON_BANNER_DECLINE && e.target.closest('.declineAllCookieButton')) {
          reloadAfterSave(getConsent().consentRecordDate || '');
          return;
        }
        if (RELOAD_ON_TOGGLE_OFF_SAVE && e.target.closest('#cookieSettingsModalForm button[data-i18n="buttons.saveBtn"]')) {
          var hasOptOut = Array.prototype.some.call(
            document.querySelectorAll('#cookieSettingsModalForm .optedInOutCookieCategory'),
            function (el) { return !el.checked; }
          );
          if (hasOptOut) reloadAfterSave(getConsent().consentRecordDate || '');
        }
      }, true);
    }
  
    startObserver();
    if (typeof window.truyoOnGeoReady === 'function') window.truyoOnGeoReady(onGeo);
    else if (window.truyoConfig && window.truyoConfig.geoLoaded) onGeo();
    else window.addEventListener('truyoConfigUpdated', onGeo);
  })();