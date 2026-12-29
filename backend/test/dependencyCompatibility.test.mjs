import test from 'node:test';
import assert from 'node:assert/strict';
import { ZipArchive } from 'archiver';
import AdmZip from 'adm-zip';
import { HTMLParser } from 'telegram/extensions/html.js';
import { buffer } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';

test('Telegram parses formatted captions with decoded entities and UTF-16 offsets', () => {
  const [text, entities] = HTMLParser.parse('📁 <b>cats &amp; dogs</b>');
  assert.equal(text, '📁 cats & dogs');
  assert.equal(entities.length, 1);
  assert.equal(entities[0].className, 'MessageEntityBold');
  assert.equal(entities[0].offset, 3);
  assert.equal(entities[0].length, 11);
});

test('ZIP creation, glob selection and reading preserve the selected file', async () => {
  const zip = new ZipArchive({ store: true });
  const bytes = buffer(zip);
  zip.glob('package*.json', { cwd: fileURLToPath(new URL('../', import.meta.url)), ignore: ['package-lock.json'] });
  await zip.finalize();
  const archive = new AdmZip(await bytes);
  assert.deepEqual(archive.getEntries().map(e => e.entryName), ['package.json']);
  assert.equal(JSON.parse(archive.readAsText('package.json')).name, 'voidbox-backend');
});
