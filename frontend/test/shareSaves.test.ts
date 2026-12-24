// Quick changes in the share dialog: the server gets them in order, and the page ends on what the server has.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/browser.mjs';
import { shareSaves } from '../src/lib/shareSaves.ts';
import { setAccount } from '../src/lib/account.ts';

interface S { access: string }
/** A server where the first request is the slowest. */
function server() {
  const s = { access: 'restricted', log: [] as string[], fail: '' as '' | 'lost' | 'refused', delays: [30, 5, 1] };
  const wait = () => new Promise((r) => setTimeout(r, s.delays.shift() ?? 1));
  return Object.assign(s, {
    read: async (): Promise<S> => { await wait(); s.log.push('read'); return { access: s.access }; },
    put: (access: string) => async (): Promise<S> => {
      await wait();
      const how = s.fail; s.fail = '';
      if (how === 'refused') throw new Error('refused');
      s.access = access; s.log.push(access);
      if (how === 'lost') throw new Error('lost');
      return { access };
    },
  });
}
const track = (slug: string, s: ReturnType<typeof server>) => { const shown: string[] = []; return { shown, saves: shareSaves<S>(slug, s.read, (x) => shown.push(x.access)) }; };

test('the last pick wins on the server and on the page', async () => {
  const s = server(), { shown, saves } = track('a', s);
  await Promise.all([saves.save(s.put('link')), saves.save(s.put('links')), saves.save(s.put('restricted'))]);
  assert.deepEqual(s.log, ['link', 'links', 'restricted']);
  assert.equal(s.access, 'restricted');
  assert.deepEqual(shown, ['restricted']); // answers to older picks never show
});
test('after a failure the page shows what the server really has', async () => {
  for (const [how, now] of [['refused', 'restricted'], ['lost', 'link']] as const) {
    const s = server(), { shown, saves } = track(`b${how}`, s);
    s.fail = how;
    await assert.rejects(saves.save(s.put('link')), new RegExp(how));
    assert.deepEqual(shown, [now]);
  }
});
test('a failed change does not stop the next one', async () => {
  const s = server(), { shown, saves } = track('c', s);
  s.fail = 'refused';
  const first = saves.save(s.put('link')), second = saves.save(s.put('links'));
  await assert.rejects(first); await second;
  assert.equal(s.access, 'links'); assert.deepEqual(shown, ['links']);
});
test('a dialog opened again waits for changes made before it', async () => {
  const s = server(), one = track('d', s), two = track('d', s);
  const saving = one.saves.save(s.put('link'));
  await two.saves.load(); await saving;
  assert.deepEqual(two.shown, ['link']);
});
test('changes still waiting at sign-out are dropped', async () => {
  setAccount('u1');
  const s = server(), { saves } = track('e', s);
  const both = Promise.allSettled([saves.save(s.put('link')), saves.save(s.put('links'))]);
  await new Promise((r) => setTimeout(r, 5)); // the first is on its way
  setAccount('u2');
  assert.deepEqual((await both).map((r) => r.status), ['fulfilled', 'rejected']);
  assert.ok(!s.log.includes('links'));
});
