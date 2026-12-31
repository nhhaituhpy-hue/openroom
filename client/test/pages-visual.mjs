import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const file = path => new URL(`../../${path}`, import.meta.url);
const read = path => readFileSync(file(path), 'utf8');
const page = read('site/index.html');

test('Pages loads its own Inter subsets, including Vietnamese, under the project prefix', () => {
  assert.ok(page.includes('href="./fonts/inter.css"'), 'no Inter stylesheet on Pages');
  const fonts = read('site/fonts/inter.css');
  assert.match(fonts, /Inter Variable/);
  for (const subset of ['latin-ext', 'vietnamese', 'latin', 'extra']) {
    const name = `inter-${subset}-wght-normal.woff2`;
    assert.ok(fonts.includes(`./${name}`), `missing local ${subset} source`);
    assert.equal(readFileSync(file(`site/fonts/${name}`)).toString('ascii', 0, 4), 'wOF2');
  }
  assert.match(read('site/fonts/inter-OFL.txt'), /SIL OPEN FONT LICENSE/i);
});

test('a bilingual, four-step waiting-room example precedes the full classroom preview', () => {
  const intro = page.match(/<section class="intro">([\s\S]*?)<\/section>/)?.[1];
  assert.ok(intro, 'missing introduction');
  const figures = [...intro.matchAll(/<figure\b[^>]*>([\s\S]*?)<\/figure>/g)];
  assert.equal(figures.length, 1);
  const steps = figures[0][1].match(/<ol\b[^>]*>([\s\S]*?)<\/ol>/)?.[1];
  assert.ok(steps, 'missing classroom journey');
  assert.equal(steps.match(/<li\b/g)?.length, 4);
  for (const label of ['Approved · Mic stays off', 'Được duyệt · Mic vẫn tắt']) {
    assert.ok(steps.includes(label), label);
  }
  for (const lang of ['en', 'vi']) assert.equal(intro.split(`<h1 lang="${lang}"`).length, 2);
  for (const hash of ['#try', '#guides']) assert.ok(intro.includes(`href="${hash}"`));
  const preview = page.indexOf('<figure class="notebook">');
  assert.ok(preview > page.indexOf(intro) + intro.length && preview < page.indexOf('id="try"'));
  const ids = [...page.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ['top', 'language', 'try', 'copy', 'command', 'status', 'guides', 'departments',
    'schedule', 'ai-summaries', 'agents', 'roadmap', 'development']) assert.ok(ids.includes(id), id);
});

test('the three illustrated tasks link to both editions of the usage guide', () => {
  const guides = page.split('id="guides"')[1].split('</section>')[0];
  const tasks = guides.split('id="departments"')[0];
  for (const anchor of ['join', 'invites', 'classroom']) {
    for (const suffix of ['', '.vi']) {
      assert.ok(tasks.includes(`/usage${suffix}.md#${anchor}"`), `missing task #${anchor}`);
    }
  }
  assert.equal(tasks.match(/<svg\b/g)?.length, 3);
  // Open connector paths must never pick up SVG's default black fill.
  assert.equal(tasks.match(/<svg\b[^>]* fill="none"/g)?.length, 3);
});

for (const [lang, suffix] of [['en', ''], ['vi', '.vi']]) {
  test(`${lang}: the README preview follows the beta warning and opens localized Pages`, () => {
    const readme = read(`README${suffix}.md`);
    const intro = readme.split('\n## ')[0];
    const image = intro.match(/^\[!\[[^\]]+\]\(site\/class\.png\)\]\(([^)]+)\)$/m);
    assert.ok(image, 'missing linked preview');
    assert.equal(image[1], `https://nhhaituhpy-hue.github.io/openroom/?lang=${lang}`);
    assert.match(intro.slice(0, image.index), /\*\*[^\n]*beta[^\n]*`main`/i);
    assert.equal(readme.split('site/class.png').length, 2);
    assert.ok(readme.includes('(assets/break.png)'));
  });
}
