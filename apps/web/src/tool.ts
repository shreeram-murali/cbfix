import { site } from 'virtual:cbfix-content';
import { h } from './dom.ts';
import { VERSION } from '@cbfix/core';

/** Phase 0 placeholder: shows the privacy notice and an inert drop zone. */
export function mountTool(root: HTMLElement): void {
  root.append(
    h('p', { class: 'privacy-notice' }, site.privacyNotice),
    h(
      'section',
      { class: 'panel' },
      h('h2', {}, site.dropzone.heading),
      h(
        'div',
        { class: 'dropzone' },
        h('p', {}, site.dropzone.prompt),
        h('p', { class: 'hint' }, site.dropzone.formats),
      ),
      h('p', { class: 'footnote' }, `core v${VERSION}`),
    ),
  );
}
