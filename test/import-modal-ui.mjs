/** Actual import configuration modal: RTL/LTR, narrow screens and controls. */
import { chromium } from 'playwright';
import * as esbuild from 'esbuild';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundle = await esbuild.build({ entryPoints: [path.join(root, 'test/harness/import-modal-preview.ts')], bundle: true, format: 'iife', platform: 'browser', write: false, plugins: [{ name: 'obsidian', setup(b) { b.onResolve({ filter: /^obsidian$/ }, () => ({ path: path.join(root, 'test/harness/import-modal-obsidian.ts') })); } }] });
const screenshotDir = process.env.TASKPRO_SCREENSHOT_DIR || tmpdir();
const baseline = `
*{box-sizing:border-box}html,body{margin:0;height:100%;font-family:Arial,'Noto Sans Arabic',sans-serif;font-size:14px}body{background:#121212;display:grid;place-items:center;color:var(--text-normal)}
body.dark{--background-primary:#242424;--background-secondary:#2c2c2c;--background-modifier-border:#484848;--background-modifier-hover:#363636;--text-normal:#ececec;--text-muted:#aeaeae;--text-faint:#898989;--text-accent:#85dfa7;--text-accent-hover:#a6efc0;--interactive-accent:#65d890;}
body.light{background:#eae9e6;--background-primary:#fff;--background-secondary:#f6f6f5;--background-modifier-border:#d9d9d7;--background-modifier-hover:#efefef;--text-normal:#242424;--text-muted:#666;--text-faint:#777;--text-accent:#176f42;--text-accent-hover:#155e39;--interactive-accent:#188e55;}
.modal{background:var(--background-primary);border:1px solid var(--background-modifier-border);border-radius:12px;max-height:calc(100vh - 24px);overflow-y:auto;box-shadow:0 14px 44px #0005;padding:24px;position:relative}.modal-close-button{position:absolute;right:20px;top:18px;color:var(--text-muted)}
button{font:inherit;color:var(--text-normal);background:var(--background-secondary);border:1px solid var(--background-modifier-border);border-radius:6px;cursor:pointer}button.mod-cta{background:var(--interactive-accent);color:#112719;border-color:transparent;font-weight:600}input[type=checkbox]{accent-color:var(--interactive-accent);width:16px;height:16px}input[type=date],input[type=text]{color:var(--text-normal);background:var(--background-secondary);border:1px solid var(--background-modifier-border);border-radius:6px;min-height:32px;padding:4px 8px}.taskpro-import-dialog__actions button{width:32px;padding:0;overflow:hidden}.setting-item{display:flex;align-items:center;justify-content:space-between}.setting-item-control{display:flex;gap:8px;align-items:center}.toggle{cursor:pointer}h2,h3{color:var(--text-normal)}@media(max-width:480px){.modal{padding:20px}}
`;
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined, args: ['--no-sandbox'] });
try {
 for (const [lang, theme, width, height] of [['fa','dark',900,780], ['en','dark',900,780], ['en','light',900,780], ['fa','dark',390,844], ['en','dark',390,844]]) {
  const page = await browser.newPage({viewport:{width,height},deviceScaleFactor:1});
  const errors=[]; page.on('pageerror', e => errors.push(e.message));
  await page.setContent(`<body class="${theme}"><div class="modal"><span class="modal-close-button">×</span><div class="modal-content"></div></div></body>`);
  await page.addStyleTag({content:baseline}); await page.addStyleTag({path:path.join(root,'styles.css')});
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  await page.evaluate(lang => window.mountImport(lang), lang);
  for (const button of await page.locator('.taskpro-import-dialog__actions button').all()) {
    const metrics = await button.evaluate(el => {
      const style = getComputedStyle(el), box = el.getBoundingClientRect();
      const range = document.createRange(); range.selectNodeContents(el); const text = range.getBoundingClientRect();
      return { left: text.left-box.left, right: box.right-text.right, height: box.height, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, paddingLeft: parseFloat(style.paddingLeft), paddingRight: parseFloat(style.paddingRight) };
    });
    assert.ok(metrics.paddingLeft >= 12 && metrics.paddingRight >= 12, 'selection buttons have horizontal padding');
    assert.ok(metrics.left >= 11 && metrics.right >= 11, 'button text stays within its borders with padding');
    assert.ok(metrics.scrollWidth <= metrics.clientWidth, 'button text is not clipped');
    assert.ok(metrics.height >= (width <= 480 ? 44 : 36), 'button has an accessible touch target');
  }
  assert.equal(await page.locator('.taskpro-import-dialog__item').count(),5);
  assert.equal(await page.locator('.taskpro-import-dialog__count').textContent(),lang==='fa'?'۵ از ۵ انتخاب شده':'5 of 5 selected');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true,'no horizontal page overflow');
  const modal=page.locator('.modal'); const box=await modal.boundingBox();
  assert.ok(box.x>=0 && box.x+box.width<=width && box.height<=height,'modal fits viewport');
  await page.screenshot({path:path.join(screenshotDir, `taskpro-import-${lang}-${theme}-${width}.png`)});
  const labels=page.locator('.taskpro-import-dialog__item');
  await labels.nth(0).locator('input').uncheck();
  assert.equal(await labels.nth(1).locator('input').isChecked(),false,'clearing parent clears children');
  await labels.nth(1).locator('input').check();
  assert.equal(await labels.nth(0).locator('input').isChecked(),true,'checking child selects parent');
  await page.locator('.taskpro-import-dialog__actions button').nth(1).click();
  assert.equal(await page.locator('.taskpro-import-dialog__item input:checked').count(),0);
  await page.locator('.taskpro-import-dialog__actions button').nth(0).click();
  assert.equal(await page.locator('.taskpro-import-dialog__item input:checked').count(),5);
  await page.locator('.taskpro-import-dialog__more summary').click();
  assert.equal(await page.locator('.taskpro-import-dialog__date').isVisible(),true);
  await page.screenshot({path:path.join(screenshotDir, `taskpro-import-expanded-${lang}-${width}.png`)});
  await page.locator('.taskpro-import-dialog__date').fill('2026-12-15');
  await page.locator('.taskpro-import-dialog__sync input').uncheck();
  await page.locator('.taskpro-import-dialog__submit').click();
  const result=await page.evaluate(() => window.importedConfig);
  assert.equal(result.deadline,'2026-12-15'); assert.equal(result.linked,false); assert.equal(result.selectedSubtaskPaths.length,5);
  assert.deepEqual(errors,[]); await page.close();
 }
 const page=await browser.newPage({viewport:{width:390,height:844}});
 await page.setContent('<body class="light"><div class="modal"><div class="modal-content"></div></div></body>');
 await page.addStyleTag({content:baseline}); await page.addStyleTag({path:path.join(root,'styles.css')}); await page.addScriptTag({content:bundle.outputFiles[0].text});
 await page.evaluate(() => window.mountImport('en',true,true));
 assert.equal(await page.locator('.taskpro-import-dialog__section').count(),0,'no empty selection section');
 await page.locator('summary').click(); await page.locator('.taskpro-import-dialog__more button').click();
 assert.equal(await page.locator('.taskpro-import-dialog__date').inputValue(),'2026-12-15','calendar picker updates input');
 await page.locator('.taskpro-import-dialog__submit').click(); assert.equal((await page.evaluate(() => window.importedConfig)).deadline,'2026-12-15');
 await page.close(); console.log('IMPORT_MODAL_UI_OK');
} finally { await browser.close(); }
