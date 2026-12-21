// @ts-check
const { test, expect } = require('./_setup');
const fs = require('fs');
const OUT = '/tmp/claude-1001/-home-marco-NavigationApp/2a3414f4-189b-4338-b5c8-5aac6df0dff4/scratchpad/ack';
fs.mkdirSync(OUT, { recursive: true });

test('ack checkbox vs modal edge (HE phone dark)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    try { for (const sec of ['build','view','display','charts','export','print','settings']) localStorage.setItem('navaid.sec.'+sec,'1'); } catch(e){}
    window.__navaidNoDisclaimer = true;
  });
  await page.goto('?lang=he&nogist');
  await page.waitForFunction(() => typeof buildIcaoFpl === 'function' && typeof airfieldByIcao === 'function' && Array.isArray(airfields) && airfields.length > 0 && Array.isArray(window.navWP) && window.navWP.length > 0);
  await page.evaluate(() => {
    const hz = airfieldByIcao('LLHZ'), es = airfieldByIcao('LLBS') || airfieldByIcao('LLES');
    state.waypoints = [{lat:hz.lat,lng:hz.lng,name:'LLHZ'},{lat:es.lat,lng:es.lng,name:es.name}];
    syncLegs(); for (const l of state.legs){ l.flightSpeed=90; l.outboundSpeed=90; } draw();
    for (const [k,v] of Object.entries({reg:'HLH',type:'C172',pic:'A PILOT',license:'1',cell:'0500000000',persons:'2',endurance:'0500',replyTo:'pilot@example.com'})) localStorage.setItem('navaid.fpl.'+k,v);
    const b=document.getElementById('boot-loading'); if(b) b.remove();
    showFlightPlan(); document.getElementById('fpl-open').click();
  });
  const soon = page.locator('#fp-etd-soon');
  if (await soon.count()) {
    await soon.click();
    await page.evaluate(() => { document.querySelectorAll('.fp-when-close').forEach(b => b.click()); });
    await page.locator('#fpl-open').click();
  }
  await page.locator('#fpl-next').click();
  await page.waitForSelector('#fpl-ack-aip');
  await page.waitForTimeout(250);
  const m = page.locator('.modal').last();
  await m.screenshot({ path: `${OUT}/he-phone-dark.png` });
  const geo = await page.evaluate(() => {
    const cb = document.getElementById('fpl-ack-aip');
    const lbl = cb.closest('.fpl-ack');
    const body = cb.closest('.modal-body, .modal');
    const r = (e) => { const b = e.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right) }; };
    return { cb: r(cb), lbl: r(lbl), body: r(body), vw: innerWidth };
  });
  console.log('GEO', JSON.stringify(geo));
  // In RTL the checkbox is the right-most item; it must stay inside the modal body's right edge.
  expect(geo.cb.r).toBeLessThanOrEqual(geo.body.r);
});
