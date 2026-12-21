import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read = file => readFileSync(new URL('../../'+file,import.meta.url),'utf8');

test('the project home page links directly to the optional OpenAI integration, setup, source and examples',()=>{
  const page = read('site/index.html');
  assert.ok(page.includes('href="#ai-summaries"'));
  const section=page.split('id="ai-summaries"')[1].split('</section>')[0];
  for (const word of ['OpenAI API','Recorded','Bản ghi','OpenAI','openaiSummary.ts','Illustrative','Minh họa']) {
    assert.ok(section.includes(word),word);
  }
  for (const suffix of ['', '.vi']) {
    const link = `docs/ai-summary${suffix}.md`;
    assert.ok(section.includes(link));
    assert.ok(read(`README${suffix}.md`).includes(link));
    for(const slug of ['install','usage'])assert.ok(read(`docs/${slug}${suffix}.md`).includes(`ai-summary${suffix}.md`));
    const text = read(link);
    for(const word of ['gpt-transcribe','gpt-5.4-mini','gpt-5.5','store: false','FFmpeg','/admin','Google Drive']) {
      assert.ok(text.includes(word),word);
    }
  }
});
