// @ts-check
// Asked: "i can also select text, can it be stopped globally? unless its a user text". The app's
// own words -- labels, values, buttons, headings -- are not for selecting: a long press or a drag
// across a panel highlighted them (a slider's "50%", a checkbox's label). Text the pilot types
// stays selectable: fields, text areas, editable text.
const { test, expect } = require('./_setup');

const sel = (page, css) => page.evaluate((c) => {
  const el = document.querySelector(c);
  if (!el) return null;
  const cs = getComputedStyle(el);
  return cs.userSelect || cs.webkitUserSelect;
}, css);

async function openNote(page) {
  await page.goto('?lang=he&nogist');
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof showInspector === 'function'
    && typeof octx !== 'undefined' && !!octx);
  await page.evaluate(() => {
    state.notes = [{ lat: 32, lng: 34.9, text: 'ridge', shape: 'rect' }];
    state.selected = { type: 'note', index: 0 }; draw(); showInspector();
  });
}

test('panel labels and values cannot be selected', async ({ page }) => {
  await openNote(page);
  expect(await sel(page, '#insp-body .note-opacity-row .slider-val')).toBe('none');
  expect(await sel(page, '#insp-body .note-frame-row span')).toBe('none');
  expect(await sel(page, '#insp-body .row label')).toBe('none');
  expect(await sel(page, 'body')).toBe('none');
});

test('text the pilot types can still be selected', async ({ page }) => {
  await openNote(page);
  expect(await sel(page, '#insp-body textarea')).not.toBe('none');
  const title = await page.evaluate(() => {
    const i = document.createElement('input'); i.type = 'text'; document.body.appendChild(i);
    const d = document.createElement('div'); d.contentEditable = 'true'; document.body.appendChild(d);
    const r = [getComputedStyle(i).userSelect || getComputedStyle(i).webkitUserSelect,
      getComputedStyle(d).userSelect || getComputedStyle(d).webkitUserSelect];
    i.remove(); d.remove();
    return r;
  });
  expect(title[0]).not.toBe('none');
  expect(title[1]).not.toBe('none');
});

test('selecting the whole page picks up no app text', async ({ page }) => {
  await openNote(page);
  const got = await page.evaluate(() => {
    document.getSelection().selectAllChildren(document.getElementById('inspector'));
    return document.getSelection().toString().trim();
  });
  expect(got).toBe('');
});
