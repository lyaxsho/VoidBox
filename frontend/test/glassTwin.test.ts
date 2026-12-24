// The copy of the page behind the glass.
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyField, quietTwin } from '../src/components/approved/GlassSurface/twin.ts';

test('the picture behind the glass runs nothing and keeps no secrets', () => {
  const el = (tagName: string, type: string, value: string) => ({ tagName, type, value, removeAttribute() {} }) as unknown as HTMLInputElement;
  const twin = el('INPUT', 'password', '');
  const from = el('INPUT', 'password', 'hunter2');
  copyField(from, twin); assert.equal(twin.value, '•••••••');
  from.value = ''; copyField(from, twin); assert.equal(twin.value, '');
  const hidden = el('INPUT', 'hidden', ''); copyField(el('INPUT', 'hidden', 'token'), hidden); assert.equal(hidden.value, '');
  const text = el('TEXTAREA', '', ''); copyField(el('TEXTAREA', '', 'note'), text); assert.equal(text.value, 'note');
  const gone: string[] = [];
  quietTwin({ attributes: [{ name: 'onclick' }, { name: 'class' }, { name: 'ONLOAD' }], removeAttribute: (n: string) => gone.push(n) } as unknown as Element);
  assert.deepEqual(gone, ['onclick', 'ONLOAD']);
});
