// @ts-check
// Reported from the phone: the follow-me icon does not do anything.
//
// It opened window.prompt -- a dialog the page does not own. A browser may suppress it after
// the pilot dismisses one, and in the APK it is a plain native field with English buttons,
// outside the app's theme and direction.
//
// The question is asked in the app now: the stored code already in the field, the Hebrew
// reading right to left while the code stays left to right, Enter to share and Escape not to.
const { test, expect } = require('./_setup');

async function boot(page, lang) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('?lang=' + (lang || 'en') + '&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.followMe
    && typeof askFollowMeCode === 'function');
  await page.evaluate(() => {
    NavAid.tuningDefaults.featureFollowMe.value = true;
    window.gpsLiveOn = true;
    if (typeof refreshFollowMeControl === 'function') refreshFollowMeControl();
    if (typeof refreshFollowMeMapControl === 'function') refreshFollowMeMapControl();
  });
}

test('the map icon asks in the app, not through the browser', async ({ page }) => {
  const browserDialogs = [];
  page.on('dialog', d => { browserDialogs.push(d.message()); d.dismiss(); });
  await boot(page);
  await page.evaluate(() => document.getElementById('follow-me-map').click());
  await page.waitForSelector('.follow-me-ask-modal');
  expect(browserDialogs, 'it still went through window.prompt').toEqual([]);
  const got = await page.evaluate(() => {
    const input = document.querySelector('.follow-me-ask-input');
    return { dir: input.dir, focused: document.activeElement === input,
             tall: Math.round(input.getBoundingClientRect().height),
             buttons: Array.from(document.querySelectorAll('.follow-me-ask-actions button'))
               .map(b => b.textContent) };
  });
  // A registration is Latin in both languages, and the field is a finger tall.
  expect(got.dir).toBe('ltr');
  expect(got.focused).toBe(true);
  expect(got.tall).toBeGreaterThanOrEqual(44);
  expect(got.buttons).toEqual(['Cancel', 'Share']);
});

test('the stored code is already in the field', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { NavAid.followMe.setCode('4X-CDE'); });
  await page.evaluate(() => document.getElementById('follow-me-map').click());
  await page.waitForSelector('.follow-me-ask-modal');
  expect(await page.inputValue('.follow-me-ask-input')).toBe('4X-CDE');
});

test('Enter answers it, Escape does not', async ({ page }) => {
  await boot(page);
  const answer = await page.evaluate(async () => {
    const p = askFollowMeCode('4X-ABC');
    await new Promise(r => setTimeout(r, 20));
    const input = document.querySelector('.follow-me-ask-input');
    input.value = '4X-XYZ';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    return p;
  });
  expect(answer).toBe('4X-XYZ');
  expect(await page.locator('.follow-me-ask-modal').count()).toBe(0);

  const cancelled = await page.evaluate(async () => {
    const p = askFollowMeCode('4X-ABC');
    await new Promise(r => setTimeout(r, 20));
    document.querySelector('.follow-me-ask-cancel').click();
    return p;
  });
  // Null, not an empty string: "I did not answer" and "I answered with nothing" are
  // different, and only one of them should share a link.
  expect(cancelled).toBe(null);
});

test('closing the dialog any other way is also not an answer', async ({ page }) => {
  await boot(page);
  const got = await page.evaluate(async () => {
    const p = askFollowMeCode('4X-ABC');
    await new Promise(r => setTimeout(r, 20));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return p;
  });
  expect(got).toBe(null);
});

test('in Hebrew the sentence reads right to left and the code does not', async ({ page }) => {
  await boot(page, 'he');
  await page.evaluate(() => document.getElementById('follow-me-map').click());
  await page.waitForSelector('.follow-me-ask-modal');
  const got = await page.evaluate(() => {
    const text = document.querySelector('.follow-me-ask-text');
    const input = document.querySelector('.follow-me-ask-input');
    return { page: document.documentElement.dir,
             text: getComputedStyle(text).direction,
             input: getComputedStyle(input).direction,
             said: text.textContent };
  });
  expect(got.page).toBe('rtl');
  expect(got.text).toBe('rtl');
  expect(got.input).toBe('ltr');
  expect(got.said).toMatch(/[֐-׿]/);
});

// The dialog is read in a cockpit in both themes, and the field is the one rectangle a
// browser will happily paint white in a dark one.
for (const theme of ['light', 'dark']) {
  test('the field belongs to the dialog in ' + theme + ' mode', async ({ page }) => {
    await boot(page);
    await page.evaluate((t) => {
      document.body.classList.remove('theme-light', 'theme-dark');
      document.body.classList.add('theme-' + t);
    }, theme);
    await page.evaluate(() => document.getElementById('follow-me-map').click());
    await page.waitForSelector('.follow-me-ask-modal');
    const got = await page.evaluate(() => {
      const px = (c) => c.match(/\d+/g).slice(0, 3).map(Number);
      const lum = (c) => { const [r, g, b] = px(c); return (0.299 * r + 0.587 * g + 0.114 * b); };
      const input = getComputedStyle(document.querySelector('.follow-me-ask-input'));
      const box = getComputedStyle(document.querySelector('.follow-me-ask-modal'));
      return { field: lum(input.backgroundColor), text: lum(input.color), box: lum(box.backgroundColor) };
    });
    // The field sits on the dialog's side of the light/dark line, not the other one...
    expect(Math.abs(got.field - got.box), 'the field does not match the dialog').toBeLessThan(60);
    // ...and whatever is typed in it can be read against it.
    expect(Math.abs(got.text - got.field), 'the text is not readable in the field').toBeGreaterThan(90);
  });
}

// Asked for: can the identifier have a default -- the phone's name, or something from the
// phone? No browser exposes the device name, and the model an Android UA does give
// ("SM-G991B") tells a follower nothing about a flight. The route does.
test('a device that has never shared is offered the flight', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    try { localStorage.removeItem('navaid.followMeCode'); } catch (e) { /* */ }
    state.waypoints = [{ lat: 32.18, lng: 34.83, name: 'LLHZ' },
                       { lat: 32.78, lng: 35.02, name: 'LLHA' }];
    syncLegs();
    draw();
  });
  await page.evaluate(() => document.getElementById('follow-me-map').click());
  await page.waitForSelector('.follow-me-ask-modal');
  expect(await page.inputValue('.follow-me-ask-input')).toBe('LLHZ-LLHA');
  // ...and it opens selected, so a registration replaces it in one go rather than being
  // typed after it.
  expect(await page.evaluate(() => {
    const i = document.querySelector('.follow-me-ask-input');
    return i.selectionStart === 0 && i.selectionEnd === i.value.length;
  })).toBe(true);
});

test('a code this device has used before still wins', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    NavAid.followMe.setCode('4X-CDE');
    state.waypoints = [{ lat: 32.18, lng: 34.83, name: 'LLHZ' },
                       { lat: 32.78, lng: 35.02, name: 'LLHA' }];
    syncLegs();
  });
  await page.evaluate(() => document.getElementById('follow-me-map').click());
  await page.waitForSelector('.follow-me-ask-modal');
  expect(await page.inputValue('.follow-me-ask-input')).toBe('4X-CDE');
});

test('with no route it still offers a name, because a blank field is a share not made', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { try { localStorage.removeItem('navaid.followMeCode'); } catch (e) { /* */ } });
  await page.evaluate(() => document.getElementById('follow-me-map').click());
  await page.waitForSelector('.follow-me-ask-modal');
  // Nothing identifies the link except the capability key inside it, so two aeroplanes both
  // called NavAid collide with nothing. It is a label, and a default label beats a blank one.
  expect(await page.inputValue('.follow-me-ask-input')).toBe('NavAid');
});

test('the fallback name is shareable as it stands', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { try { localStorage.removeItem('navaid.followMeCode'); } catch (e) { /* */ } });
  const stored = await page.evaluate(() => NavAid.followMe.setCode(followMeDefaultCode()));
  // followMeSetCode is what the share actually stores: upper case, no spaces, capped.
  expect(stored).toBeTruthy();
  expect(stored).toBe('NAVAID');
});

// Asked: what happens with an empty share name? It closed the window with a toast -- or, on a
// device that had shared before, quietly shared under the PREVIOUS name the pilot had just
// deleted. Now Share dims and the reason sits under the field; the window stays open.
test('an empty identifier: Share dimmed, the reason under the field, the window stays', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { window.__ans = 'pending'; askFollowMeCode('4X-CDE').then(v => { window.__ans = v; }); });
  await page.waitForSelector('.follow-me-ask-modal');
  const err = page.locator('.follow-me-ask-err');
  const share = page.locator('.follow-me-ask-ok');
  await expect(err).toBeHidden();
  await expect(share).toBeEnabled();
  await page.fill('.follow-me-ask-input', '   ');
  await expect(share).toBeDisabled();
  await expect(err).toBeVisible();
  await expect(err).toContainText('needs an identifier');
  await expect(page.locator('.follow-me-ask-input')).toHaveAttribute('aria-describedby', 'follow-me-ask-err');
  await page.press('.follow-me-ask-input', 'Enter');
  await expect(page.locator('.follow-me-ask-modal')).toBeVisible();     // not closed
  expect(await page.evaluate(() => window.__ans)).toBe('pending');      // not answered
  await page.fill('.follow-me-ask-input', '4x-new');
  await expect(share).toBeEnabled();
  await expect(err).toBeHidden();
  await share.click();
  await expect.poll(() => page.evaluate(() => window.__ans)).toBe('4x-new');
});

test('an emptied name never falls back to the stored one', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => {
    const F = NavAid.followMe;
    F.setCode('4X-OLD');
    const link = await F.start('');
    return { link, failure: F.startFailure(), sharing: F.sharing(), code: F.code() };
  });
  expect(r.link).toBeNull();
  expect(r.failure).toBe('code');
  expect(r.sharing).toBe(false);
  expect(r.code).toBe('4X-OLD');                    // and the stored name is left as it was
});
