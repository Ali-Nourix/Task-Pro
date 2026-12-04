/** Small browser-only Obsidian facade for import-modal UI regression tests. */
type Info = { cls?: string; text?: string; type?: string };
const proto = HTMLElement.prototype as any;
proto.createEl = function (tag: string, info: Info = {}) {
  const el = document.createElement(tag);
  if (info.cls) el.className = info.cls;
  if (info.text !== undefined) el.textContent = info.text;
  if (info.type) (el as HTMLInputElement).type = info.type;
  this.append(el); return el;
};
proto.createDiv = function (info: Info) { return this.createEl('div', info); };
proto.createSpan = function (info: Info) { return this.createEl('span', info); };
proto.empty = function () { this.replaceChildren(); };
proto.addClass = function (cls: string) { this.classList.add(cls); };
proto.removeClass = function (cls: string) { this.classList.remove(cls); };
proto.setText = function (text: string) { this.textContent = text; };
export class App {}
export class Modal {
  modalEl: HTMLElement; contentEl: HTMLElement;
  constructor(public app: any) {
    this.modalEl = document.querySelector('.modal')!;
    this.contentEl = document.querySelector('.modal-content')!;
  }
  close() { this.onClose(); }
  onClose() {}
}
export class Setting {
  el: HTMLElement; name: HTMLElement; control: HTMLElement;
  constructor(container: HTMLElement) {
    this.el = (container as any).createDiv({ cls: 'setting-item' });
    const info = (this.el as any).createDiv({ cls: 'setting-item-info' });
    this.name = (info as any).createDiv({ cls: 'setting-item-name' });
    this.control = (this.el as any).createDiv({ cls: 'setting-item-control' });
  }
  setName(name: string) { this.name.textContent = name; return this; }
  addToggle(fn: (component: any) => void) {
    const input = (this.control as any).createEl('input', { type: 'checkbox', cls: 'toggle' }) as HTMLInputElement;
    input.setAttribute('aria-label', this.name.textContent || '');
    const component = { setValue(value: boolean) { input.checked = value; return component; }, onChange(cb: (value: boolean) => void) { input.addEventListener('change', () => cb(input.checked)); return component; } };
    fn(component); return this;
  }
  addText(fn: (component: any) => void) {
    const input = (this.control as any).createEl('input', { type: 'text' }) as HTMLInputElement;
    input.setAttribute('aria-label', this.name.textContent || '');
    const component = { inputEl: input, setPlaceholder(value: string) { input.placeholder = value; return component; }, setValue(value: string) { input.value = value; return component; }, onChange(cb: (value: string) => void) { input.addEventListener('input', () => cb(input.value)); return component; } };
    fn(component); return this;
  }
  addButton(fn: (component: any) => void) {
    const button = (this.control as any).createEl('button') as HTMLButtonElement;
    const component = { setButtonText(value: string) { button.textContent = value; return component; }, setTooltip(value: string) { button.title = value; return component; }, onClick(cb: () => void) { button.addEventListener('click', cb); return component; } };
    fn(component); return this;
  }
}
