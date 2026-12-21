import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const site = 'https://nhhaituhpy-hue.github.io/openroom/';

test('Admin offers a private, localized exit only in the dashboard', () => {
  const [before, dashboard] = read('client/admin.html').split('id="dash-view"');
  assert.doesNotMatch(before, /project-guide/);
  const link = dashboard.match(/<a\b[^>]*id="project-guide"[^>]*>/)?.[0];
  assert.ok(link, 'missing dashboard project link');
  assert.match(link, /target="_blank"/);
  assert.match(link, /rel="noopener noreferrer"/);
  assert.match(link, /data-i18n="admin.project"/);
  const admin = read('client/src/admin.ts');
  // Do not derive this URL from location, room state or arbitrary language input.
  assert.ok(admin.includes(`('#project-guide').href = \`${site}?lang=\${lang()}\`;`));
  const translations = read('client/src/i18n.ts');
  assert.match(translations, /'admin.project': 'About OpenRoom & guides'/);
  assert.match(translations, /'admin.project': 'Giới thiệu & hướng dẫn OpenRoom'/);
});

const landing = read('site/index.html');
const docs = 'https://github.com/nhhaituhpy-hue/openroom/blob/main/docs/';
for (const [lang, suffix] of [['en', ''], ['vi', '.vi']]) {
  test(`${lang}: readers can get from the overview to both guides and back`, () => {
    const readme = read(`README${suffix}.md`);
    const install = `install${suffix}.md`;
    const usage = `usage${suffix}.md`;
    for (const file of [install, usage]) {
      assert.ok(readme.includes(`](docs/${file})`), `README: ${file}`);
      assert.ok(landing.includes(`lang="${lang}" href="${docs}${file}"`), `site: ${file}`);
    }
    const installer = read(`docs/${install}`);
    assert.ok(installer.includes(`](${usage})`));
    const guide = read(`docs/${usage}`);
    assert.ok(guide.includes(`](${install})`));
    assert.ok(guide.includes(`](usage${suffix ? '' : '.vi'}.md)`));
    const sections = [...guide.matchAll(/<a id="([\w-]+)">/g)].map(m => m[1]);
    assert.ok(sections.length > 0);
    assert.equal(new Set(sections).size, sections.length);
    const links = [readme, landing, installer].join('\n');
    for (const [, target, anchor] of links.matchAll(/(usage(?:\.vi)?\.md)#([^"\s)]+)/g)) {
      if (target === usage) assert.ok(sections.includes(anchor), `missing ${target}#${anchor}`);
    }
    const index = guide.slice(0, guide.indexOf('<a id='));
    const toc = [...index.matchAll(/\]\(#([^)]+)\)/g)].map(m => m[1]);
    assert.deepEqual(new Set(toc), new Set(sections), 'task index and guide anchors differ');
  });
}

test('landing page navigation points to real sections', () => {
  for (const [, id] of landing.matchAll(/href="#([^"]+)"/g)) {
    assert.ok(landing.includes(`id="${id}"`), `missing #${id}`);
  }
});
