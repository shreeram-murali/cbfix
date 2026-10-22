import './styles.css';
import { site, pages } from 'virtual:cbfix-content';
import { h, clear, trustedHtml, safeStorageGet, safeStorageSet } from './dom.ts';
import { mountTool } from './tool.ts';

const app = document.getElementById('app')!;

function themeControl(): HTMLElement {
  const select = h(
    'select',
    { id: 'theme-select', 'aria-label': site.theme.label },
    h('option', { value: 'system' }, site.theme.system),
    h('option', { value: 'light' }, site.theme.light),
    h('option', { value: 'dark' }, site.theme.dark),
  );
  const apply = (value: string) => {
    if (value === 'light' || value === 'dark') document.documentElement.dataset.theme = value;
    else delete document.documentElement.dataset.theme;
  };
  const saved = safeStorageGet('cbfix-theme') ?? 'system';
  select.value = saved;
  apply(saved);
  select.addEventListener('change', () => {
    apply(select.value);
    safeStorageSet('cbfix-theme', select.value);
  });
  return h(
    'label',
    { class: 'theme-control' },
    h('span', { class: 'visually-hidden' }, site.theme.label),
    select,
  );
}

const navLinks = [
  h('a', { href: '#/' }, site.nav.tool),
  ...pages.map((p) => h('a', { href: `#/${p.slug}` }, p.navLabel)),
];

const header = h(
  'header',
  { class: 'site-header' },
  h(
    'div',
    { class: 'header-inner' },
    h(
      'div',
      { class: 'brand' },
      h('a', { href: '#/', class: 'site-title' }, site.title),
      h('p', { class: 'tagline' }, site.tagline),
    ),
    h(
      'nav',
      { 'aria-label': site.nav.label },
      h(
        'ul',
        {},
        navLinks.map((a) => h('li', {}, a)),
      ),
    ),
    themeControl(),
  ),
);

const main = h('main', { id: 'main', tabindex: '-1' });
const toolView = h('div', { class: 'tool-view' });
const pageView = h('article', { class: 'page-view prose' });
main.append(toolView, pageView);
mountTool(toolView);

const footer = h(
  'footer',
  { class: 'site-footer' },
  h('p', {}, site.footer.text),
  h(
    'ul',
    { class: 'footer-links' },
    site.footer.links.map((l) => h('li', {}, h('a', { href: l.href, rel: 'noopener' }, l.label))),
  ),
);

app.append(h('a', { href: '#main', class: 'skip-link' }, site.skipToContent), header, main, footer);

function route(): void {
  const slug = location.hash.replace(/^#\/?/, '');
  const page = pages.find((p) => p.slug === slug);
  for (const a of navLinks) {
    const target = a.getAttribute('href')!.replace(/^#\/?/, '');
    if (target === (page ? slug : '')) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  if (page) {
    clear(pageView);
    pageView.append(h('p', {}, h('a', { href: '#/' }, site.pageBack)), trustedHtml('div', page.html));
    toolView.hidden = true;
    pageView.hidden = false;
    document.title = `${page.title} · ${site.title}`;
    main.focus();
  } else {
    toolView.hidden = false;
    pageView.hidden = true;
    document.title = site.title;
    if (slug === 'main') main.focus();
  }
}

window.addEventListener('hashchange', route);
route();
