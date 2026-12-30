/**
 * Truyo Regional Interim Bridge — Option A (No Hard Reload)
 * Temporary Jan 19 bridge; remove once native Portal Locked Purposes & Regional Banner controls ship in upcoming release.
 * Placement: Immediately after the Truyo loader <script> tag. Do NOT load alongside Option B.
 */
(function () {
  var bodyObs, modalObs, watchedModal, perfIds = null, geoReady = false;

  function getConsent() {
    try {
      var m = document.cookie.match(/(?:^|;\s*)truyoConsent=([^;]*)/);
      return m ? JSON.parse(decodeURIComponent(m[1])) : {};
    } catch (e) { return {}; }
  }

  function hasExplicitConsent() {
    var id = getConsent().consumerCookieId;
    return typeof id === 'string' && id.length > 0;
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

      // US: intercept Decline Third Party so Performance stays locked & opted in
      window.addEventListener('click', function (e) {
        if (!isUs() || !e.target || !e.target.closest || !e.target.closest('#truyoAcceptOnlyNecessary')) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        patchModal();
        document.querySelectorAll('.optedInOutCookieCategory').forEach(function (el) { el.checked = false; });
        var saveBtn = document.querySelector('#cookieSettingsModalForm button[data-i18n="buttons.saveBtn"]');
        if (saveBtn) saveBtn.click();
        else {
          var form = document.getElementById('cookieSettingsModalForm');
          if (form) form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        }
      }, true);
    } else {
      protectNonUsBanner();
    }

    patchModal();
  }

  startObserver();
  if (typeof window.truyoOnGeoReady === 'function') window.truyoOnGeoReady(onGeo);
  else if (window.truyoConfig && window.truyoConfig.geoLoaded) onGeo();
  else window.addEventListener('truyoConfigUpdated', onGeo);
})();
