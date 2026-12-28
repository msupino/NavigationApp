// The Israeli civil aircraft register (data/aircraft-register.json, from data.gov.il): what a 4X- call
// sign is. Asked: "yes, and the planes db". Used in two places: the pilot's own aircraft (Flight plan ->
// Aircraft: the line under the call sign, and the type of a new one where the model leaves no doubt),
// and the live-traffic panel. Fetched the first time either asks. A register entry is a fact about the
// airframe, not a figure to fly by: it never changes fuel, speeds or a type the pilot has chosen.
(function () {
  window.NavAid = window.NavAid || {};
  let data = null, loading = null;
  function load() {
    if (data) return Promise.resolve(data);
    loading = loading || fetch('data/aircraft-register.json?v=1')
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(d => { data = d && d.aircraft ? d : null; return data; })
      .catch(() => null).finally(() => { loading = null; });     // offline: asked again next time
    return loading;
  }
  // 4X-CDE, 4XCDE or CDE -> CDE; '' for anything that is not an Israeli registration.
  function key(reg) {
    const m = /^(?:4X-?)?([A-Z]{3})$/.exec(String(reg || '').trim().toUpperCase());
    return m ? m[1] : '';
  }
  const entry = (reg) => {
    const e = data && data.aircraft[key(reg)];
    return e ? { maker: e[0], model: e[1], year: e[2] || null, kg: e[3] || null, icao: e[4] || '' } : null;
  };
  const find = (reg) => (key(reg) ? load().then(() => entry(reg)) : Promise.resolve(null));
  const lines = (e) => (e ? ['\u2068' + e.maker + ' ' + e.model + '\u2069',
    [e.year, e.kg ? '\u2068' + e.kg.toLocaleString('en-US') + '\u2069 ' + S.unitKg : ''].filter(Boolean).join(' · ')].filter(Boolean) : []);
  const text = (e) => lines(e).join(' · ');
  // For a form that waits on the answer: not for long.
  const findSoon = (reg) => Promise.race([find(reg), new Promise(r => setTimeout(() => r(null), 2500))]);
  const updated = () => (data && data.updated) || '';

  // An aircraft on the map: its registration as the feed gives it, else a call sign that is one.
  function ofTraffic(ac) {
    const reg = key(ac && ac.reg) || (/^4X-?[A-Z]{3}$/i.test(String((ac && ac.flight) || '').trim()) ? key(ac.flight) : '');
    if (!reg) return null;
    if (!data) {
      load().then(d => { if (d && d.aircraft[reg] && typeof refreshInspectorIfVisible === 'function') refreshInspectorIfVisible(); });
      return null;
    }
    return entry(reg);
  }

  // The line under the call sign in the aircraft's own details.
  function showLine(callSign) {
    const el = document.getElementById('ac-register');
    if (!el) return;
    el.dataset.reg = key(callSign);
    if (!el.dataset.reg) { el.hidden = true; return; }
    find(callSign).then(e => {
      if (el.dataset.reg !== key(callSign)) return;               // another aircraft meanwhile
      el.hidden = !e;
      if (e) { el.textContent = S.acRegister + ': ' + text(e); el.title = S.acRegisterTitle(updated()); }
    });
  }
  NavAid.aircraftRegister = { load, find, findSoon, text, lines, key, ofTraffic, showLine };
  if (typeof refreshSettingsAircraft === 'function') refreshSettingsAircraft();
}());
