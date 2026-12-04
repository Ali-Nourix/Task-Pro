/** Selecting a reference task preserves its hierarchy and imports only checked branches. */
import * as esbuild from 'esbuild';
import assert from 'node:assert/strict';
const build = await esbuild.build({
  stdin: { contents: `export * from './src/import-selection'; export { parseTasksWithHierarchy, taskToMarkdown } from './src/task-parser'; export { TaskImportModal } from './src/import-modal';`, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', write: false,
  plugins: [{ name: 'obsidian', setup(b) {
    b.onResolve({ filter: /^obsidian$/ }, () => ({ path: 'obsidian', namespace: 'mock' }));
    b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: `export class FuzzySuggestModal { constructor(app) { this.app = app; } } export class Modal {} export class Setting {} export class Notice {} export class App {} export class TFile {} export const Platform = {};`, loader: 'js' }));
  }}],
});
const m = await import('data:text/javascript;base64,' + Buffer.from(build.outputFiles[0].text).toString('base64'));
const content = '- [ ] Parent ^parent\n  - [ ] Same ^a\n    - [x] Nested ^nested\n  - [/] Same ^b\n    - [ ] Unselected ^c';
const [root] = m.parseTasksWithHierarchy(content);
assert.deepEqual(m.allSubtaskPaths(root), ['0', '0.0', '1', '1.0']);
const selection = new Set(m.allSubtaskPaths(root));
m.setSubtaskSelected(selection, '0', false);
assert.deepEqual([...selection], ['1', '1.0']);
m.setSubtaskSelected(selection, '0.0', true);
assert.equal(selection.has('0'), true, 'choosing a nested item chooses its ancestor');
m.setSubtaskSelected(selection, '1', false);
const filtered = m.selectedTaskTree(root, selection);
assert.equal(m.taskToMarkdown(filtered), '- [ ] Parent\n  - [ ] Same\n    - [x] Nested\n');
assert.equal(root.subtasks.length, 2, 'filter never mutates source task');
assert.equal(m.taskToMarkdown(m.selectedTaskTree(root, new Set())), '- [ ] Parent\n');

const source = { path: 'Source.md' }, dest = { path: 'Dest.md' };
const app = { vault: { getFileByPath: p => p === source.path ? source : null, read: async () => content }, workspace: { getActiveFile: () => dest } };
let inserted = '', mappings = [], saved = [], stored = [], lookup = [];
const editor = { getCursor: () => ({ line: 0, ch: 0 }), replaceRange: text => { inserted = text; } };
const modal = new m.TaskImportModal(app, editor, source.path, [], 'gregorian', map => mappings.push(map), (path, id) => { lookup.push(id); return id === 'nested' ? { enabled: true, current: 1, total: 2 } : undefined; }, async (path, id, progress) => saved.push({ path, id, progress }), (...args) => stored.push(args));
await modal.handleImport({ linked: true, selectedSubtaskPaths: ['0', '0.0'] }, { task: root, isGlobal: false, sourceFile: source.path });
assert.equal(inserted, '- [ ] Parent\n  - [ ] Same\n    - [x] Nested\n');
assert.deepEqual(mappings.map(x => x.sourceBlockId), ['parent', 'a', 'nested']);
assert.equal(stored.length, 3);
assert.deepEqual(lookup, ['parent', 'a', 'nested']);
assert.equal(saved.length, 1);
assert.equal(root.subtasks.length, 2);
assert.equal(root.subtasks[1].blockId, 'b');

mappings = []; stored = []; saved = [];
await modal.handleImport({ linked: false, selectedSubtaskPaths: [] }, { task: root, isGlobal: false, sourceFile: source.path });
assert.equal(inserted, '- [ ] Parent\n');
assert.equal(mappings.length, 1);
assert.equal(mappings[0].linked, false);
const global = { content: 'Global', status: '[ ]', subtasks: [{ content: 'Child', status: '[x]', subtasks: [{ content: 'Grandchild', status: '[ ]' }] }, { content: 'Other', status: '[ ]' }] };
await modal.handleImport({ linked: false, selectedSubtaskPaths: ['0', '0.0'] }, { task: global, isGlobal: true });
assert.equal(inserted, '- [ ] Global\n  - [x] Child\n    - [ ] Grandchild\n');
console.log('Import selection tests passed');
