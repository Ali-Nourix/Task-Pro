import { TaskConfigModal } from '../../src/task-config-modal';
const tasks = [
  { content: 'انجام کارهای بسته‌بندی', subtasks: [
    { content: 'درست کردن بسته‌بندی پروژه سه', subtasks: [] },
    { content: 'اصلاح بسته‌بندی پروژه یک و دو', subtasks: [] },
  ] },
  { content: 'تایپوگرافی', subtasks: [
    { content: 'درست کردن پوستر عباس کیارستمی', subtasks: [] },
  ] },
];
(globalThis as any).mountImport = (language: 'fa' | 'en', calendar = false, noChildren = false) => {
  const app = calendar ? { plugins: { plugins: { 'persian-ultimate-calendar': { api: { pickDate: async () => ({ iso: '2026-12-15' }) } } } } } : {};
  const modal = new TaskConfigModal(app as any, {
    task: { content: 'دانشگاه — پروژه طراحی و آماده‌سازی', status: '[ ]', lineNumber: 0, subtasks: noChildren ? [] : tasks } as any,
    isGlobal: false, editor: {} as any, allowLinkToggle: true, language,
    onImport: config => { (globalThis as any).importedConfig = config; },
  });
  modal.onOpen();
};
