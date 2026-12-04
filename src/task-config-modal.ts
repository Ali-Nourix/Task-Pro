// ── task-config-modal.ts ──────────────────────────────────────────────────
// Modal for configuring task details before insertion
// ─────────────────────────────────────────────────────────────────────────────

import { App, Modal, Setting, Editor } from 'obsidian';
import { ParsedTask, GlobalInternalTask } from './types';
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
}

export class TaskConfigModal extends Modal {
  private deadline: string = '';
  private linked: boolean = true;
  private options: TaskConfigOptions;
  private selectedSubtasks: Set<string>;

  constructor(app: App, options: TaskConfigOptions) {
    super(app);
    this.options = options;
    this.selectedSubtasks = new Set(allSubtaskPaths(options.task));

    if ('deadline' in options.task && options.task.deadline) {
      this.deadline = options.task.deadline;
    }
  }

  onOpen() {
    const { contentEl, modalEl } = this;
    contentEl.empty();
    modalEl.addClass('taskpro-config-modal');

    contentEl.createEl('h2', { text: 'Configure Task', cls: 'taskpro-config-modal__title' });

    const preview = contentEl.createDiv({ cls: 'taskpro-config-modal__preview' });
    preview.createEl('span', { text: 'Task', cls: 'taskpro-config-modal__preview-label' });
    preview.createEl('span', { text: this.getTaskDisplayText(), cls: 'taskpro-config-modal__preview-text' });

    if (this.options.task.subtasks?.length) {
      const section = contentEl.createDiv({ cls: 'taskpro-import-subtasks' });
      section.createEl('h3', { text: 'Subtasks to import' });
      section.createEl('p', { text: 'Choose which subtasks to include under the main task.' });
      const controls = section.createDiv({ cls: 'taskpro-import-subtasks__controls' });
      const list = section.createDiv({ cls: 'taskpro-import-subtasks__list' });
      list.style.maxHeight = '240px';
      list.style.overflowY = 'auto';
      const inputs = new Map<string, HTMLInputElement>();
      const refresh = () => inputs.forEach((input, path) => { input.checked = this.selectedSubtasks.has(path); });
      controls.createEl('button', { text: 'Select all' }).addEventListener('click', () => {
        this.selectedSubtasks = new Set(allSubtaskPaths(this.options.task));
        refresh();
      });
      controls.createEl('button', { text: 'Clear all' }).addEventListener('click', () => {
        this.selectedSubtasks.clear();
        refresh();
      });
      const render = (task: ParsedTask | GlobalInternalTask, parent: string, container: HTMLElement) => {
        task.subtasks?.forEach((child, index) => {
          const path = childPath(parent, index);
          const row = container.createDiv({ cls: 'taskpro-import-subtasks__row' });
          const label = row.createEl('label');
          label.style.display = 'flex';
          label.style.gap = '8px';
          label.style.paddingBlock = '4px';
          const input = label.createEl('input', { type: 'checkbox' });
          input.checked = this.selectedSubtasks.has(path);
          inputs.set(path, input);
          label.createSpan({ text: child.content });
          input.addEventListener('change', () => {
            setSubtaskSelected(this.selectedSubtasks, path, input.checked);
            refresh();
          });
          if (child.subtasks?.length) {
            const children = row.createDiv({ cls: 'taskpro-import-subtasks__children' });
            children.style.marginInlineStart = '22px';
            render(child, path, children);
          }
        });
      };
      render(this.options.task, '', list);
    }

    if (this.options.allowLinkToggle && !this.options.isGlobal) {
      new Setting(contentEl)
        .setName('Sync with source')
        .setDesc('Keep this task synced with the source note')
        .addToggle((toggle) =>
          toggle.setValue(this.linked).onChange((value) => {
            this.linked = value;
          })
        );
    }

    // Deadline setting with Calendar plugin integration
    new Setting(contentEl)
      .setName('Deadline (optional)')
      .setDesc('Click the calendar button to pick a date, or leave empty')
      .addButton((button) => {
        button
          .setButtonText('📅')
          .setTooltip('Open calendar picker')
          .onClick(async () => {
            // Try to use Calendar plugin
            if (isCalendarPluginAvailable(this.app)) {
              try {
                const selectedDate = await pickDateWithCalendar(this.app, {
                  calendarSystem: this.options.calendarSystem || 'gregorian',
                  initialDate: this.deadline,
                  title: 'Select Deadline',
                });

                if (selectedDate) {
                  this.deadline = selectedDate;
                  // Update the text input if it exists
                  const dateInput = contentEl.querySelector('.taskpro-config-modal__date-input') as HTMLInputElement;
                  if (dateInput) {
                    dateInput.value = selectedDate;
                  }
                }
              } catch (error) {
                console.warn("TaskPro: Calendar plugin failed:");
              }
            }
          });
      })
      .addText((text) => {
        // Use date input as fallback or when Calendar plugin is not available
        if (isCalendarPluginAvailable(this.app)) {
          text.setPlaceholder('YYYY-MM-DD or use calendar button');
          text.setValue(this.deadline);
          text.inputEl.classList.add('taskpro-config-modal__date-input');
          text.onChange((value) => {
            this.deadline = value.trim();
          });
        } else {
          text.inputEl.type = 'date';
          text.setValue(this.deadline);
          text.inputEl.classList.add('taskpro-config-modal__date-input');
          text.onChange((value) => {
            this.deadline = value.trim();
          });
        }
      });

    const footer = contentEl.createDiv({ cls: 'taskpro-config-modal__footer' });
    footer.createEl('button', { text: 'Cancel', cls: 'taskpro-panel__btn taskpro-panel__btn--secondary' }).addEventListener('click', () => this.close());
    footer
      .createEl('button', { text: 'Insert Task', cls: 'taskpro-panel__btn taskpro-panel__btn--primary mod-cta' })
      .addEventListener('click', () => {
        this.options.onImport({
          deadline: this.deadline || undefined,
          linked: this.linked,
          selectedSubtaskPaths: [...this.selectedSubtasks],
        });
        this.close();
      });
  }

  private getTaskDisplayText(): string {
    const task = this.options.task;
    if ('lineNumber' in task) {
      return (task as ParsedTask).content;
    }
    return (task as GlobalInternalTask).content;
  }

  onClose() {
    const { contentEl, modalEl } = this;
    contentEl.empty();
    modalEl.removeClass('taskpro-config-modal');
  }
}
