import { site } from 'virtual:cbfix-content';
import { h, uid } from '../dom.ts';

/** Drag-and-drop area with a file picker; also listens for pasted images anywhere on the page. */
export function createDropzone(
  onFile: (file: Blob, name: string) => void,
  onPasteEmpty: () => void,
  onExample: () => void,
): HTMLElement {
  const inputId = uid('file');
  const input = h('input', {
    type: 'file',
    id: inputId,
    class: 'visually-hidden',
    accept:
      '.svg,.png,.jpg,.jpeg,.tif,.tiff,.webp,.pdf,image/svg+xml,image/png,image/jpeg,image/tiff,image/webp,application/pdf',
  });
  input.addEventListener('change', () => {
    const f = input.files?.[0];
    if (f) onFile(f, f.name);
    input.value = '';
  });
  const button = h('label', { for: inputId, class: 'btn' }, site.dropzone.button);
  const zone = h(
    'div',
    { class: 'dropzone' },
    h('p', {}, h('strong', {}, site.dropzone.prompt)),
    h('p', {}, button, input),
    h('p', { class: 'hint' }, site.dropzone.pasteHint),
    h('p', { class: 'hint' }, site.dropzone.formats),
    h(
      'p',
      {},
      h(
        'button',
        { type: 'button', class: 'btn secondary', onclick: () => onExample() },
        site.dropzone.tryExample,
      ),
    ),
  );
  // Keyboard users reach the picker through the label; make it focusable and activatable.
  button.tabIndex = 0;
  button.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      input.click();
    }
  });

  zone.addEventListener('dragover', (e) => {
    e.preventDefault();
    zone.classList.add('dragover');
  });
  zone.addEventListener('dragleave', () => zone.classList.remove('dragover'));
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('dragover');
    const f = e.dataTransfer?.files?.[0];
    if (f) onFile(f, f.name);
  });

  document.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items ?? [];
    for (const item of Array.from(items)) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) {
          const ext = f.type.split('/')[1]?.replace('svg+xml', 'svg') ?? 'png';
          onFile(f, f.name && f.name !== 'image.png' ? f.name : `pasted.${ext}`);
          return;
        }
      }
    }
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if (/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(text)) {
      onFile(new Blob([text], { type: 'image/svg+xml' }), 'pasted.svg');
      return;
    }
    // Only complain if the user wasn't pasting into a text field.
    const target = e.target as HTMLElement | null;
    if (!target || !/^(INPUT|TEXTAREA)$/.test(target.tagName)) onPasteEmpty();
  });
  return zone;
}
