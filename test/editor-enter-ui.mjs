/** Drive real CodeMirror key events with Obsidian-style task continuation. */
import { chromium } from 'playwright';
import * as esbuild from 'esbuild';
import path from 'node:path';
import assert from 'node:assert/strict';
const js = (await esbuild.build({
  stdin: { contents: `
    import { EditorView, keymap } from '@codemirror/view';
    import { EditorState } from '@codemirror/state';
    import { createTaskBadgePlugin } from './src/decorations';
    const app = { workspace: {getMostRecentLeaf:()=>null, getLeavesOfType:()=>[]} };
    window.createEditor = (text, anchor, head, opts={}) => {
      window.view?.destroy();
      const settings = { enableBadges:true, badgeLanguage:'en', badgeSize:12, targetFolder:'', calendarSystem:'gregorian', timeFormat:'24h', tags:[], showPriorityBadges:true, showTimerBadges:true, showRepeatBadges:true, showTagBadges:true, showScheduleBadges:true, showSubtaskProgress:false, showWaitingBadges:false, ...opts };
      const continuation = keymap.of([{key:'Enter', run(view) {
        const {from,to} = view.state.selection.main;
        const line = view.state.doc.lineAt(from);
        const insert = /^\\s*- \\[[ /xX!]\\] /.test(line.text) ? '\\n- [ ] ' : '\\n';
        view.dispatch({changes:{from,to,insert},selection:{anchor:from+insert.length},userEvent:'input'});
        return true;
      }}]);
      window.view = new EditorView({state:EditorState.create({doc:text, selection:{anchor,head}, extensions:[createTaskBadgePlugin(app,()=>settings,()=>undefined,()=>undefined),continuation]}),parent:document.body});
      window.view.focus();
    };
  `, resolveDir: process.cwd(), loader: 'ts' },
  bundle:true, format:'iife', write:false, define:{__LUCIDE__:'{}'},
  plugins:[{name:'obsidian',setup(b){b.onResolve({filter:/^obsidian$/},()=>({path:path.resolve('test/harness/obsidian-stub.ts')}));}}]
})).outputFiles[0].text;
const browser = await chromium.launch({executablePath:process.env.PW_CHROMIUM || '/usr/local/bin/chromium',args:['--no-sandbox']});
try {
 const page = await browser.newPage(); const errors=[]; page.on('pageerror',e=>errors.push(e.message)); page.on('console',m=>{if(m.type()==='error') errors.push(m.text())});
 await page.setContent('<body></body>'); await page.addScriptTag({content:js});
 const cases = [
  {text:'- [ ] اصلاح تسک پرو @schedule(2026-11-29)', cursor:'- [ ] اصلاح تسک پرو'.length, expected:'- [ ] اصلاح تسک پرو @schedule(2026-11-29)\n- [ ] '},
  {text:'- [ ] Report @schedule(2026-11-29) @due(2026-12-01) @priority(high) ^abc', cursor:'- [ ] Report'.length, expected:'- [ ] Report @schedule(2026-11-29) @due(2026-12-01) @priority(high) ^abc\n- [ ] '},
  {text:'- [ ] Report @schedule(2026-11-29)', cursor:'- [ ] Rep'.length, expected:'- [ ] Rep\n- [ ] ort @schedule(2026-11-29)'},
  {text:'- [ ] Report @schedule(2026-11-29) visible', cursor:'- [ ] Report'.length, expected:'- [ ] Report\n- [ ]  @schedule(2026-11-29) visible'},
  {text:'- [ ] Report @schedule(2026-11-29)', cursor:'- [ ] Report'.length, opts:{showScheduleBadges:false}, expected:'- [ ] Report\n- [ ]  @schedule(2026-11-29)'},
  {text:'- [ ] Report @schedule(2026-11-29)', cursor:6, head:9, expected:'- [ ] \n- [ ] ort @schedule(2026-11-29)'},
  {text:'plain text @schedule(2026-11-29)', cursor:10, expected:'plain text\n @schedule(2026-11-29)'},
  {text:'- [ ] Report', cursor:12, expected:'- [ ] Report\n- [ ] '},
 ];
 for (const c of cases) {
  await page.evaluate(c=>window.createEditor(c.text,c.cursor,c.head??c.cursor,c.opts),c);
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(()=>view.state.doc.toString()),c.expected,`Enter for ${JSON.stringify(c)}`);
 }
 const deletions = [
  {text:'- [ ] کار مهم @schedule(2026-11-30)', from:0, to:'- [ ] کار مهم'.length, expected:''},
  {text:'- [ ] Report @schedule(2026-11-30) @priority(high)', from:0, to:'- [ ] Report'.length, expected:''},
  {text:'- [ ] Report @schedule(2026-11-30)', from:6, to:'- [ ] Report'.length, expected:'- [ ]  @schedule(2026-11-30)'},
  {text:'- [ ] Report @schedule(2026-11-30) visible', from:0, to:'- [ ] Report'.length, expected:' @schedule(2026-11-30) visible'},
  {text:'- [ ] Report @schedule(2026-11-30)', from:0, to:'- [ ] Report'.length, opts:{showScheduleBadges:false}, expected:' @schedule(2026-11-30)'},
 ];
 for (const c of deletions) {
  await page.evaluate(c=>window.createEditor(c.text,c.from,c.to,c.opts),c);
  await page.keyboard.press('Backspace');
  assert.equal(await page.evaluate(()=>view.state.doc.toString()),c.expected,`Delete for ${JSON.stringify(c)}`);
 }
 assert.deepEqual(errors,[]);
 console.log(`EDITOR_ENTER_UI_OK (${cases.length} cases)`);
} finally { await browser.close(); }
