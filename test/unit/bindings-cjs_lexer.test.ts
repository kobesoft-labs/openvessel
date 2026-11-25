// Replays the CommonJS sources recorded from real Node (the pinned version) (test/fixtures-gen/cjs_lexer.mjs)
// against internalBinding('cjs_lexer') (src/shared/cjs-lexer.ts, a port of merve).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fixtures from './fixtures/cjs_lexer.json';
import { createCjsLexer } from '../../src/nodejs/bindings/node26.ts';

const { parse } = createCjsLexer();

test('sources lex like the pinned Node (merve)', () => {
  let failed = 0;
  for (const c of fixtures.cases) {
    const [exp, re] = parse(c.src) as [Set<string>, string[]];
    try {
      assert.ok(exp instanceof Set);
      assert.deepEqual([...exp], c.exports);
      assert.deepEqual(re, c.reexports);
    } catch (e) {
      failed++;
      console.log(`  ${c.name}\n    expected ${JSON.stringify([c.exports, c.reexports]).slice(0, 400)}\n    got      ${JSON.stringify([[...exp], re]).slice(0, 400)}`);
    }
  }
  assert.equal(failed, 0);
});

test('null and undefined give no names', () => {
  for (const v of [null, undefined]) {
    const [exp, re] = parse(v as any) as [Set<string>, string[]];
    assert.equal(exp.size, 0);
    assert.deepEqual(re, []);
  }
});
