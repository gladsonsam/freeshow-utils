import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { chromium } from 'playwright';

const template = readFileSync(new URL('../src/lib/modules/stage-display/starters/lyrics-chords.html', import.meta.url), 'utf8');
const english = 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life. ';
const malayalam = 'തന്റെ ഏകജാതനായ പുത്രനിൽ വിശ്വസിക്കുന്ന ഏവനും നശിച്ചുപോകാതെ നിത്യജീവൻ പ്രാപിക്കേണ്ടതിനു ദൈവം അവനെ നൽകുവാൻ തക്കവണ്ണം ലോകത്തെ സ്നേഹിച്ചു. ';
const line = (text, chords = []) => ({ text, spans: [{ text, color: '#fff' }], chords });
function passage(repeats = 3, next = true) {
  const lines = [line(english.repeat(repeats)), line(malayalam.repeat(repeats))];
  const slide = { group: 'John 3:16', lines, items: lines.map(line => ({ lines: [line] })) };
  return { connected: true, scripture: { reference: 'John 3:16', versionLabel: 'KJV · Malayalam', attribution: '' }, current: slide, next: next ? slide : null, clock: '6:30 pm', showName: 'John 3:16' };
}
async function render(page, data) {
  await page.evaluate(data => { window.onFreeShowUpdate(data); window.autofit(); }, data);
}
async function dimensions(page) {
  return page.locator('.fit').evaluateAll(fits => fits.map(fit => {
    const box = fit.parentElement;
    const style = getComputedStyle(box);
    return {
      width: fit.getBoundingClientRect().width,
      height: fit.getBoundingClientRect().height,
      availableWidth: box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
      availableHeight: box.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
      transform: fit.style.transform,
      fontSize: parseFloat(getComputedStyle(fit.querySelector('.text')).fontSize),
    };
  }));
}

test('bilingual scripture reflows at full width and chorded lyrics retain alignment', async () => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  try {
    const page = await browser.newPage();
    let font = '';
    if (process.env.MALAYALAM_FONT_PATH) {
      const data = readFileSync(process.env.MALAYALAM_FONT_PATH).toString('base64');
      font = `@font-face{font-family:MalayalamTest;src:url(data:font/ttf;base64,${data})}body{font-family:Arial,MalayalamTest,sans-serif}`;
    }
    await page.setContent(`<html><style>body{margin:0;font-family:Arial,sans-serif}${font}</style>${template}</html>`);
    await page.evaluate(() => document.fonts.ready);
    // Reuse the same page: a resize must both shrink and restore the prose font.
    for (const viewport of [{ width: 1920, height: 1080 }, { width: 1280, height: 720 }, { width: 1024, height: 768 }, { width: 1920, height: 1080 }]) {
      await page.setViewportSize(viewport);
      for (const next of [true, false]) {
        await render(page, passage(3, next));
        const boxes = await dimensions(page);
        assert.equal(boxes.length, next ? 2 : 1);
        for (const box of boxes) {
          assert.equal(box.transform, 'scale(1)', 'wrapped prose must reflow instead of being transformed narrower');
          assert.ok(Math.abs(box.width - box.availableWidth) < 2, JSON.stringify(box));
          assert.ok(box.height <= box.availableHeight + 1, JSON.stringify(box));
          assert.ok(box.fontSize > 0, JSON.stringify({viewport,next,box}));
        }
      }
    }
    if (process.env.STAGE_SCREENSHOT_PATH) await page.screenshot({ path: process.env.STAGE_SCREENSHOT_PATH });
    await render(page, { ...passage(1, false), current: { group: 'Short', lines: [line('Amen')], items: [{ lines: [line('Amen')] }] } });
    assert.ok(Math.abs((await dimensions(page))[0].fontSize - 1080 * 0.064) < 0.1, 'short text regains the configured starting size');

    const chordLine = line('A long lyric line keeps every chord over its character '.repeat(4), [{ charIndex: 0, label: 'G' }, { charIndex: 20, label: 'C' }]);
    const song = { group: 'Verse', lines: [chordLine], items: [{ lines: [chordLine] }] };
    await render(page, { ...passage(), scripture: null, current: song, next: song });
    assert.equal(await page.locator('.fit.wrap').count(), 0);
    const positions = await page.locator('.chord').evaluateAll(chords => chords.map(chord => Math.abs(chord.getBoundingClientRect().left - chord.nextElementSibling.getBoundingClientRect().left)));
    assert.ok(positions.every(delta => delta < 1), JSON.stringify(positions));
  } finally {
    await browser.close();
  }
});
