// Configuration shown after choosing a task from the reference note.
import { App, Modal, Setting, Editor } from 'obsidian';
import { ParsedTask, GlobalInternalTask, Language } from './types';
import { pickDateWithCalendar, isCalendarPluginAvailable } from './calendar-integration';
import { allSubtaskPaths, childPath, setSubtaskSelected } from './import-selection';

interface TaskConfigOptions {
  task: ParsedTask | GlobalInternalTask;
  isGlobal: boolean;
  sourceFile?: string;
  editor: Editor;
  onImport: (config: { deadline?: string; linked: boolean; selectedSubtaskPaths: string[] }) => void;
  allowLinkToggle?: boolean;
  calendarSystem?: 'gregorian' | 'jalali';
  language?: Language;
}

export class TaskConfigModal extends Modal {
  private deadline = '';
  private linked = true;
  private selectedSubtasks: Set<string>;

  constructor(app: App, private options: TaskConfigOptions) {
    super(app);
    this.selectedSubtasks = new Set(allSubtaskPaths(options.task));
    if (options.task.deadline) this.deadline = options.task.deadline;
  }

  onOpen() {
    const { contentEl, modalEl } = this;
    const fa = this.options.language === 'fa';
    const text = fa ? {
      title: 'انتقال تسک', main: 'تسک اصلی', subtasks: 'زیرتسک‌ها',
      all: 'انتخاب همه', none: 'حذف انتخاب‌ها', selected: (n: number, total: number) => `${n.toLocaleString('fa-IR')} از ${total.toLocaleString('fa-IR')} انتخاب شده`,
      sync: 'همگام‌سازی با نوت مبدأ', more: 'تنظیمات بیشتر', deadline: 'مهلت انجام',
      calendar: 'انتخاب تاریخ', cancel: 'انصراف', insert: 'انتقال تسک',
    } : {
      title: 'Import task', main: 'Main task', subtasks: 'Subtasks',
      all: 'Select all', none: 'Clear', selected: (n: number, total: number) => `${n} of ${total} selected`,
      sync: 'Sync with source note', more: 'More options', deadline: 'Deadline',
      calendar: 'Choose date', cancel: 'Cancel', insert: 'Import task',
    };
    contentEl.empty();
    modalEl.addClass('taskpro-config-modal');
    const root = contentEl.createDiv({ cls: 'taskpro-import-dialog' });
    root.setAttribute('dir', fa ? 'rtl' : 'ltr');

    root.createEl('h2', { text: text.title, cls: 'taskpro-import-dialog__title' });
    const main = root.createDiv({ cls: 'taskpro-import-dialog__main' });
    main.createDiv({ text: text.main, cls: 'taskpro-import-dialog__eyebrow' });
    const name = main.createDiv({ text: this.options.task.content, cls: 'taskpro-import-dialog__task-name' });
    name.setAttribute('dir', 'auto');

    const paths = allSubtaskPaths(this.options.task);
    if (paths.length) {
      const section = root.createDiv({ cls: 'taskpro-import-dialog__section' });
      const heading = section.createDiv({ cls: 'taskpro-import-dialog__section-heading' });
      heading.createEl('h3', { text: text.subtasks });
      const count = heading.createSpan({ cls: 'taskpro-import-dialog__count' });
      count.setAttribute('aria-live', 'polite');
      const actions = section.createDiv({ cls: 'taskpro-import-dialog__actions' });
      const selectAll = actions.createEl('button', { text: text.all, cls: 'taskpro-import-dialog__text-button' });
      const clear = actions.createEl('button', { text: text.none, cls: 'taskpro-import-dialog__text-button' });
      const list = section.createDiv({ cls: 'taskpro-import-dialog__list' });
      const inputs = new Map<string, HTMLInputElement>();
      const refresh = () => {
        inputs.forEach((input, path) => { input.checked = this.selectedSubtasks.has(path); });
        count.setText(text.selected(this.selectedSubtasks.size, paths.length));
        selectAll.disabled = this.selectedSubtasks.size === paths.length;
        clear.disabled = this.selectedSubtasks.size === 0;
      };
      selectAll.addEventListener('click', () => { this.selectedSubtasks = new Set(paths); refresh(); });
      clear.addEventListener('click', () => { this.selectedSubtasks.clear(); refresh(); });
      const render = (task: ParsedTask | GlobalInternalTask, parent: string, container: HTMLElement) => {
        task.subtasks?.forEach((child, index) => {
          const path = childPath(parent, index);
          const row = container.createDiv({ cls: 'taskpro-import-dialog__branch' });
          const label = row.createEl('label', { cls: 'taskpro-import-dialog__item' });
          const input = label.createEl('input', { type: 'checkbox' });
          inputs.set(path, input);
          const childName = label.createSpan({ text: child.content, cls: 'taskpro-import-dialog__item-name' });
          childName.setAttribute('dir', 'auto');
          input.addEventListener('change', () => { setSubtaskSelected(this.selectedSubtasks, path, input.checked); refresh(); });
          if (child.subtasks?.length) render(child, path, row.createDiv({ cls: 'taskpro-import-dialog__children' }));
        });
      };
      render(this.options.task, '', list);
      refresh();
    }

    if (this.options.allowLinkToggle && !this.options.isGlobal) {
      const sync = root.createDiv({ cls: 'taskpro-import-dialog__sync' });
      new Setting(sync).setName(text.sync).addToggle(toggle =>
        toggle.setValue(this.linked).onChange(value => { this.linked = value; })
      );
    }

    const details = root.createEl('details', { cls: 'taskpro-import-dialog__more' });
    if (this.deadline) details.open = true;
    details.createEl('summary', { text: text.more });
    const deadline = new Setting(details).setName(text.deadline);
    if (isCalendarPluginAvailable(this.app)) {
      deadline.addButton(button => button.setButtonText('📅').setTooltip(text.calendar).onClick(async () => {
        try {
          const value = await pickDateWithCalendar(this.app, {
            calendarSystem: this.options.calendarSystem || 'gregorian', initialDate: this.deadline, title: text.calendar,
          });
          if (value) {
            this.deadline = value;
            const input = details.querySelector('.taskpro-import-dialog__date') as HTMLInputElement | null;
            if (input) input.value = value;
          }
        } catch { console.warn('TaskPro: Calendar plugin failed'); }
      }));
    }
    deadline.addText(input => {
      if (isCalendarPluginAvailable(this.app)) input.setPlaceholder('YYYY-MM-DD');
      else input.inputEl.type = 'date';
      input.setValue(this.deadline);
      input.inputEl.classList.add('taskpro-import-dialog__date');
      input.onChange(value => { this.deadline = value.trim(); });
    });

    const footer = root.createDiv({ cls: 'taskpro-import-dialog__footer' });
    footer.createEl('button', { text: text.cancel, cls: 'taskpro-import-dialog__cancel' }).addEventListener('click', () => this.close());
    footer.createEl('button', { text: text.insert, cls: 'mod-cta taskpro-import-dialog__submit' }).addEventListener('click', () => {
      this.options.onImport({ deadline: this.deadline || undefined, linked: this.linked, selectedSubtaskPaths: [...this.selectedSubtasks] });
      this.close();
    });
  }

  onClose() {
    this.contentEl.empty();
    this.modalEl.removeClass('taskpro-config-modal');
  }
}
