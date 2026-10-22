import { site } from 'virtual:cbfix-content';
import { SNIPPET_LANGS, type SnippetLang } from '@cbfix/core';
import { h, clear } from '../dom.ts';
import { fmt } from '../content-schema.ts';

export interface DownloadItem {
  label: string;
  /** Produces the file when clicked (so big images are only encoded on demand). */
  make: () => Promise<{ blob: Blob; filename: string }>;
}

export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function renderDownloads(
  container: HTMLElement,
  items: DownloadItem[],
  snippets: Partial<Record<SnippetLang, string>>,
  opts: { lossyWarning?: boolean; onError: (e: unknown) => void },
): void {
  clear(container);
  const buttons = items.map((item) => {
    const btn = h('button', { type: 'button', class: 'btn' }, item.label);
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const { blob, filename } = await item.make();
        saveBlob(blob, filename);
      } catch (e) {
        opts.onError(e);
      } finally {
        btn.disabled = false;
      }
    });
    return btn;
  });
  container.append(h('div', { class: 'downloads' }, buttons));
  if (opts.lossyWarning) container.append(h('p', { class: 'notice' }, site.downloads.lossyWarning));

  const langs = SNIPPET_LANGS.filter((l) => snippets[l.id]);
  if (!langs.length) return;
  const code = h('code', {});
  const pre = h('pre', { class: 'snippet', tabindex: '0', role: 'tabpanel' }, code);
  const copy = h('button', { type: 'button', class: 'btn secondary' }, site.downloads.copy);
  const live = h('span', { role: 'status', class: 'visually-hidden' });
  let active: SnippetLang = langs[0]!.id;
  const tabs = langs.map((l) => {
    const tab = h('button', { type: 'button', role: 'tab', 'aria-selected': 'false' }, l.label);
    tab.addEventListener('click', () => select(l.id));
    tab.addEventListener('keydown', (e) => {
      const i = langs.findIndex((x) => x.id === active);
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const next = langs[(i + (e.key === 'ArrowRight' ? 1 : langs.length - 1)) % langs.length]!;
        select(next.id);
        tabs[langs.indexOf(next)]!.focus();
      }
    });
    return tab;
  });
  function select(id: SnippetLang) {
    active = id;
    code.textContent = snippets[id] ?? '';
    tabs.forEach((t, i) => {
      const on = langs[i]!.id === id;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
    });
  }
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(snippets[active] ?? '');
      copy.textContent = site.downloads.copied;
      live.textContent = site.downloads.copied;
      setTimeout(() => (copy.textContent = site.downloads.copy), 1500);
    } catch (e) {
      opts.onError(e);
    }
  });
  select(active);
  container.append(
    h('h3', {}, site.downloads.snippets),
    h('div', { class: 'snippet-tabs', role: 'tablist', 'aria-label': site.downloads.snippets }, tabs),
    pre,
    h('p', {}, copy, live),
  );
}

export function figureLabel(format: string): string {
  return fmt(site.downloads.figure, { format: format.toUpperCase() });
}
