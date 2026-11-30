/**
 * The plugin's side of the Telegram bot: how tasks are named and reported, how
 * the changes asked for in Telegram are made in the notes, and the whole round
 * trip - a message to the bot, the sync, the notes, the sync back - against the
 * bot's real logic on an in-memory store and notes held as lines of text.
 */
import * as esbuild from 'esbuild';

globalThis.window = globalThis;

const build = await esbuild.build({
  stdin: {
    contents: `
      export { isWithinTargetFolder } from "../src/path-utils";
      export { parseBoardTasks } from "../src/board/task-store";
      export { keyTasks, keyForNewTask, reminderAt, buildSnapshot, buildTagCatalog } from "../src/telegram/snapshot";
      export { applyCommands, lineForNewTask } from "../src/telegram/apply";
      export { dailyNoteDay } from "../src/telegram/note-day";
      export { TelegramSync, syncEndpoint } from "../src/telegram/sync-service";
      export { setSchedule, setRemind, setPriority, setDeadline, setTags, setRepeat, replaceTaskText } from "../src/task-metadata";
      export { handleUpdate } from "../supabase/functions/_shared/bot.ts";
      export { handleSync, cleanTask } from "../supabase/functions/_shared/sync.ts";
      export { runTick } from "../supabase/functions/_shared/tick.ts";
      export { MemoryStore } from "../supabase/functions/_shared/memory-store.ts";
    `,
    resolveDir: new URL('.', import.meta.url).pathname,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
  logLevel: 'error',
  plugins: [
    {
      name: 'mock-obsidian',
      setup(b) {
        b.onResolve({ filter: /^obsidian$/ }, () => ({ path: 'obsidian', namespace: 'mock' }));
        b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: 'export const setIcon = () => {};', loader: 'js' }));
      },
    },
  ],
});
const mod = await import('data:text/javascript;base64,' + Buffer.from(build.outputFiles[0].text).toString('base64'));
const { parseBoardTasks, keyTasks, keyForNewTask, reminderAt, buildSnapshot, buildTagCatalog, applyCommands, lineForNewTask, TelegramSync, syncEndpoint, setSchedule, setRemind, setPriority, setDeadline, setTags, setRepeat, replaceTaskText } = mod;

let checked = 0;
function eq(actual, expected, label) {
  checked++;
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}:\n  got      ${a}\n  expected ${e}`);
}

// ── Keys and the snapshot ──────────────────────────────────────────────────
const tasksOf = (path, text) => parseBoardTasks(path, text);
const two = tasksOf('A.md', ['- [ ] Same', '- [ ] Same', '- [ ] Own id ^tp-1', '- [x] Finished', '- [/] Doing @priority(high) @tag(work)'].join('\n'));
eq([...keyTasks(two).keys()], ['A.md|Same|0', 'A.md|Same|1', 'A.md|^tp-1|0', 'A.md|Finished|0', 'A.md|Doing|0'], 'a task is named by its note, its block ID or title, and which of the same');
eq(keyForNewTask(two, 'A.md', 'Same'), 'A.md|Same|2', 'a task about to be appended is named the same way');
eq(keyForNewTask(two, 'B.md', 'Same'), 'B.md|Same|0', 'in another note, from the start');

// ── A daily note's day survives the trip to Telegram ───────────────────────
{
  const defaults = { enabled: true, leadMinutes: 10 };
  const path = 'Daily/📅 1405-08-10.md';
  const target = day => day === '2026-11-01' ? path : `Daily/${day}.md`;
  const day = file => mod.dailyNoteDay(file);
  eq(day(path), '2026-11-01', 'an emoji-prefixed Jalali daily note inherits its Gregorian day');
  eq(mod.dailyNoteDay('Daily/2026-11-01.md'), '2026-11-01', 'Gregorian daily notes inherit their day too');
  eq(mod.dailyNoteDay('Daily/📅 ۱۴۰۵-۰۸-۱۰.md'), '2026-11-01', 'Persian-digit daily-note names inherit their day');
  eq(day('Other/Report 1405-08-10.md'), null, 'a date embedded in an ordinary title is not a daily note');
  eq(day(path), '2026-11-01', 'daily-note recognition is independent of the inbox destination');
  eq(mod.dailyNoteDay(path), '2026-11-01', 'a standard daily note does not need a creation-destination resolver');
  eq(mod.dailyNoteDay('Daily/2026-02-30.md'), null, 'an invalid Gregorian date is rejected');
  eq(mod.dailyNoteDay('Daily/1405-08-31.md'), null, 'an invalid Jalali day must not roll over to another month');
  const original = tasksOf(path, '- [/] First\n- [/] Second\n- [ ] Explicit @schedule(2026-11-03)');
  const snapshot = buildSnapshot(original, defaults, day);
  eq(snapshot.map(t => [t.status, t.plan_date]), [['doing', '2026-11-01'], ['doing', '2026-11-01'], ['open', '2026-11-03']], 'both screenshot tasks reach today; an explicit plan always wins');
  eq(snapshot.map(t => t.remind_at), [null, null, null], 'inheriting a day never invents a time or a reminder');
  eq(original.map(t => t.schedule?.date ?? null), [null, null, '2026-11-03'], 'the snapshot does not modify notes or task objects');
  const n = notes({ [path]: '- [/] First\n- [/] Second' });
  const posts = [];
  const sync = new TelegramSync({
    settings: () => ({ enabled: true, url: 'https://example.supabase.co', token: 'test' }),
    tasks: n.host.tasks, defaults: () => defaults,
    apply: { ...n.host, dayTarget: () => 'Inbox.md' },
    post: async (_url, _token, body) => { posts.push(body); return { status: 200, json: { commands: [] } }; },
    save: async () => {}, report: () => {}, registerInterval: () => {}, now: () => 0,
  });
  eq((await sync.syncNow()).ok, true, 'daily-note tasks synchronize successfully');
  eq(posts[0].snapshot.map(t => t.plan_date), ['2026-11-01', '2026-11-01'], 'the actual HTTP payload carries both daily-note dates');
  eq(posts[0].snapshotScope, 'all', 'daily-note sync is an all-status authoritative snapshot');
  const all = buildSnapshot(tasksOf(path, '- [x] Done\n- [!] Failed'), defaults, { allStatuses: true, noteDay: day });
  eq(all.map(t => [t.status, t.plan_date]), [['done', '2026-11-01'], ['failed', '2026-11-01']], 'closed daily-note tasks retain both status and inherited date');
  for (const file of [path, '2026-11-01.md', '📅 ۱۴۰۵-۰۸-۱۰.md', 'Report 1405-08-10.md', '1405-08-31.md', '2026-02-30.md', '1405-08-10/Inbox.md']) {
    const raw = { key: 'test', title: 'test', status: 'doing', note_path: file, plan_date: null };
    eq(mod.cleanTask(raw).plan_date, day(file), 'server ingestion agrees with the plugin and repairs legacy null dates');
  }
  eq(mod.cleanTask({ key: 'explicit', title: 'Explicit', status: 'doing', note_path: path, plan_date: '2026-11-03' }).plan_date, '2026-11-03', 'server preserves an explicit plan instead of inheriting the note date');

}

// ── The tags the bot may list ──────────────────────────────────────────────
{
  const tagged = tasksOf('T.md', ['- [ ] One @tag(work) @tag(home)', '- [x] Done long ago @tag(work) @tag(old)', '- [ ] Three @tag(work)', '- [ ] Four'].join('\n'));
  eq(buildTagCatalog(tagged, []), [{ key: 'work', count: 3 }, { key: 'home', count: 1 }, { key: 'old', count: 1 }], 'every tag a task carries, closed tasks included, most used first');
  eq(buildTagCatalog(tagged, [{ key: 'reading', name: 'Reading' }, { key: 'work', name: 'کار' }, { key: 'home', name: 'home' }]), [{ key: 'work', name: 'کار', count: 3 }, { key: 'home', count: 1 }, { key: 'old', count: 1 }, { key: 'reading', name: 'Reading', count: 0 }], 'the settings’ own tags are on it too, with their names, even when no task has them');
  eq(buildTagCatalog(tagged, [], 2).length, 2, 'and it is kept short');
}

const defaults = { enabled: true, leadMinutes: 10 };
{
 const n = notes({ 'Inbox.md': '- [ ] Existing' });
 const missingParent = await applyCommands([{ id:'missing-parent', kind:'add', payload:{ title:'Child', parent:'gone' } }], n.host);
 eq(!!missingParent[0].error, true, 'a missing parent is reported rather than silently adding to the inbox');
 eq(n.text('Inbox.md'), '- [ ] Existing', 'a missing parent leaves the note unchanged');
 const failedDelete = await applyCommands([{ id:'failed-delete', kind:'delete', payload:{ key:'Inbox.md|Existing|0' } }], { ...n.host, deleteTask: async () => false });
 eq(!!failedDelete[0].error, true, 'a failed note deletion is reported to Telegram');
 eq(n.text('Inbox.md'), '- [ ] Existing', 'a failed delete does not claim the note changed');
}
eq(buildSnapshot(two,defaults,{allStatuses:true}).map(t=>t.status),['open','open','open','done','doing'],'full snapshot includes completed tasks');
eq(buildSnapshot(tasksOf('F.md','- [!] Failed @deadline(2026-10-18)'),defaults,{allStatuses:true})[0].status,'failed','full snapshot includes failed tasks');
// Legacy uploads cannot erase closed history; explicit all-status uploads remain authoritative.
{
 const store=new mod.MemoryStore(),now=()=>new Date('2026-10-18T07:00:00Z');
 const closed=buildSnapshot(tasksOf('H.md','- [x] Completed @schedule(2026-10-18)\n- [!] Unfinished'),defaults,{allStatuses:true});
 await mod.handleSync({snapshot:closed,snapshotScope:'all'},{store,now});
 eq((await store.allTasks()).length,2,'full upload stores closed rows');
 await mod.handleSync({snapshot:[]},{store,now});
 eq((await store.allTasks()).length,2,'legacy open-only upload preserves closed rows');
 await mod.handleSync({snapshot:closed.slice(0,1),snapshotScope:'all'},{store,now});
 eq((await store.allTasks()).map(t=>t.status),['done'],'authoritative upload removes genuinely deleted closed task');
}

const at = (line) => reminderAt(tasksOf('A.md', line)[0], defaults);
const local = (y, m, d, h, mi) => new Date(y, m - 1, d, h, mi).toISOString();
eq(at('- [ ] x @schedule(2026-10-05 09:30-10:00)'), local(2026, 10, 5, 9, 20), 'a plan with a time reminds ten minutes before, by the setting');
eq(at('- [ ] x @schedule(2026-10-05 09:30) @remind(1h)'), local(2026, 10, 5, 8, 30), 'or by its own lead');
eq(at('- [ ] x @schedule(2026-10-05 09:30) @remind(off)'), null, 'or not at all');
eq(at('- [ ] x @schedule(2026-10-05)'), null, 'a whole-day plan has no reminder');
eq(at('- [ ] x @remind(2026-10-06 18:00)'), local(2026, 10, 6, 18, 0), 'a moment of its own, planned or not');
eq(at('- [ ] x @schedule(2026-10-05 09:30) @remind(2026-10-04 20:00)'), local(2026, 10, 4, 20, 0), 'and it replaces the lead');
eq(reminderAt(tasksOf('A.md', '- [ ] x @schedule(2026-10-05 09:30)')[0], { enabled: false, leadMinutes: 10 }), null, 'with the setting off, a plan alone has none');

const snapshot = buildSnapshot(two, defaults);
eq(snapshot.map((t) => [t.key, t.status]), [['A.md|Same|0', 'open'], ['A.md|Same|1', 'open'], ['A.md|^tp-1|0', 'open'], ['A.md|Doing|0', 'doing']], 'only the open tasks are reported');
eq(snapshot[3], { key: 'A.md|Doing|0', title: 'Doing', status: 'doing', priority: 'high', deadline: null, plan_date: null, plan_start: null, plan_end: null, remind_at: null, repeat: null, parent_key: null, parent_title: null, subs_done: null, subs_total: null, tags: ['work'], note_path: 'A.md' }, 'with what is set on them');

const family = buildSnapshot(tasksOf('F.md', ['- [ ] Parent ^tp-1', '  - [x] Done child', '  - [ ] Open child', '    - [ ] Grandchild', '- [ ] Other'].join('\n')), defaults);
eq(family.map((t) => [t.key, t.parent_key, t.parent_title, t.subs_done, t.subs_total]), [
  ['F.md|^tp-1|0', null, null, 1, 2],
  ['F.md|Open child|0', 'F.md|^tp-1|0', 'Parent', 0, 1],
  ['F.md|Grandchild|0', 'F.md|Open child|0', 'Open child', null, null],
  ['F.md|Other|0', null, null, null, null],
], 'subtasks are uploaded under their parent, the parent with how many are done out of how many (a closed subtask counts, though it is not uploaded)');
eq(buildSnapshot(tasksOf('A.md', '- [ ] Weekly @repeat(2w)\n- [ ] Daily @repeat(daily)'), defaults).map((t) => t.repeat), ['2w', '1d'], 'a repeating task says how often, as 2w');

// ── A task made in Telegram ────────────────────────────────────────────────
const line = lineForNewTask({ title: 'Buy bread', priority: 'high', tags: ['home'], deadline: '2026-10-09', plan: { date: '2026-10-03', start: '09:00', end: '10:00' }, remind: { date: '2026-10-03', time: '08:30' } });
const made = tasksOf('Inbox.md', line)[0];
eq([made.text, made.priority, made.tags, made.deadline, made.schedule, made.remindAt], ['Buy bread', 'high', ['home'], '2026-10-09', { date: '2026-10-03', start: '09:00', end: '10:00' }, { date: '2026-10-03', time: '08:30' }], 'it is written as a task line that reads back as it was asked');
eq(lineForNewTask({ title: 'Plain', tags: [] }), '- [ ] Plain', 'a plain one is just its title');
eq(lineForNewTask({ title: 'x', priority: 'nonsense', plan: { date: 'garbage' }, tags: [1] }), '- [ ] x', 'values that are not what they should be are left out');

// ── Applying changes to notes ──────────────────────────────────────────────
/** Notes as lines of text, with the host the plugin gives applying. */
function notes(initial) {
  const files = new Map(Object.entries(initial).map(([path, text]) => [path, text.split('\n')]));
  const all = () => [...files].flatMap(([path, lines]) => parseBoardTasks(path, lines.join('\n')));
  const edit = (task, change) => {
    const lines = files.get(task.filePath);
    const index = lines.findIndex((l) => l === task.line);
    if (index === -1) throw new Error('line changed');
    lines[index] = change(lines[index]);
  };
  const host = {
    tasks: all,
    inboxPath: () => (files.has('Inbox.md') ? 'Inbox.md' : null),
    appendLine: async (path, text) => (files.has(path) ? (files.get(path).push(text), true) : false),
    setStatus: async (task, status) => edit(task, (l) => l.replace(/- \[.\]/, `- ${status}`)),
    setRemind: async (task, value) => edit(task, (l) => setRemind(l, value)),
    setSchedule: async (task, schedule) => edit(task, (l) => setSchedule(l, schedule)),
    setPriority: async (task, priority) => edit(task, (l) => setPriority(l, priority)),
    setDeadline: async (task, deadline) => edit(task, (l) => setDeadline(l, deadline)),
    setTags: async (task, keys) => edit(task, (l) => setTags(l, keys)),
    setRepeat: async (task, repeat) => edit(task, (l) => setRepeat(l, repeat)),
    setText: async (task, text) => edit(task, (l) => replaceTaskText(l, text)),
    deleteTask: async (task) => files.set(task.filePath, files.get(task.filePath).filter((l) => l !== task.line)),
    insertChild: async (parent, text) => {
      const lines = files.get(parent.filePath);
      const at = lines.findIndex((l) => l === parent.line);
      if (at === -1) return false;
      let end = at;
      while (lines[end + 1] !== undefined && /^\s+/.test(lines[end + 1])) end++;
      lines.splice(end + 1, 0, `\t${text.trimStart()}`);
      return true;
    },
    settled: async () => {},
  };
  return { files, host, text: (path) => files.get(path).join('\n') };
}

{
  const n = notes({ 'Inbox.md': '- [ ] Existing', 'Work.md': ['- [ ] Report @schedule(2026-10-05 09:00)', '- [ ] Other'].join('\n') });
  const results = await applyCommands([
    { id: 'c1', kind: 'add', payload: { key: 'tg:1', title: 'New one', tags: [], plan: { date: '2026-10-06' } } },
    { id: 'c2', kind: 'status', payload: { key: 'tg:1', status: 'doing' } },
    { id: 'c3', kind: 'status', payload: { key: 'Work.md|Other|0', status: 'done' } },
    { id: 'c4', kind: 'remind', payload: { key: 'Work.md|Report|0', moment: { date: '2026-10-05', time: '08:00' } } },
    { id: 'c5', kind: 'plan', payload: { key: 'Work.md|Report|0', plan: null } },
    { id: 'c6', kind: 'status', payload: { key: 'Work.md|Gone|0', status: 'done' } },
    { id: 'c7', kind: 'delete', payload: { key: 'Inbox.md|Existing|0' } },
    { id: 'c8', kind: 'remind', payload: { key: 'Work.md|Report|0', moment: 'default' } },
  ], n.host);
  eq(results.map((r) => [r.id, r.key ?? null, r.error ?? null]), [
    ['c1', 'Inbox.md|New one|0', null],
    ['c2', null, null],
    ['c3', null, null],
    ['c4', null, null],
    ['c5', null, null],
    ['c6', null, 'the task is not in the notes any more'],
    ['c7', null, null],
    ['c8', null, null],
  ], 'each change is made and answered; one that cannot be says why');
  eq(n.text('Inbox.md'), '- [/] New one @schedule(2026-10-06)', 'the new task is in the inbox, and a later change finds it by the key Telegram gave it');
  eq(n.text('Work.md'), ['- [ ] Report', '- [x] Other'].join('\n'), 'ticked, planned off, reminder set and then given back to the setting');
}
{
  const n = notes({ 'Work.md': ['- [ ] Report @priority(low)', '- [ ] Plain ^tp-9', '- [ ] Report'].join('\n') });
  const results = await applyCommands([
    { id: 'e1', kind: 'edit', payload: { key: 'Work.md|Report|0', priority: 'highest', deadline: '2026-10-09', tags: ['Work Stuff', 'home'], repeat: '2w' } },
    { id: 'e2', kind: 'edit', payload: { key: 'Work.md|^tp-9|0', title: 'Renamed' } },
    { id: 'e3', kind: 'edit', payload: { key: 'Work.md|Report|1', title: 'Report two' } },
    { id: 'e4', kind: 'edit', payload: { key: 'Work.md|Report|0', priority: null, deadline: null, tags: [], repeat: null } },
    { id: 'e5', kind: 'edit', payload: { key: 'Work.md|Report two|0', priority: 'urgent' } },
    { id: 'e6', kind: 'edit', payload: { key: 'Work.md|Report two|0', repeat: 'often' } },
    { id: 'e7', kind: 'edit', payload: { key: 'Work.md|Report two|0', title: '  ' } },
  ], n.host);
  eq(results.map((r) => [r.id, r.key ?? null, r.from ?? null, r.error ?? null]), [
    ['e1', null, null, null],
    ['e2', null, null, null],
    ['e3', 'Work.md|Report two|0', 'Work.md|Report|1', null],
    ['e4', null, null, null],
    ['e5', null, null, 'unknown priority'],
    ['e6', null, null, 'unreadable repeat'],
    ['e7', null, null, 'no title'],
  ], 'an edit is made, a rename reports the new key, a bad value is refused with a reason');
  eq(n.text('Work.md'), ['- [ ] Report', '- [ ] Renamed ^tp-9', '- [ ] Report two'].join('\n'), 'the settings are written and then cleared again; a block ID keeps its place');
  const first = notes({ 'Work.md': '- [ ] Report @priority(low)' });
  await applyCommands([{ id: 'x', kind: 'edit', payload: { key: 'Work.md|Report|0', priority: 'highest', deadline: '2026-10-09', tags: ['Work Stuff', 'home'], repeat: '2w' } }], first.host);
  const read = parseBoardTasks('Work.md', first.text('Work.md'))[0];
  eq([read.text, read.priority, read.deadline, read.tags, read.repeat], ['Report', 'highest', '2026-10-09', ['work-stuff', 'home'], { every: 2, unit: 'week' }], 'all of it reads back from the line');
}
{
  const files = new Map([['Inbox.md', ['- [ ] Existing']], ['Daily/2026-10-12.md', ['# Tasks', '']]]);
  const all = () => [...files].flatMap(([path, lines]) => parseBoardTasks(path, lines.join('\n')));
  const host = {
    tasks: all,
    inboxPath: () => 'Inbox.md',
    appendLine: async (path, text) => (files.get(path).push(text), true),
    dayTarget: (day) => `Daily/${day}.md`,
    addTaskOnDay: async (day, text) => {
      const path = `Daily/${day}.md`;
      if (!files.has(path)) files.set(path, ['# Tasks', '']);
      files.get(path).push(text);
      return path;
    },
    setStatus: async () => {}, setRemind: async () => {}, setSchedule: async () => {}, setPriority: async () => {}, setDeadline: async () => {},
    setTags: async () => {}, setRepeat: async () => {}, setText: async () => {}, deleteTask: async () => {}, settled: async () => {},
  };
  const [dated, plain, later] = await applyCommands([
    { id: 'd1', kind: 'add', payload: { key: 'tg:1', day: '2026-10-12', title: 'Pay rent', tags: [], plan: { date: '2026-10-12' } } },
    { id: 'd2', kind: 'add', payload: { key: 'tg:2', title: 'No day given', tags: [] } },
    { id: 'd3', kind: 'status', payload: { key: 'tg:1', status: 'doing' } },
  ], host);
  eq([dated.key, files.get('Daily/2026-10-12.md').at(-1)], ['Daily/2026-10-12.md|Pay rent|0', '- [ ] Pay rent @schedule(2026-10-12)'], 'a task made for a day is written into that day’s note, and named by it');
  eq([plain.key, files.get('Inbox.md').at(-1)], ['Inbox.md|No day given|0', '- [ ] No day given'], 'one with no day (an older bot) still goes to the inbox');
  eq(later.error ?? null, null, 'and a later change finds the task by the key Telegram gave it');
  const [fresh] = await applyCommands([{ id: 'd4', kind: 'add', payload: { key: 'tg:4', day: '2026-11-01', title: 'Next month', tags: [] } }], host);
  eq([fresh.key, files.has('Daily/2026-11-01.md')], ['Daily/2026-11-01.md|Next month|0', true], 'a day with no note yet gets one');
  const started = [];
  await applyCommands([{ id: 'd6', kind: 'add', payload: { key: 'tg:6', day: '2026-10-12', title: 'Tracked', tags: [], plan: { date: '2026-10-12', start: '15:30' }, tracked: true } }], { ...host, trackedStart: (...args) => started.push(args) });
  eq([files.get('Daily/2026-10-12.md').at(-1), started], ['- [ ] Tracked @schedule(2026-10-12 15:30)', [['Daily/2026-10-12.md', '2026-10-12', '15:30']]], 'a start Telegram tracked is written, and named so that it is not announced as starting now');
  const [broken] = await applyCommands([{ id: 'd5', kind: 'add', payload: { key: 'tg:5', day: '2026-10-12', title: 'Nope', tags: [] } }], { ...host, addTaskOnDay: async () => null });
  eq(broken.error, "the day's note could not be written", 'a day’s note that cannot be written says so rather than falling back silently');
}
{
  // Subtasks go under their task.
  const n = notes({ 'Inbox.md': '- [ ] Existing', 'Work.md': ['- [ ] Study', '- [ ] Other'].join('\n') });
  const results = await applyCommands([
    { id: 's1', kind: 'add', payload: { key: 'tg:1', title: 'Read chapter 1', tags: [], parent: 'Work.md|Study|0', plan: { date: '2026-10-06', start: '09:00' } } },
    { id: 's2', kind: 'add', payload: { key: 'tg:2', title: 'Read chapter 2', tags: [], parent: 'Work.md|Study|0' } },
    { id: 's3', kind: 'add', payload: { key: 'tg:3', title: 'Plan the trip', tags: [] } },
    { id: 's4', kind: 'add', payload: { key: 'tg:4', title: 'Book flights', tags: [], parent: 'tg:3' } },
    { id: 's5', kind: 'add', payload: { key: 'tg:5', title: 'Parent is gone', tags: [], parent: 'Work.md|Missing|0' } },
    { id: 's6', kind: 'status', payload: { key: 'tg:2', status: 'done' } },
  ], n.host);
  eq(n.text('Work.md'), ['- [ ] Study', '\t- [ ] Read chapter 1 @schedule(2026-10-06 09:00)', '\t- [x] Read chapter 2', '- [ ] Other'].join('\n'), 'a subtask is written indented under its task, after the ones it already has');
  eq(n.text('Inbox.md'), ['- [ ] Existing', '- [ ] Plan the trip', '\t- [ ] Book flights'].join('\n'), 'a parent made earlier in the batch is found, but a missing parent does not misfile a subtask');
  eq(results.map((r) => [r.id, r.key ?? null, r.error ?? null]), [
    ['s1', 'Work.md|Read chapter 1|0', null],
    ['s2', 'Work.md|Read chapter 2|0', null],
    ['s3', 'Inbox.md|Plan the trip|0', null],
    ['s4', 'Inbox.md|Book flights|0', null],
    ['s5', null, 'the parent task is no longer in the notes'],
    ['s6', null, null],
  ], 'each is named by its note, and a later change finds a subtask by its Telegram key');
  const plain = notes({ 'Inbox.md': '- [ ] Existing' });
  const { insertChild, ...without } = plain.host;
  const [old] = await applyCommands([{ id: 'o1', kind: 'add', payload: { key: 'tg:1', title: 'Child', tags: [], parent: 'Inbox.md|Existing|0' } }], without);
  eq([old.error ?? null, plain.text('Inbox.md')], ['the parent task is no longer in the notes', '- [ ] Existing'], 'a host that cannot nest does not silently write a root task');
}
{
  const n = notes({ 'Work.md': '- [ ] Only' });
  const [result] = await applyCommands([{ id: 'a', kind: 'add', payload: { key: 'tg:1', title: 'No inbox', tags: [] } }], n.host);
  eq(result.error, 'no inbox note is set', 'with no inbox note a new task says so');
  const [bad] = await applyCommands([{ id: 'b', kind: 'remind', payload: { key: 'Work.md|Only|0', moment: { date: 'x' } } }], n.host);
  eq(bad.error, 'unreadable reminder', 'a reminder it cannot read is refused');
}

eq([syncEndpoint('https://abc.supabase.co'), syncEndpoint('https://abc.supabase.co/'), syncEndpoint('https://abc.supabase.co/functions/v1'), syncEndpoint('https://abc.supabase.co/functions/v1/sync'), syncEndpoint('abc'), syncEndpoint('')], [
  'https://abc.supabase.co/functions/v1/sync', 'https://abc.supabase.co/functions/v1/sync', 'https://abc.supabase.co/functions/v1/sync', 'https://abc.supabase.co/functions/v1/sync', null, null,
], 'the sync address is worked out from whatever is pasted');

// ── The whole round trip ───────────────────────────────────────────────────
{
  const { handleUpdate, handleSync, runTick, MemoryStore } = mod;
  const store = new MemoryStore();
  const sent = [];
  const tg = { send: async (chat, text, buttons) => void sent.push({ text, buttons }), edit: async () => {}, answer: async () => {}, setCommands: async () => {} };
  const clock = { now: new Date('2026-10-02T12:00:00Z') };
  const say = (text) => handleUpdate({ message: { chat: { id: 7, type: 'private' }, text, message_id: 1 } }, { store, tg, pairingCode: 'k', now: () => clock.now });
  await say('/start k');

  const n = notes({ 'Inbox.md': '- [ ] Existing', 'Work.md': '- [ ] Report @schedule(2026-10-03 11:00)' });
  const dropReply = { next: false };
  const settings = { enabled: true, url: 'https://abc.supabase.co', token: 'secret', intervalMinutes: 2 };
  const posts = [];
  const sync = new TelegramSync({
    settings: () => settings,
    tasks: () => n.host.tasks(),
    defaults: () => defaults,
    planning: () => ({ autoPlan: true, trackTime: false }),
    post: async (url, token, body) => {
      posts.push({ url, token, body });
      if (token !== 'secret') return { status: 403, json: { ok: false } };
      const reply = await handleSync(body, { store, tg, now: () => clock.now });
      if (dropReply.next && body.acks?.length) {
        dropReply.next = false;
        throw new Error('network down');
      }
      return { status: 200, json: JSON.parse(JSON.stringify(reply)) };
    },
    apply: n.host,
    save: async () => {},
    report: () => {},
    registerInterval: () => {},
    now: () => clock.now.getTime(),
  });

  let outcome = await sync.syncNow();
  eq([outcome.ok, outcome.applied], [true, 0], 'a first sync reports the notes');
  eq(posts[0].body.tags, [], 'the tags the notes know go up with it (none yet here)');
  eq(posts[0].url, 'https://abc.supabase.co/functions/v1/sync', 'to the sync function');
  eq([posts[0].body.planning, store.owner.auto_plan ?? true, store.owner.track_time ?? false], [{ autoPlan: true, trackTime: false }, true, false], 'and the planning settings, for tasks made in Telegram');
  eq(store.tasks.map((t) => t.title).sort(), ['Existing', 'Report'], 'and the bot knows the open tasks');
  eq(store.tasks.find((t) => t.title === 'Report').remind_at, local(2026, 10, 3, 10, 50), 'with a reminder ten minutes before the plan');

  await say('Call the vet tomorrow at 10 #health');
  await say('/done 2');
  outcome = await sync.syncNow();
  eq([outcome.ok, outcome.applied, outcome.errors], [true, 2, 0], 'what was asked for in Telegram is made in the notes');
  eq(n.text('Inbox.md'), ['- [ ] Existing', '- [ ] Call the vet @schedule(2026-10-03 10:00) @tag(health)'].join('\n'), 'the new task is in the inbox, planned and tagged');
  eq(n.text('Work.md'), '- [x] Report @schedule(2026-10-03 11:00)', 'the ticked one is ticked');
  const vet = store.tasks.find((t) => t.title === 'Call the vet');
  eq([vet.key, vet.pending, vet.n], ['Inbox.md|Call the vet|0', false, 3], 'the bot has the new task under its note’s key, and its number did not change');
  eq((await store.pendingCommands()).length, 0, 'nothing is left waiting');
  eq(store.tasks.find((t) => t.title === 'Report').status, 'done', 'completed task stays available for calendar history');
  eq((await store.openTasks()).some(t=>t.title==='Report'),false,'bot open lists exclude completed history');
  eq(posts[0].body.snapshotScope,'all','plugin opts into authoritative all-status protocol');

  // A title changed in Telegram renames the task in the notes; the bot keeps its number.
  await handleUpdate({ message: { chat: { id: 7, type: 'private' }, text: 'Existing renamed', message_id: 2, reply_to_message: { text: '✏️ عنوان تازه برای #۱\n«Existing»' } } }, { store, tg, pairingCode: 'k', now: () => clock.now });
  outcome = await sync.syncNow();
  eq(n.text('Inbox.md').split('\n')[0], '- [ ] Existing renamed', 'a new title is written into the note');
  const renamed = store.tasks.find((t) => t.title === 'Existing renamed');
  eq([renamed.n, renamed.key], [1, 'Inbox.md|Existing renamed|0'], 'the task keeps its number and takes its new key');
  eq((await store.pendingCommands()).length, 0, 'and nothing is left waiting');

  // The confirmation is lost on the way back: the changes are not made twice.
  await say('another one');
  await say('/remind 1 tomorrow 8');
  dropReply.next = true;
  outcome = await sync.syncNow();
  eq(outcome.ok, false, 'a sync that fails on the way back says so');
  eq(n.text('Inbox.md').split('\n').filter((l) => l.includes('another one')).length, 1, 'but the change was made once');
  eq(settings.unconfirmed.length > 0, true, 'and is remembered as not yet confirmed');
  outcome = await sync.syncNow();
  eq(outcome.ok, true, 'the next sync gets through');
  eq(n.text('Inbox.md').split('\n').filter((l) => l.includes('another one')).length, 1, 'without making it again');
  eq(n.text('Inbox.md').includes('@remind(2026-10-03 08:00)'), true, 'the reminder was written once');
  eq([settings.unconfirmed.length, (await store.pendingCommands()).length], [0, 0], 'and now everything is confirmed');

  // A subtask made in Telegram is written under its task, in that task's note.
  await say('Plan the trip');
  await handleUpdate({ callback_query: { id: 'cb', data: 'sb:5', message: { chat: { id: 7 }, message_id: 9 } } }, { store, tg, pairingCode: 'k', now: () => clock.now });
  eq(sent.at(-1).text.startsWith('🧩 زیرتسک · شناسه #۵\n«Plan the trip»'), true, 'the card’s button asks for the subtask’s title');
  await handleUpdate({ message: { chat: { id: 7, type: 'private' }, text: 'Book flights', message_id: 3, reply_to_message: { text: sent.at(-1).text } } }, { store, tg, pairingCode: 'k', now: () => clock.now });
  const waiting = await store.pendingCommands();
  eq([waiting.at(-1).payload.parent, store.tasks.find((t) => t.title === 'Book flights').parent_key], [waiting[0].payload.key, waiting[0].payload.key], 'the subtask is queued under its task, and shown under it at once');
  outcome = await sync.syncNow();
  eq(n.text('Inbox.md').split('\n').slice(-2), ['- [ ] Plan the trip @schedule(2026-10-02)', '\t- [ ] Book flights @schedule(2026-10-02)'], 'in the note it is indented under its task (both planned for the day they were made)');
  const trip = store.tasks.find((t) => t.title === 'Plan the trip');
  const flights = store.tasks.find((t) => t.title === 'Book flights');
  eq([flights.key, flights.parent_key, trip.key, [trip.subs_done, trip.subs_total]], ['Inbox.md|Book flights|0', 'Inbox.md|Plan the trip|0', 'Inbox.md|Plan the trip|0', [0, 1]], 'and after the sync the bot has both under their note keys, the count from the notes');

  // A wrong token.
  settings.token = 'wrong';
  outcome = await sync.syncNow();
  eq([outcome.ok, outcome.message], [false, 'The sync token is not right.'], 'a wrong token is said so');
  eq(settings.lastError, 'The sync token is not right.', 'and kept for the settings screen');
}

// ── Edits reach the bot when typing pauses ────────────────────────────────
{
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const n = notes({ 'Inbox.md': '- [ ] One' });
  const posts = [];
  let slow = 0;
  const settings = { enabled: true, url: 'https://abc.supabase.co', token: 'secret', intervalMinutes: 60, quietSeconds: 0.12 };
  const sync = new TelegramSync({
    settings: () => settings,
    tasks: () => n.host.tasks(),
    defaults: () => defaults,
    post: async (url, token, body) => {
      posts.push(body);
      if (slow) await sleep(slow);
      return { status: 200, json: { ok: true, commands: [] } };
    },
    apply: n.host,
    save: async () => {},
    report: () => {},
    registerInterval: () => {},
    now: () => Date.now(),
  });
  sync.start();
  sync.stop();
  eq(posts.length, 0, 'a stopped sync sends nothing');
  sync.start();
  // Typing: a change every 50 ms keeps the sync waiting.
  for (let i = 0; i < 4; i++) {
    n.files.get('Inbox.md').push(`- [ ] Typed ${i}`);
    sync.tasksChanged();
    await sleep(50);
  }
  eq(posts.length, 0, 'while the notes keep changing nothing is sent');
  await sleep(220);
  eq([posts.length, posts[0].snapshot.length], [1, 5], 'once they have been quiet for the set time, all of it goes in one sync');

  // An edit while a sync is running is not lost.
  slow = 150;
  n.files.get('Inbox.md').push('- [ ] Two');
  sync.tasksChanged();
  await sleep(220);
  n.files.get('Inbox.md').push('- [ ] Three');
  sync.tasksChanged();
  await sleep(40);
  eq(posts.length, 2, 'the second sync is under way');
  slow = 0;
  await sleep(500);
  eq([posts.length, posts.at(-1).snapshot.length], [3, 7], 'and a change made meanwhile is sent right after it, not at the next tick');
  sync.stop();
  sync.tasksChanged();
  await sleep(200);
  eq(posts.length, 3, 'and once stopped, a change sends nothing');
}

// ── Changing the target folder (including an empty folder) ──────────────────
{
  const { handleSync, MemoryStore, isWithinTargetFolder } = mod;
  eq(isWithinTargetFolder('Work/Day.md', 'Work'), true, 'the folder itself is included');
  eq(isWithinTargetFolder('Work/Sub/Day.md', ' /Work/ '), true, 'nested notes and normalized folder paths are included');
  eq(isWithinTargetFolder('Work-old/Day.md', 'Work'), false, 'a sibling with the same prefix is not included');
  eq(isWithinTargetFolder('Daily/Day.md', 'Work'), false, 'daily notes do not bypass an explicit target folder');
  eq(isWithinTargetFolder('Daily/Day.md', ''), true, 'no restriction still means the entire vault');
  const n = notes({ 'Old/Day.md': '- [ ] Old task', 'New/Day.md': '- [ ] New task', 'New-old/Day.md': '- [ ] Prefix sibling', 'Daily/Day.md': '- [ ] Daily task' });
  const store = new MemoryStore();
  let folder = 'Old';
  const posts = [];
  const settings = { enabled: true, url: 'https://one.supabase.co', token: 'secret', intervalMinutes: 60 };
  const scoped = () => n.host.tasks().filter((t) => isWithinTargetFolder(t.filePath, folder));
  let pause = null;
  const sync = new TelegramSync({
    settings: () => settings, scope: () => folder, tasks: scoped,
    defaults: () => defaults, apply: { ...n.host, tasks: scoped },
    post: async (_url, _token, body) => {
      posts.push(body);
      const reply = await handleSync(body, { store, now: () => new Date('2026-10-27T12:00:00Z') });
      if (pause) await pause;
      return { status: 200, json: reply };
    },
    save: async () => {}, report: () => {}, registerInterval: () => {}, now: () => Date.now(),
  });
  await sync.syncNow();
  eq(store.tasks.map((t) => t.title), ['Old task'], 'the first folder reaches the real server sync logic');
  await sync.syncNow();
  eq(posts.at(-1).snapshot, undefined, 'an unchanged upload can still be skipped');
  folder = 'New';
  await sync.syncNow();
  eq(store.tasks.map((t) => t.title), ['New task'], 'switching folders replaces stale server tasks, without daily notes or prefix siblings');
  eq(n.text('Old/Day.md'), '- [ ] Old task', 'removing a task from the bot does not delete its note');
  folder = 'Empty';
  await sync.syncNow();
  eq([posts.at(-1).snapshot, store.tasks], [[], []], 'an explicitly empty folder clears the server snapshot');
  folder = 'Another empty';
  await sync.syncNow();
  eq(posts.at(-1).snapshot, [], 'a different empty scope still forces a complete snapshot');
  settings.url = 'https://two.supabase.co';
  await sync.syncNow();
  eq(posts.at(-1).snapshot, [], 'a different project gets a full snapshot even when tasks are identical');
  folder = '';
  await sync.syncNow();
  eq(store.tasks.length, 4, 'removing the restriction uploads the whole vault');

  // A response for an old scope must not execute its queued commands in a new one.
  folder = 'Old';
  await store.addCommand('status', { key: 'Old/Day.md|Old task|0', status: 'done' });
  let release;
  pause = new Promise((resolve) => { release = resolve; });
  const running = sync.syncNow();
  while (posts.at(-1).snapshot?.[0]?.title !== 'Old task') await new Promise((r) => setTimeout(r, 0));
  folder = 'New';
  pause = null;
  release();
  const outcome = await running;
  eq(outcome.ok, false, 'a reply for a previous folder is not reported as synchronized');
  eq(n.text('Old/Day.md'), '- [ ] Old task', 'a late reply cannot change the previous folder’s notes');
  eq((await store.pendingCommands()).length, 1, 'skipped commands are not falsely acknowledged');
  await sync.syncNow();
  eq(store.tasks.map((t) => t.title), ['New task'], 'the following sync settles the current folder');
}

// ── A Telegram task cannot be silently written outside the selected scope ───
{
  const n = notes({ 'Inbox.md': '', 'Work/Inbox.md': '' });
  const restricted = { ...n.host, canWritePath: (path) => path.startsWith('Work/') };
  const [inbox] = await applyCommands([{ id: 'scope-inbox', kind: 'add', payload: { key: 'tg:outside', title: 'Keep me' } }], restricted);
  eq(inbox.error, 'the inbox note is outside the target folder; update the inbox setting', 'an out-of-scope inbox is rejected with an actionable reason');
  eq(n.text('Inbox.md'), '', 'the rejected inbox write does not touch the note');
  let written = false;
  const [daily] = await applyCommands([{ id: 'scope-day', kind: 'add', payload: { key: 'tg:day', title: 'Daily', day: '2026-10-27' } }], {
    ...restricted, dayTarget: () => 'Daily/2026-10-27.md', addTaskOnDay: async () => { written = true; return 'Daily/2026-10-27.md'; },
  });
  eq(daily.error, 'the daily note is outside the target folder; update Calendar settings', 'an out-of-scope daily target is rejected rather than silently disappearing after sync');
  eq(written, false, 'no out-of-scope daily note was created');
  const [inside] = await applyCommands([{ id: 'scope-ok', kind: 'add', payload: { key: 'tg:inside', title: 'In scope' } }], { ...restricted, inboxPath: () => 'Work/Inbox.md' });
  eq([inside.error ?? null, n.text('Work/Inbox.md')], [null, '\n- [ ] In scope'], 'an in-scope inbox continues to work');
}

console.log(`TELEGRAM_SYNC_OK (${checked} checks)`);
