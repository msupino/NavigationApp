// One way to copy text, the same on iOS, Android and the web: the flight-plan text, the share
// link, the follow-me link, the altitude pairs, the editor's JSON. In the installed app the
// native clipboard (@capacitor/clipboard) -- inside the iOS web view navigator.clipboard
// refuses whenever an await stands between the tap and the copy. Elsewhere navigator.clipboard.
// Resolves when copied, rejects when nothing worked (callers then show the text to copy by hand).
(function () {
  function nativeClipboard() {
    const C = window.Capacitor;
    return (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() &&
      C.Plugins && C.Plugins.Clipboard) || null;
  }
  async function navCopyText(text) {
    text = String(text == null ? '' : text);
    const N = nativeClipboard();
    if (N && typeof N.write === 'function') {
      try { await N.write({ string: text }); return 'native'; } catch (e) { /* fall through */ }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try { await navigator.clipboard.writeText(text); return 'web'; } catch (e) { /* fall through */ }
    }
    // No silent fallback (execCommand claims success where nothing was copied): the caller shows
    // the text to copy by hand.
    throw new Error('no clipboard');
  }
  window.navCopyText = navCopyText;
})();
