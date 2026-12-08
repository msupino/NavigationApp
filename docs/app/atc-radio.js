// ATC-IL's radio page embedded in NavAid. Playback and station selection stay inside the
// provider's own page so its session and signed stream URLs are created there.
(function () {
  'use strict';
  const PROVIDER_URL = 'https://www.atc-il.live/';
  const str = (k, fb) => (typeof S !== 'undefined' && S[k]) || fb;
  // The gist turns it on, and only in the apps (asked: "show it on app only"); the website never
  // offers it. Off by default (core.js), so a gist that never arrives does not turn it on.
  // ui.js's first-paint gate (atcRadioOffered) is the same rule.
  const offered = () => typeof atcRadioOffered === 'function' && atcRadioOffered();
  const modal = document.getElementById('atc-modal');
  const frame = document.getElementById('atc-il-frame');
  const opener = document.getElementById('tool-atc-radio');
  const closeButton = document.getElementById('atc-modal-close');
  if (!modal || !frame || !opener || !closeButton) return;

  let loaded = false;
  let nativeOpen = false;

  // In the apps, ATC-IL opens as its own top-level page in a native WebView
  // (@capacitor/inappbrowser), not in the iframe. An iframe always makes the WebView send
  // Sec-Fetch-Dest: iframe / Sec-Fetch-Site: cross-site; a top-level page sends
  // Sec-Fetch-Dest: document. App builds without the plugin keep using the iframe below.
  function nativeBrowser() {
    const p = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.InAppBrowser;
    const native = window.Capacitor && typeof window.Capacitor.isPluginAvailable === 'function'
      && window.Capacitor.isPluginAvailable('InAppBrowser');
    return native && p && typeof p.openInWebView === 'function' ? p : null;
  }

  // The plugin's JS wrapper fills these in; called through Capacitor.Plugins we pass them all.
  const WEBVIEW_OPTIONS = {
    showToolbar: true,
    showURL: false,
    clearCache: false,
    clearSessionCache: false,
    mediaPlaybackRequiresUserAction: false,
    closeButtonText: str('modalCloseTitle', 'Close'),
    toolbarPosition: 0, // TOP
    showNavigationButtons: false,
    leftToRight: false,
    customWebViewUserAgent: null,
    // pauseMedia false: the radio keeps playing when the app goes to the background.
    android: { allowZoom: false, hardwareBack: true, pauseMedia: false, isIsolated: true, successUrlPatterns: [] },
    iOS: {
      allowOverScroll: true, enableViewportScale: false, allowInLineMediaPlayback: true,
      surpressIncrementalRendering: false, viewStyle: 2 /* FULL_SCREEN */,
      animationEffect: 2 /* COVER_VERTICAL */, allowsBackForwardNavigationGestures: true,
    },
  };

  function openNative(browser) {
    nativeOpen = true;
    updateOpener(true);
    Promise.resolve(browser.openInWebView({ url: PROVIDER_URL, options: WEBVIEW_OPTIONS })).catch(() => {
      // The native view failed to open: fall back to the iframe panel.
      nativeOpen = false;
      openFrame();
    });
  }

  function updateOpener(open) {
    opener.setAttribute('aria-pressed', open ? 'true' : 'false');
    opener.setAttribute('aria-expanded', open ? 'true' : 'false');
    opener.classList.toggle('active', open);
    opener.title = str('atcRadioTitle', 'ATC radio');
    opener.setAttribute('aria-label', opener.title);
  }

  function open() {
    if (!offered()) return;
    const browser = nativeBrowser();
    if (browser) { openNative(browser); return; }
    openFrame();
  }

  function openFrame() {
    if (!loaded) {
      frame.src = PROVIDER_URL;
      loaded = true;
    }
    modal.classList.remove('hidden');
    updateOpener(true);
  }

  function close() {
    modal.classList.add('hidden');
    updateOpener(false);
    opener.focus();
  }

  // Removing the embedded document stops any audio it is playing. Closing the panel leaves the
  // provider page alive, matching the prior behavior where hiding the panel did not stop audio.
  function stop() {
    if (nativeOpen) {
      nativeOpen = false;
      const browser = nativeBrowser();
      if (browser) Promise.resolve(browser.close()).catch(() => {});
    }
    if (loaded) {
      frame.src = 'about:blank';
      loaded = false;
    }
    if (!modal.classList.contains('hidden')) close();
    else updateOpener(false);
  }

  function refreshAtcRadioFeature() {
    const on = offered();
    opener.hidden = !on;
    // Off, the slot stays reserved (no layout shift when the gist turns it on) but moves to the
    // top of the column (ui.js orderMapControls), where its empty gap can overflow unseen.
    const wrap = opener.parentNode;
    if (wrap && wrap.classList) {
      wrap.classList.toggle('atc-fab-off', !on);
      if (typeof orderMapControls === 'function') orderMapControls(wrap.parentNode);
    }
    if (!on) stop();
  }

  // The user closed the native view (its own close button or the back button).
  const browserForEvents = nativeBrowser();
  if (browserForEvents && typeof browserForEvents.addListener === 'function') {
    browserForEvents.addListener('browserClosed', () => {
      if (!nativeOpen) return;
      nativeOpen = false;
      updateOpener(false);
    });
  }

  closeButton.addEventListener('click', close);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) { e.preventDefault(); close(); }
  });

  window.refreshAtcRadioFeature = refreshAtcRadioFeature;
  window.atcRadio = { open, close, stop };
  refreshAtcRadioFeature();
})();
