// Records what real Node (the pinned version)'s internalBinding('cjs_lexer') — merve — finds in
// CommonJS sources: the names an ES module can import, and the reexports.
// Run: node scripts/regen-fixtures.mjs cjs_lexer
// Writes test/unit/fixtures/cjs_lexer.json, replayed by test/unit/bindings-cjs_lexer.test.ts.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { internalBinding } = require('internal/test/binding');
const { parse } = internalBinding('cjs_lexer');

const cases = [];
const add = (name, src) => cases.push({ name, src });

// --- exports.x / module.exports.x / brackets
add('exports dot', 'exports.a = 1; exports.b = function () {}; module.exports.c = 3;');
add('chained void 0', 'exports.c = exports.b = exports.a = void 0;\nexports.a = 1;');
add('brackets', `exports['a'] = 1; exports["b-c"] = 2; module.exports['d'] = 3; exports[e] = 4;`);
add('not exports', 'foo.exports.a = 1; myexports.b = 2; exports .c = 3; exports\n.d = 4;');
add('compound assignment', 'exports.a += 1; exports.b == 2; exports.c === 3; exports.d => 4;');
add('comments between', 'exports/* x */./* y */a/* z */= 1; module /*1*/ . /*2*/ exports . b = 2;');
// --- module.exports = …
add('literal', 'module.exports = { a, b: c, "d": e, \'f\': g, h: require("./h"), ...i, ...require("./j") };');
add('literal with values', 'module.exports = { a: 1, b };');
add('literal getter', 'module.exports = { a, get b() { return 1 }, c };');
add('literal method', 'module.exports = { a, b() {}, c };');
add('literal trailing comma', 'module.exports = { a, b, };');
add('literal space before comma', 'module.exports = { a: b , c };');
add('literal require then space', 'module.exports = { a: require("./a") , b: require("./b") };');
add('object literal requires', "module.exports = {\n  api: require('./api'),\n  css: require('./css'),\n  l10n: require('./l10n'),\n}");
add('module.exports = require', 'module.exports = require("./dep");');
add('reassign clears reexports', 'module.exports = require("./a");\nmodule.exports = require("./b");');
add('exports = (no module)', 'exports = { a, b };');
add('module.exports = other', 'module.exports = foo; exports.a = 1;');
// --- Object.defineProperty
add('defineProperty value', 'Object.defineProperty(exports, "a", { value: 1 }); Object.defineProperty(module.exports, \'b\', { enumerable: true, value: 2 });');
add('defineProperty getters', [
  'Object.defineProperty(exports, "a", { enumerable: true, get: function () { return m.a; } });',
  'Object.defineProperty(exports, "b", { enumerable: true, get() { return m.b } });',
  'Object.defineProperty(exports, "c", { enumerable: true, get: function get() { return m["c"]; } });',
  'Object.defineProperty(exports, "d", { enumerable: true, get: function () { return d; } });',
].join('\n'));
add('defineProperty complex getter', 'var __importDefault = function (m) { return m && m.__esModule ? m : { default: m }; };\nexports.a = void 0;\nvar a_1 = require("./a");\nObject.defineProperty(exports, "a", { enumerable: true, get: function () { return __importDefault(a_1).default; } });\nObject.defineProperty(exports, "b", { enumerable: true, get: function () { return __importDefault(b_1).default; } });');
add('defineProperty __esModule', 'Object.defineProperty(exports, "__esModule", { value: true });');
add('defineProperty other target', 'Object.defineProperty(foo, "a", { value: 1 }); Object.defineProperty(exports, a, { value: 1 });');
add('defineProperty enumerable false', 'Object.defineProperty(exports, "a", { enumerable: false, value: 1 });');
add('defineProperty writable first', 'Object.defineProperty(exports, "a", { writable: true, value: 1 });');
// --- TypeScript / Babel reexport patterns
add('tsc __exportStar', 'var __exportStar = function () {};\n__exportStar(require("./a"), exports);\ntslib_1.__exportStar(require("./b"), exports);\n__exportStar(require(\'./c\'), exports);');
add('babel keys forEach', [
  'var _a = require("./a");',
  'Object.keys(_a).forEach(function (key) {',
  '  if (key === "default" || key === "__esModule") return;',
  '  if (key in exports && exports[key] === _a[key]) return;',
  '  Object.defineProperty(exports, key, { enumerable: true, get: function () { return _a[key]; } });',
  '});',
].join('\n'));
add('babel keys forEach hasOwnProperty', [
  'var _b = require("./b");',
  'Object.keys(_b).forEach(function (key) {',
  '  if (key === "default" || key === "__esModule") return;',
  '  if (Object.prototype.hasOwnProperty.call(_exportNames, key)) return;',
  '  if (key in exports && exports[key] === _b[key]) return;',
  '  exports[key] = _b[key];',
  '});',
].join('\n'));
add('babel keys forEach !==', [
  'const _c = require("./c");',
  'Object.keys(_c).forEach(function (k) {',
  '  if (k !== "default" && !exports.hasOwnProperty(k)) exports[k] = _c[k];',
  '});',
].join('\n'));
add('keys forEach unknown binding', 'Object.keys(_x).forEach(function (key) {\n  if (key === "default" || key === "__esModule") return;\n  exports[key] = _x[key];\n});');
add('interopRequireWildcard', 'var _a = _interopRequireWildcard(require("./a"));\nObject.keys(_a).forEach(function (key) { if (key === "default" || key === "__esModule") return; exports[key] = _a[key]; });');
add('let/const binding', 'let _a = require("./a");\nconst _b = require("./b");\nfoo = require("./c");');
// --- strings, escapes, unicode
add('unicode escapes', String.raw`exports['ab'] = 1; exports['\u{1F600}'] = 2; exports['\x41'] = 3; exports['\n'] = 4; exports['\q'] = 5;`);
add('surrogates', String.raw`exports['😀'] = 1; exports['\uD83D'] = 2; exports['\uDE00'] = 3; exports['\u{D83D}\u{DE00}'] = 4; exports['\u{D83D}'] = 5;`);
add('bad escapes', String.raw`exports['\xZZ'] = 1; exports['\u12'] = 2; exports['\u{}'] = 3; exports['\u{110000}'] = 4; exports['ok'] = 5;`);
add('high byte escape', String.raw`exports['\xff'] = 1; exports['\x80x'] = 2;`);
add('non-ascii identifiers', 'exports.café = 1; exports.名前 = 2; exports.$_x9 = 3; exports["日本"] = 4;');
add('lone surrogate in source', 'exports.a\uD800b = 1; exports.c = 2;');
add('duplicate names', 'exports.a = 1; exports.a = 2; exports["a"] = 3; exports.b = 4;');
add('reexport escapes', String.raw`module.exports = require('./a');`);
// --- tokens: comments, regexes, templates
add('regex vs division', 'var a = b / c / d; exports.x = 1; var r = /exports.y = 2/; exports.z = 3;');
add('regex after keywords', 'return /a/; typeof /b/; exports.a = 1; if (x) /c/.test(y); exports.b = 2;');
add('regex after paren keyword', 'if (a) /x/g.exec(b); while (c) /y/; for (;;) /z/; exports.a = 1;');
add('regex after block', 'function f() {} /re/.test(x); exports.a = 1; class A {} /re2/; exports.b = 2;');
add('division after number dot', 'var a = 1. / 2; exports.a = 1;');
add('division after ++', 'a++ / 2; b-- / 3; exports.a = 1;');
add('regex class', 'var r = /[/]exports.x = 1/; exports.a = 1;');
add('templates', 'var t = `exports.a = ${ exports.b = 1 } and ${ `nested ${ exports.c = 2 }` }`; exports.d = 3;');
add('string with exports', 'var s = "exports.a = 1"; var t = \'module.exports = { b }\'; exports.c = 1;');
add('line comment', '// exports.a = 1\nexports.b = 1; /* exports.c = 1 */');
add('shebang', '#!/usr/bin/env node\nexports.a = 1;');
add('shebang only', '#!');
add('crlf', 'exports.a = 1;\r\nexports.b = 2;\r\n');
add('string line continuation', 'var s = "a\\\r\nb"; exports.a = 1;');
// --- nesting: names inside functions still count; keys/forEach only at the top
add('inside function', 'function f() { exports.a = 1; module.exports = { b }; }');
add('inside iife', '(function () { exports.a = 1; Object.defineProperty(exports, "b", { value: 1 }); })();');
add('nested keys forEach', 'function f() {\n  var _a = require("./a");\n  Object.keys(_a).forEach(function (key) { if (key === "default" || key === "__esModule") return; exports[key] = _a[key]; });\n}');
add('umd', '(function (root, factory) { if (typeof exports === "object") factory(exports); })(this, function (exports) { exports.a = 1; });');
// --- ESM syntax and errors: no names at all
add('import statement', 'import a from "a"; exports.a = 1;');
add('import star', 'import * as a from "a"; exports.a = 1;');
add('dynamic import', 'import("a"); exports.a = 1;');
add('import.meta', 'console.log(import.meta.url); exports.a = 1;');
add('import.metaData', 'import.metaData; exports.a = 1;');
add('export statement', 'export const a = 1; exports.b = 1;');
add('export in function', 'function f() { export default 1 } exports.b = 1;');
add('import in block', '{ import { a } from "a" } exports.b = 1;');
add('exports identifier not statement', 'var exportsx = 1; exportStuff(); exports.a = 1;');
add('unterminated string', 'exports.a = 1; var s = "abc');
add('unterminated template', 'exports.a = 1; var s = `abc');
add('unterminated regex', 'exports.a = 1; var r = /abc');
add('unterminated brace', 'exports.a = 1; function f() {');
add('unterminated paren', 'exports.a = 1; f(');
add('unexpected brace', 'exports.a = 1; }');
add('unexpected paren', 'exports.a = 1; )');
add('empty', '');
add('only whitespace', ' \n\t ');
add('nul byte', 'exports.a = 1;\0exports.b = 2;');

// a large generated module (tsc output with many getters)
{
  const names = Array.from({ length: 300 }, (_, i) => `use${i}`);
  let s = '"use strict";\nObject.defineProperty(exports, "__esModule", { value: true });\n';
  s += `exports.${names.join(' = exports.')} = void 0;\n`;
  for (const n of names) s += `var ${n}_1 = require("./${n}");\nObject.defineProperty(exports, "${n}", { enumerable: true, get: function () { return __importDefault(${n}_1).default; } });\n`;
  add('tsc barrel', s);
}

for (const c of cases) {
  const [exp, re] = parse(c.src);
  c.exports = [...exp];
  c.reexports = re;
}
const here = dirname(fileURLToPath(import.meta.url));
const file = join(here, '../unit/fixtures/cjs_lexer.json');
writeFileSync(file, JSON.stringify({ node: process.version, merve: process.versions.merve, cases }));
console.log(`${cases.length} cases written to ${file}`);
