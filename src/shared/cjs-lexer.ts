// A port of merve 1.2.2 (https://github.com/anonrig/merve, MIT/Apache-2.0): the lexer behind
// internalBinding('cjs_lexer') since Node 26 (process.versions.merve), which finds the names an ES
// module can import from a CommonJS module. It began as a C++ port of cjs-module-lexer but differs
// from it, and those differences decide which named imports work:
//   - a getter it doesn't recognise (`get: function () { return __importDefault(x).default; }`)
//     doesn't hide a name another statement exports; cjs-module-lexer drops such "unsafe getters"
//   - `module.exports = { a: require('./a') }` exports `a` and reexports './a'
//   - names are unescaped (`\u{…}`, `\xHH`); a name with a lone surrogate is skipped
//   - any syntax error (or ESM syntax) gives no names at all
// It reads the source as UTF-8 bytes, as merve reads Node's Utf8Value: identifiers take any byte
// >= 0x80, and names are decoded from UTF-8 as V8 does (invalid sequences become U+FFFD).
// Pointers are indices into the bytes; `end` is the length, and reads at or past it see 0 (the
// terminating NUL of the C string). Line counting is left out: Node doesn't use it.

const STACK_DEPTH = 2048;
const MAX_STAR_EXPORTS = 256;
const U16_MAX = 0xffff;

const table = (f: (i: number) => boolean) => {
  const t = new Uint8Array(256);
  for (let i = 0; i < 256; i++) t[i] = f(i) ? 1 : 0;
  return t;
};
const c = (s: string) => s.charCodeAt(0);
const inRange = (i: number, a: string, b: string) => i >= c(a) && i <= c(b);

const HEX = new Int8Array(256).fill(-1);
for (let i = 0; i < 10; i++) HEX[48 + i] = i;
for (let i = 0; i < 6; i++) HEX[97 + i] = HEX[65 + i] = 10 + i;

const SIMPLE_ESCAPE = new Int16Array(256).fill(-1);
for (const [k, v] of [['n', 10], ['r', 13], ['t', 9], ['b', 8], ['f', 12], ['v', 11], ['0', 0], ['\\', 92], ["'", 39], ['"', 34]] as const) SIMPLE_ESCAPE[c(k)] = v;

const PUNCTUATOR = table((i) => i === 33 || i === 37 || i === 38 || (i >= 40 && i < 48) || (i >= 58 && i < 64) || i === 91 || i === 93 || i === 94 || (i >= 123 && i < 127));
const EXPRESSION_PUNCTUATOR = table((i) => i === 33 || i === 37 || i === 38 || (i >= 40 && i < 47 && i !== 41) || (i >= 58 && i < 64) || i === 91 || i === 94 || (i >= 123 && i < 127 && i !== 125));
const ID_START = table((i) => inRange(i, 'a', 'z') || inRange(i, 'A', 'Z') || i === 95 || i === 36 || i >= 0x80);
const ID_CHAR = table((i) => ID_START[i] === 1 || inRange(i, '0', '9'));
const BR_OR_WS = table((i) => (i > 8 && i < 14) || i === 32);

const enc = new TextEncoder();
const dec = new TextDecoder();
const kw = (s: string) => enc.encode(s);
const K = {
  mport: kw('mport'), equire: kw('equire'), interopRequireWildcard: kw('interopRequireWildcard'), _export: kw('_export'), Star: kw('Star'),
  xport: kw('xport'), lass: kw('lass'), odule: kw('odule'), bject: kw('bject'), xports: kw('xports'), efineProperty: kw('efineProperty'),
  eys: kw('eys'), numerable: kw('numerable'), rue: kw('rue'), alue: kw('alue'), et: kw('et'), unction: kw('unction'), eturn: kw('eturn'),
  orEach: kw('orEach'), default: kw('default'), __esModule: kw('__esModule'), rototype: kw('rototype'), asOwnProperty: kw('asOwnProperty'),
  all: kw('all'), n_: kw('n '), bjectDot: kw('bject.'), get: kw('get'), eta: kw('eta'), vo: kw('vo'), yie: kw('yie'), dele: kw('dele'),
  instan: kw('instan'), ty: kw('ty'), retur: kw('retur'), debugge: kw('debugge'), awai: kw('awai'), thr: kw('thr'), while: kw('while'),
  dots: kw('..'), eqeq: kw('=='),
  for: kw('for'), if: kw('if'), catc: kw('catc'), finall: kw('finall'), els: kw('els'), va: kw('va'), le: kw('le'), cons: kw('cons'),
};

/** unescapeJsString over UTF-8 bytes; null for an invalid escape (a lone surrogate, bad hex). */
function unescapeJs(s: Uint8Array): Uint8Array | null {
  const out: number[] = [];
  const utf8 = (cp: number) => {
    if (cp <= 0x7f) out.push(cp);
    else if (cp <= 0x7ff) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp <= 0xffff) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else if (cp <= 0x10ffff) out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  };
  const n = s.length;
  const find = (ch: number, from: number) => {
    for (let j = from; j < n; j++) if (s[j] === ch) return j;
    return -1;
  };
  for (let i = 0; i < n; i++) {
    if (s[i] !== 92) {
      out.push(s[i]);
      continue;
    }
    if (++i >= n) return null;
    const simple = SIMPLE_ESCAPE[s[i]];
    if (simple >= 0) {
      out.push(simple);
      continue;
    }
    if (s[i] === 120) {
      // \xHH (one byte, as merve: 0x80 and up is not valid UTF-8 on its own)
      if (i + 2 >= n) return null;
      const h1 = HEX[s[i + 1]];
      const h2 = HEX[s[i + 2]];
      if (h1 < 0 || h2 < 0) return null;
      out.push((h1 << 4) | h2);
      i += 2;
    } else if (s[i] === 117) {
      if (i + 1 >= n) return null;
      if (s[i + 1] === 123) {
        const start = i + 2;
        let endBrace = find(125, start);
        if (endBrace < 0 || endBrace === start) return null;
        let cp = 0;
        for (let j = start; j < endBrace; j++) {
          const d = HEX[s[j]];
          if (d < 0) return null;
          cp = cp * 16 + d;
          if (cp > 0x10ffff) return null;
        }
        if (cp >= 0xd800 && cp <= 0xdbff) {
          if (!(endBrace + 3 < n && s[endBrace + 1] === 92 && s[endBrace + 2] === 117 && s[endBrace + 3] === 123)) return null;
          const lowStart = endBrace + 4;
          const lowEnd = find(125, lowStart);
          if (lowEnd < 0 || lowEnd <= lowStart) return null;
          let low = 0;
          let valid = true;
          for (let j = lowStart; j < lowEnd; j++) {
            const d = HEX[s[j]];
            if (d < 0) {
              valid = false;
              break;
            }
            low = (low * 16 + d) >>> 0;
          }
          if (!(valid && low >= 0xdc00 && low <= 0xdfff)) return null;
          cp = 0x10000 + ((cp - 0xd800) << 10) + (low - 0xdc00);
          endBrace = lowEnd;
        } else if (cp >= 0xdc00 && cp <= 0xdfff) return null;
        utf8(cp);
        i = endBrace;
      } else {
        if (i + 4 >= n) return null;
        let cp = 0;
        for (let j = 1; j <= 4; j++) {
          const d = HEX[s[i + j]];
          if (d < 0) return null;
          cp = (cp << 4) | d;
        }
        if (cp >= 0xd800 && cp <= 0xdbff) {
          if (!(i + 10 < n && s[i + 5] === 92 && s[i + 6] === 117)) return null;
          let low = 0;
          let valid = true;
          for (let j = 7; j <= 10; j++) {
            const d = HEX[s[i + j]];
            if (d < 0) {
              valid = false;
              break;
            }
            low = (low << 4) | d;
          }
          if (!(valid && low >= 0xdc00 && low <= 0xdfff)) return null;
          cp = 0x10000 + ((cp - 0xd800) << 10) + (low - 0xdc00);
          i += 6;
        } else if (cp >= 0xdc00 && cp <= 0xdfff) return null;
        utf8(cp);
        i += 4;
      }
    } else {
      // an unknown escape keeps the character
      out.push(s[i]);
    }
  }
  return Uint8Array.from(out);
}

const enum Req {
  Import,
  ExportAssign,
  ExportStar,
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

class Lexer {
  private s: Uint8Array;
  private end: number;
  private pos = -1;
  private lastTokenPos = -1;
  private templateStackDepth = 0;
  private openTokenDepth = 0;
  private templateDepth = U16_MAX;
  private lastSlashWasDivision = false;
  private nextBraceIsClass = false;
  private failed = false;
  private templateStack = new Uint16Array(STACK_DEPTH);
  // positions; -1 is before the source (C++: nullptr when never set, source - 1 at the start)
  private openTokenPosStack = new Int32Array(STACK_DEPTH).fill(-1);
  private openTokenTypeStack = new Uint8Array(STACK_DEPTH);
  private openClassPosStack = new Uint8Array(STACK_DEPTH);
  // star export bindings: [specifier, id] byte ranges ([start, end))
  private starSpec: ([number, number] | null)[] = new Array(MAX_STAR_EXPORTS).fill(null);
  private starId: ([number, number] | null)[] = new Array(MAX_STAR_EXPORTS).fill(null);
  private starTop = 0;
  private readonly starEnd = MAX_STAR_EXPORTS - 1;
  exports: Uint8Array[] = [];
  reexports: Uint8Array[] = [];

  constructor(bytes: Uint8Array) {
    // a few zero bytes after the end: reads at end, end + 1… see the C string's NUL
    this.s = new Uint8Array(bytes.length + 8);
    this.s.set(bytes);
    this.end = bytes.length;
  }

  /** *p: 0 at and after the end, and before the start (where merve doesn't read in practice). */
  private at(p: number): number {
    return p < 0 ? 0 : this.s[p];
  }

  private matchesAt(p: number, expected: Uint8Array): boolean {
    if (p < 0 || this.end - p < expected.length) return false;
    for (let i = 0; i < expected.length; i++) if (this.s[p + i] !== expected[i]) return false;
    return true;
  }

  private matchesRange(p: number, [a, b]: [number, number]): boolean {
    const len = b - a;
    if (p < 0 || this.end - p < len) return false;
    for (let i = 0; i < len; i++) if (this.s[p + i] !== this.s[a + i]) return false;
    return true;
  }

  private isBrOrWsOrPunctuatorNotDot(ch: number) {
    return BR_OR_WS[ch] === 1 || (PUNCTUATOR[ch] === 1 && ch !== 46);
  }

  private keywordStart(p: number) {
    return p === 0 || this.isBrOrWsOrPunctuatorNotDot(this.at(p - 1));
  }

  private readPrecedingKeyword(p: number, keyword: Uint8Array) {
    if (p - keyword.length + 1 < 0) return false;
    const start = p - keyword.length + 1;
    return this.matchesAt(start, keyword) && (start === 0 || this.isBrOrWsOrPunctuatorNotDot(this.at(start - 1)));
  }

  private isExpressionKeyword(p: number): boolean {
    const a = this.at.bind(this);
    switch (a(p)) {
      case 100: // d
        switch (a(p - 1)) {
          case 105:
            return this.readPrecedingKeyword(p - 2, K.vo);
          case 108:
            return this.readPrecedingKeyword(p - 2, K.yie);
          default:
            return false;
        }
      case 101: // e
        switch (a(p - 1)) {
          case 115:
            switch (a(p - 2)) {
              case 108:
                return p - 3 >= 0 && a(p - 3) === 101 && this.keywordStart(p - 3);
              case 97:
                return p - 3 >= 0 && a(p - 3) === 99 && this.keywordStart(p - 3);
              default:
                return false;
            }
          case 116:
            return this.readPrecedingKeyword(p - 2, K.dele);
          default:
            return false;
        }
      case 102: // f
        if (a(p - 1) !== 111 || a(p - 2) !== 101) return false;
        switch (a(p - 3)) {
          case 99:
            return this.readPrecedingKeyword(p - 4, K.instan);
          case 112:
            return this.readPrecedingKeyword(p - 4, K.ty);
          default:
            return false;
        }
      case 110: // n
        return (p - 1 >= 0 && a(p - 1) === 105 && this.keywordStart(p - 1)) || this.readPrecedingKeyword(p - 1, K.retur);
      case 111: // o
        return p - 1 >= 0 && a(p - 1) === 100 && this.keywordStart(p - 1);
      case 114: // r
        return this.readPrecedingKeyword(p - 1, K.debugge);
      case 116: // t
        return this.readPrecedingKeyword(p - 1, K.awai);
      case 119: // w
        switch (a(p - 1)) {
          case 101:
            return p - 2 >= 0 && a(p - 2) === 110 && this.keywordStart(p - 2);
          case 111:
            return this.readPrecedingKeyword(p - 2, K.thr);
          default:
            return false;
        }
    }
    return false;
  }

  private isParenKeyword(p: number) {
    return this.readPrecedingKeyword(p, K.while) || this.readPrecedingKeyword(p, K.for) || this.readPrecedingKeyword(p, K.if);
  }

  private isExpressionTerminator(p: number) {
    switch (this.at(p)) {
      case 62: // >
        return this.at(p - 1) === 61;
      case 59:
      case 41:
        return true;
      case 104:
        return this.readPrecedingKeyword(p - 1, K.catc);
      case 121:
        return this.readPrecedingKeyword(p - 1, K.finall);
      case 101:
        return this.readPrecedingKeyword(p - 1, K.els);
    }
    return false;
  }

  private syntaxError() {
    this.failed = true;
    this.pos = this.end + 1;
  }

  private commentWhitespace(): number {
    let ch: number;
    do {
      if (this.pos >= this.end) return 0;
      ch = this.s[this.pos];
      if (ch === 47) {
        const next = this.pos + 1 < this.end ? this.s[this.pos + 1] : 0;
        if (next === 47) this.lineComment();
        else if (next === 42) this.blockComment();
        else return ch;
      } else if (BR_OR_WS[ch] !== 1) {
        return ch;
      }
    } while (this.pos++ < this.end);
    return ch;
  }

  private lineComment() {
    while (this.pos++ < this.end) {
      const ch = this.s[this.pos];
      if (ch === 10 || ch === 13) return;
    }
  }

  private blockComment() {
    this.pos++;
    while (this.pos++ < this.end) {
      if (this.s[this.pos] === 42 && this.s[this.pos + 1] === 47) {
        this.pos++;
        return;
      }
    }
  }

  private stringLiteral(quote: number) {
    while (this.pos++ < this.end) {
      let ch = this.s[this.pos];
      if (ch === quote) return;
      if (ch === 92) {
        if (this.pos + 1 >= this.end) break;
        ch = this.s[++this.pos];
        if (ch === 13 && this.s[this.pos + 1] === 10) this.pos++;
      } else if (ch === 13 || ch === 10) break;
    }
    this.syntaxError();
  }

  private regularExpression() {
    while (this.pos++ < this.end) {
      const ch = this.s[this.pos];
      if (ch === 47) return;
      if (ch === 91) this.regexCharacterClass();
      else if (ch === 92) {
        if (this.pos + 1 < this.end) this.pos++;
      } else if (ch === 10 || ch === 13) break;
    }
    this.syntaxError();
  }

  private regexCharacterClass() {
    while (this.pos++ < this.end) {
      const ch = this.s[this.pos];
      if (ch === 93) return;
      if (ch === 92) {
        if (this.pos + 1 < this.end) this.pos++;
      } else if (ch === 10 || ch === 13) break;
    }
    this.syntaxError();
  }

  private templateString() {
    while (this.pos++ < this.end) {
      const ch = this.s[this.pos];
      if (ch === 36 && this.s[this.pos + 1] === 123) {
        this.pos++;
        if (this.templateStackDepth >= STACK_DEPTH) {
          this.syntaxError();
          return;
        }
        this.templateStack[this.templateStackDepth++] = this.templateDepth;
        this.templateDepth = ++this.openTokenDepth;
        return;
      }
      if (ch === 96) return;
      if (ch === 92 && this.pos + 1 < this.end) this.pos++;
    }
    this.syntaxError();
  }

  private identifier(startCh: number): boolean {
    if (ID_START[startCh] !== 1) return false;
    this.pos++;
    while (this.pos < this.end && ID_CHAR[this.s[this.pos]] === 1) this.pos++;
    return true;
  }

  /** The bytes of a name (quotes stripped), unescaped if it has a backslash; null to skip it. */
  private name(start: number, end: number): Uint8Array | null {
    let a = start;
    let b = end;
    if (b > a && (this.s[a] === 39 || this.s[a] === 34)) {
      a++;
      b--;
    }
    const bytes = this.s.subarray(a, Math.max(a, b));
    return bytes.includes(92) ? unescapeJs(bytes) : bytes;
  }

  private addExport(start: number, end: number) {
    const n = this.name(start, end);
    if (!n) return;
    for (const e of this.exports) if (sameBytes(e, n)) return;
    this.exports.push(n);
  }

  private addReexport(start: number, end: number) {
    const n = this.name(start, end);
    if (n) this.reexports.push(n);
  }

  private readExportsOrModuleDotExports(ch: number): boolean {
    const revert = this.pos;
    if (ch === 109 && this.matchesAt(this.pos + 1, K.odule)) {
      this.pos += 6;
      ch = this.commentWhitespace();
      if (ch !== 46) {
        this.pos = revert;
        return false;
      }
      this.pos++;
      ch = this.commentWhitespace();
    }
    if (ch === 101 && this.matchesAt(this.pos + 1, K.xports)) {
      this.pos += 7;
      return true;
    }
    this.pos = revert;
    return false;
  }

  private tryParseRequire(type: Req): boolean {
    const revert = this.pos;
    if (!this.matchesAt(this.pos + 1, K.equire)) return false;
    this.pos += 7;
    let ch = this.commentWhitespace();
    if (ch === 40) {
      this.pos++;
      ch = this.commentWhitespace();
      const reexportStart = this.pos;
      if (ch === 39 || ch === 34) {
        this.stringLiteral(ch);
        const reexportEnd = ++this.pos;
        ch = this.commentWhitespace();
        if (ch === 41) {
          if (type === Req.ExportStar || type === Req.ExportAssign) {
            this.addReexport(reexportStart, reexportEnd);
            return true;
          }
          if (this.starTop < this.starEnd) this.starSpec[this.starTop] = [reexportStart, reexportEnd];
          return true;
        }
      }
    }
    this.pos = revert;
    return false;
  }

  /** A property value in an object literal: an identifier or require(); `ch` is then *pos. */
  private tryParsePropertyValue(ch: number): number {
    if (ch === 114 && this.tryParseRequire(Req.ExportAssign)) return this.at(this.pos);
    if (this.identifier(ch)) return this.at(this.pos);
    return -1;
  }

  private tryParseLiteralExports() {
    const revert = this.pos - 1;
    while (this.pos++ < this.end) {
      let ch = this.commentWhitespace();
      const startPos = this.pos;
      if (this.identifier(ch)) {
        const endPos = this.pos;
        ch = this.commentWhitespace();
        // a getter (get name() {…}) ends the list
        if (ch !== 58 && endPos - startPos === 3 && this.matchesAt(startPos, K.get) && this.identifier(ch)) {
          ch = this.commentWhitespace();
          if (ch === 40) {
            this.pos = revert;
            return;
          }
        }
        if (ch === 58) {
          this.pos++;
          ch = this.commentWhitespace();
          ch = this.tryParsePropertyValue(ch);
          if (ch < 0) {
            this.pos = revert;
            return;
          }
        }
        this.addExport(startPos, endPos);
      } else if (ch === 39 || ch === 34) {
        const start = this.pos;
        this.stringLiteral(ch);
        const endPos = ++this.pos;
        ch = this.commentWhitespace();
        if (ch === 58) {
          this.pos++;
          ch = this.commentWhitespace();
          ch = this.tryParsePropertyValue(ch);
          if (ch < 0) {
            this.pos = revert;
            return;
          }
          this.addExport(start, endPos);
        }
      } else if (ch === 46 && this.matchesAt(this.pos + 1, K.dots)) {
        this.pos += 3;
        if (this.pos < this.end && this.s[this.pos] === 114 && this.tryParseRequire(Req.ExportAssign)) {
          this.pos++;
        } else if (this.pos < this.end && !this.identifier(this.s[this.pos])) {
          this.pos = revert;
          return;
        }
        ch = this.commentWhitespace();
      } else {
        this.pos = revert;
        return;
      }
      if (ch === 125) return;
      if (ch !== 44) {
        this.pos = revert;
        return;
      }
    }
  }

  private tryParseExportsDotAssign(assign: boolean) {
    this.pos += 7;
    const revert = this.pos - 1;
    let ch = this.commentWhitespace();
    switch (ch) {
      case 46: {
        this.pos++;
        ch = this.commentWhitespace();
        const startPos = this.pos;
        if (this.identifier(ch)) {
          const endPos = this.pos;
          ch = this.commentWhitespace();
          if (ch === 61) {
            this.addExport(startPos, endPos);
            return;
          }
        }
        break;
      }
      case 91: {
        this.pos++;
        ch = this.commentWhitespace();
        if (ch === 39 || ch === 34) {
          const startPos = this.pos;
          this.stringLiteral(ch);
          const endPos = ++this.pos;
          ch = this.commentWhitespace();
          if (ch !== 93) break;
          this.pos++;
          ch = this.commentWhitespace();
          if (ch !== 61) break;
          this.addExport(startPos, endPos);
        }
        break;
      }
      case 61: {
        if (assign) {
          this.reexports.length = 0;
          this.pos++;
          ch = this.commentWhitespace();
          if (ch === 123) {
            this.tryParseLiteralExports();
            return;
          }
          if (ch === 114) this.tryParseRequire(Req.ExportAssign);
        }
        break;
      }
    }
    this.pos = revert;
  }

  private tryParseModuleExportsDotAssign() {
    this.pos += 6;
    const revert = this.pos - 1;
    let ch = this.commentWhitespace();
    if (ch === 46) {
      this.pos++;
      ch = this.commentWhitespace();
      if (ch === 101 && this.matchesAt(this.pos + 1, K.xports)) {
        this.tryParseExportsDotAssign(true);
        return;
      }
    }
    this.pos = revert;
  }

  /** `it_id` here and below: the byte range of an identifier earlier in the source. */
  private tryParseObjectHasOwnProperty(itId: [number, number]): boolean {
    const itLen = itId[1] - itId[0];
    let ch = this.commentWhitespace();
    if (ch !== 79 || !this.matchesAt(this.pos + 1, K.bject)) return false;
    this.pos += 6;
    ch = this.commentWhitespace();
    if (ch !== 46) return false;
    this.pos++;
    ch = this.commentWhitespace();
    if (ch === 112) {
      if (!this.matchesAt(this.pos + 1, K.rototype)) return false;
      this.pos += 9;
      ch = this.commentWhitespace();
      if (ch !== 46) return false;
      this.pos++;
      ch = this.commentWhitespace();
    }
    if (ch !== 104 || !this.matchesAt(this.pos + 1, K.asOwnProperty)) return false;
    this.pos += 14;
    ch = this.commentWhitespace();
    if (ch !== 46) return false;
    this.pos++;
    ch = this.commentWhitespace();
    if (ch !== 99 || !this.matchesAt(this.pos + 1, K.all)) return false;
    this.pos += 4;
    ch = this.commentWhitespace();
    if (ch !== 40) return false;
    this.pos++;
    ch = this.commentWhitespace();
    if (!this.identifier(ch)) return false;
    ch = this.commentWhitespace();
    if (ch !== 44) return false;
    this.pos++;
    ch = this.commentWhitespace();
    if (!this.matchesRange(this.pos, itId)) return false;
    this.pos += itLen;
    ch = this.commentWhitespace();
    if (ch !== 41) return false;
    this.pos++;
    return true;
  }

  private tryParseObjectDefineOrKeys(keys: boolean) {
    this.pos += 6;
    let revert = this.pos - 1;
    let ch = this.commentWhitespace();
    if (ch === 46) {
      this.pos++;
      ch = this.commentWhitespace();
      if (ch === 100 && this.matchesAt(this.pos + 1, K.efineProperty)) {
        let exportStart = -1;
        let exportEnd = -1;
        for (;;) {
          this.pos += 14;
          revert = this.pos - 1;
          ch = this.commentWhitespace();
          if (ch !== 40) break;
          this.pos++;
          ch = this.commentWhitespace();
          if (!this.readExportsOrModuleDotExports(ch)) break;
          ch = this.commentWhitespace();
          if (ch !== 44) break;
          this.pos++;
          ch = this.commentWhitespace();
          if (ch !== 39 && ch !== 34) break;
          exportStart = this.pos;
          this.stringLiteral(ch);
          exportEnd = ++this.pos;
          ch = this.commentWhitespace();
          if (ch !== 44) break;
          this.pos++;
          ch = this.commentWhitespace();
          if (ch !== 123) break;
          this.pos++;
          ch = this.commentWhitespace();
          if (ch === 101) {
            if (!this.matchesAt(this.pos + 1, K.numerable)) break;
            this.pos += 10;
            ch = this.commentWhitespace();
            if (ch !== 58) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch !== 116 || !this.matchesAt(this.pos + 1, K.rue)) break;
            this.pos += 4;
            ch = this.commentWhitespace();
            if (ch !== 44) break;
            this.pos++;
            ch = this.commentWhitespace();
          }
          if (ch === 118) {
            if (!this.matchesAt(this.pos + 1, K.alue)) break;
            this.pos += 5;
            ch = this.commentWhitespace();
            if (ch !== 58) break;
            if (exportStart >= 0 && exportEnd >= 0) this.addExport(exportStart, exportEnd);
            this.pos = revert;
            return;
          } else if (ch === 103) {
            if (!this.matchesAt(this.pos + 1, K.et)) break;
            this.pos += 3;
            ch = this.commentWhitespace();
            if (ch === 58) {
              this.pos++;
              ch = this.commentWhitespace();
              if (ch !== 102) break;
              if (!this.matchesAt(this.pos + 1, K.unction)) break;
              this.pos += 8;
              const lastPos = this.pos;
              ch = this.commentWhitespace();
              if (ch !== 40 && (lastPos === this.pos || !this.identifier(ch))) break;
              ch = this.commentWhitespace();
            }
            if (ch !== 40) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch !== 41) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch !== 123) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch !== 114) break;
            if (!this.matchesAt(this.pos + 1, K.eturn)) break;
            this.pos += 6;
            ch = this.commentWhitespace();
            if (!this.identifier(ch)) break;
            ch = this.commentWhitespace();
            if (ch === 46) {
              this.pos++;
              ch = this.commentWhitespace();
              if (!this.identifier(ch)) break;
              ch = this.commentWhitespace();
            } else if (ch === 91) {
              this.pos++;
              ch = this.commentWhitespace();
              if (ch === 39 || ch === 34) this.stringLiteral(ch);
              else break;
              this.pos++;
              ch = this.commentWhitespace();
              if (ch !== 93) break;
              this.pos++;
              ch = this.commentWhitespace();
            }
            if (ch === 59) {
              this.pos++;
              ch = this.commentWhitespace();
            }
            if (ch !== 125) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch === 44) {
              this.pos++;
              ch = this.commentWhitespace();
            }
            if (ch !== 125) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch !== 41) break;
            if (exportStart >= 0 && exportEnd >= 0) this.addExport(exportStart, exportEnd);
            return;
          }
          break;
        }
      } else if (keys && ch === 107 && this.matchesAt(this.pos + 1, K.eys)) {
        for (;;) {
          this.pos += 4;
          revert = this.pos - 1;
          ch = this.commentWhitespace();
          if (ch !== 40) break;
          this.pos++;
          ch = this.commentWhitespace();
          const idPos = this.pos;
          if (!this.identifier(ch)) break;
          const id: [number, number] = [idPos, this.pos];
          const idLen = id[1] - id[0];
          ch = this.commentWhitespace();
          if (ch !== 41) break;

          revert = this.pos++;
          ch = this.commentWhitespace();
          if (ch !== 46) break;
          this.pos++;
          ch = this.commentWhitespace();
          if (ch !== 102 || !this.matchesAt(this.pos + 1, K.orEach)) break;
          this.pos += 7;
          ch = this.commentWhitespace();
          revert = this.pos - 1;
          if (ch !== 40) break;
          this.pos++;
          ch = this.commentWhitespace();
          if (ch !== 102 || !this.matchesAt(this.pos + 1, K.unction)) break;
          this.pos += 8;
          ch = this.commentWhitespace();
          if (ch !== 40) break;
          this.pos++;
          ch = this.commentWhitespace();
          const itIdPos = this.pos;
          if (!this.identifier(ch)) break;
          const itId: [number, number] = [itIdPos, this.pos];
          const itLen = itId[1] - itId[0];
          ch = this.commentWhitespace();
          if (ch !== 41) break;
          this.pos++;
          ch = this.commentWhitespace();
          if (ch !== 123) break;
          this.pos++;
          ch = this.commentWhitespace();
          if (ch !== 105 || this.at(this.pos + 1) !== 102) break;
          this.pos += 2;
          ch = this.commentWhitespace();
          if (ch !== 40) break;
          this.pos++;
          ch = this.commentWhitespace();
          if (!this.matchesRange(this.pos, itId)) break;
          this.pos += itLen;
          ch = this.commentWhitespace();

          if (ch === 61) {
            if (!this.matchesAt(this.pos + 1, K.eqeq)) break;
            this.pos += 3;
            ch = this.commentWhitespace();
            if (ch !== 34 && ch !== 39) break;
            let quot = ch;
            if (!this.matchesAt(this.pos + 1, K.default)) break;
            this.pos += 8;
            ch = this.commentWhitespace();
            if (ch !== quot) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch !== 124 || this.at(this.pos + 1) !== 124) break;
            this.pos += 2;
            ch = this.commentWhitespace();
            if (!this.matchesRange(this.pos, itId)) break;
            this.pos += itLen;
            ch = this.commentWhitespace();
            if (ch !== 61 || !this.matchesAt(this.pos + 1, K.eqeq)) break;
            this.pos += 3;
            ch = this.commentWhitespace();
            if (ch !== 34 && ch !== 39) break;
            quot = ch;
            if (!this.matchesAt(this.pos + 1, K.__esModule)) break;
            this.pos += 11;
            ch = this.commentWhitespace();
            if (ch !== quot) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch !== 41) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch !== 114 || !this.matchesAt(this.pos + 1, K.eturn)) break;
            this.pos += 6;
            ch = this.commentWhitespace();
            if (ch === 59) this.pos++;
            ch = this.commentWhitespace();

            if (ch === 105 && this.at(this.pos + 1) === 102) {
              let inIf = true;
              this.pos += 2;
              ch = this.commentWhitespace();
              if (ch !== 40) break;
              this.pos++;
              const ifInnerPos = this.pos;

              if (this.tryParseObjectHasOwnProperty(itId)) {
                ch = this.commentWhitespace();
                if (ch !== 41) break;
                this.pos++;
                ch = this.commentWhitespace();
                if (ch !== 114 || !this.matchesAt(this.pos + 1, K.eturn)) break;
                this.pos += 6;
                ch = this.commentWhitespace();
                if (ch === 59) this.pos++;
                ch = this.commentWhitespace();
                if (ch === 105 && this.at(this.pos + 1) === 102) {
                  this.pos += 2;
                  ch = this.commentWhitespace();
                  if (ch !== 40) break;
                  this.pos++;
                } else {
                  inIf = false;
                }
              } else {
                this.pos = ifInnerPos;
              }

              if (inIf) {
                if (!this.matchesRange(this.pos, itId)) break;
                this.pos += itLen;
                ch = this.commentWhitespace();
                if (ch !== 105 || !this.matchesAt(this.pos + 1, K.n_)) break;
                this.pos += 3;
                ch = this.commentWhitespace();
                if (!this.readExportsOrModuleDotExports(ch)) break;
                ch = this.commentWhitespace();
                if (ch !== 38 || this.at(this.pos + 1) !== 38) break;
                this.pos += 2;
                ch = this.commentWhitespace();
                if (!this.readExportsOrModuleDotExports(ch)) break;
                ch = this.commentWhitespace();
                if (ch !== 91) break;
                this.pos++;
                ch = this.commentWhitespace();
                if (!this.matchesRange(this.pos, itId)) break;
                this.pos += itLen;
                ch = this.commentWhitespace();
                if (ch !== 93) break;
                this.pos++;
                ch = this.commentWhitespace();
                if (ch !== 61 || !this.matchesAt(this.pos + 1, K.eqeq)) break;
                this.pos += 3;
                ch = this.commentWhitespace();
                if (!this.matchesRange(this.pos, id)) break;
                this.pos += idLen;
                ch = this.commentWhitespace();
                if (ch !== 91) break;
                this.pos++;
                ch = this.commentWhitespace();
                if (!this.matchesRange(this.pos, itId)) break;
                this.pos += itLen;
                ch = this.commentWhitespace();
                if (ch !== 93) break;
                this.pos++;
                ch = this.commentWhitespace();
                if (ch !== 41) break;
                this.pos++;
                ch = this.commentWhitespace();
                if (ch !== 114 || !this.matchesAt(this.pos + 1, K.eturn)) break;
                this.pos += 6;
                ch = this.commentWhitespace();
                if (ch === 59) this.pos++;
                ch = this.commentWhitespace();
              }
            }
          } else if (ch === 33) {
            if (!this.matchesAt(this.pos + 1, K.eqeq)) break;
            this.pos += 3;
            ch = this.commentWhitespace();
            if (ch !== 34 && ch !== 39) break;
            const quot = ch;
            if (!this.matchesAt(this.pos + 1, K.default)) break;
            this.pos += 8;
            ch = this.commentWhitespace();
            if (ch !== quot) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch === 38) {
              if (this.at(this.pos + 1) !== 38) break;
              this.pos += 2;
              ch = this.commentWhitespace();
              if (ch !== 33) break;
              this.pos++;
              ch = this.commentWhitespace();
              if (ch === 79 && this.matchesAt(this.pos + 1, K.bjectDot)) {
                if (!this.tryParseObjectHasOwnProperty(itId)) break;
              } else if (this.identifier(ch)) {
                ch = this.commentWhitespace();
                if (ch !== 46) break;
                this.pos++;
                ch = this.commentWhitespace();
                if (ch !== 104 || !this.matchesAt(this.pos + 1, K.asOwnProperty)) break;
                this.pos += 14;
                ch = this.commentWhitespace();
                if (ch !== 40) break;
                this.pos++;
                ch = this.commentWhitespace();
                if (!this.matchesRange(this.pos, itId)) break;
                this.pos += itLen;
                ch = this.commentWhitespace();
                if (ch !== 41) break;
                this.pos++;
              }
              ch = this.commentWhitespace();
            }
            if (ch !== 41) break;
            this.pos++;
            ch = this.commentWhitespace();
          } else {
            break;
          }

          if (this.readExportsOrModuleDotExports(ch)) {
            ch = this.commentWhitespace();
            if (ch !== 91) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (!this.matchesRange(this.pos, itId)) break;
            this.pos += itLen;
            ch = this.commentWhitespace();
            if (ch !== 93) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch !== 61) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (!this.matchesRange(this.pos, id)) break;
            this.pos += idLen;
            ch = this.commentWhitespace();
            if (ch !== 91) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (!this.matchesRange(this.pos, itId)) break;
            this.pos += itLen;
            ch = this.commentWhitespace();
            if (ch !== 93) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch === 59) {
              this.pos++;
              ch = this.commentWhitespace();
            }
          } else if (ch === 79) {
            if (!this.matchesAt(this.pos + 1, K.bject)) break;
            this.pos += 6;
            ch = this.commentWhitespace();
            if (ch !== 46) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch !== 100 || !this.matchesAt(this.pos + 1, K.efineProperty)) break;
            this.pos += 14;
            ch = this.commentWhitespace();
            if (ch !== 40) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (!this.readExportsOrModuleDotExports(ch)) break;
            ch = this.commentWhitespace();
            if (ch !== 44) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (!this.matchesRange(this.pos, itId)) break;
            this.pos += itLen;
            ch = this.commentWhitespace();
            if (ch !== 44) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch !== 123) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch !== 101 || !this.matchesAt(this.pos + 1, K.numerable)) break;
            this.pos += 10;
            ch = this.commentWhitespace();
            if (ch !== 58) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch !== 116 || !this.matchesAt(this.pos + 1, K.rue)) break;
            this.pos += 4;
            ch = this.commentWhitespace();
            if (ch !== 44) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch !== 103 || !this.matchesAt(this.pos + 1, K.et)) break;
            this.pos += 3;
            ch = this.commentWhitespace();
            if (ch === 58) {
              this.pos++;
              ch = this.commentWhitespace();
              if (ch !== 102) break;
              if (!this.matchesAt(this.pos + 1, K.unction)) break;
              this.pos += 8;
              const lastPos = this.pos;
              ch = this.commentWhitespace();
              if (ch !== 40 && (lastPos === this.pos || !this.identifier(ch))) break;
              ch = this.commentWhitespace();
            }
            if (ch !== 40) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch !== 41) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch !== 123) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch !== 114 || !this.matchesAt(this.pos + 1, K.eturn)) break;
            this.pos += 6;
            ch = this.commentWhitespace();
            if (!this.matchesRange(this.pos, id)) break;
            this.pos += idLen;
            ch = this.commentWhitespace();
            if (ch !== 91) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (!this.matchesRange(this.pos, itId)) break;
            this.pos += itLen;
            ch = this.commentWhitespace();
            if (ch !== 93) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch === 59) {
              this.pos++;
              ch = this.commentWhitespace();
            }
            if (ch !== 125) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch === 44) {
              this.pos++;
              ch = this.commentWhitespace();
            }
            if (ch !== 125) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch !== 41) break;
            this.pos++;
            ch = this.commentWhitespace();
            if (ch === 59) {
              this.pos++;
              ch = this.commentWhitespace();
            }
          } else {
            break;
          }

          if (ch !== 125) break;
          this.pos++;
          ch = this.commentWhitespace();
          if (ch !== 41) break;

          // a star export if `id` is a binding of a require() seen before
          for (let i = 0; i < this.starTop; i++) {
            const bid = this.starId[i];
            const spec = this.starSpec[i];
            if (bid && bid[1] - bid[0] === idLen && this.matchesRange(bid[0], id)) {
              if (spec) this.addReexport(spec[0], spec[1]);
              else this.reexports.push(new Uint8Array(0));
              this.pos = revert;
              return;
            }
          }
          return;
        }
      }
    }
    this.pos = revert;
  }

  private tryBacktrackAddStarExportBinding(bPos: number) {
    if (bPos < 0) return;
    const a = this.at.bind(this);
    while (bPos > 0 && a(bPos) === 32) bPos--;
    if (a(bPos) === 61) {
      if (bPos <= 0) return;
      bPos--;
      while (bPos > 0 && a(bPos) === 32) bPos--;
      const idEnd = bPos;
      let identifierStart = false;
      while (bPos > 0) {
        const ch = a(bPos);
        if (ID_CHAR[ch] !== 1) break;
        identifierStart = ID_START[ch] === 1;
        bPos--;
      }
      if (identifierStart && a(bPos) === 32) {
        if (this.starTop === this.starEnd) return;
        this.starId[this.starTop] = [bPos + 1, idEnd + 1];
        while (bPos > 0 && a(bPos) === 32) bPos--;
        switch (a(bPos)) {
          case 114: // r
            if (!this.readPrecedingKeyword(bPos - 1, K.va)) return;
            break;
          case 116: // t
            if (!this.readPrecedingKeyword(bPos - 1, K.le) && !this.readPrecedingKeyword(bPos - 1, K.cons)) return;
            break;
          default:
            return;
        }
        this.starTop++;
      }
    }
  }

  private throwIfImportStatement() {
    const startPos = this.pos;
    this.pos += 6;
    let ch = this.commentWhitespace();
    switch (ch) {
      case 40:
        this.openTokenTypeStack[this.openTokenDepth] = 40;
        this.openTokenPosStack[this.openTokenDepth++] = startPos;
        return;
      case 46:
        this.pos++;
        ch = this.commentWhitespace();
        if (ch === 109 && this.pos + 4 <= this.end && this.matchesAt(this.pos + 1, K.eta)) {
          // import.metaData is not import.meta
          if (this.pos + 4 < this.end && ID_CHAR[this.s[this.pos + 4]] === 1) return;
          this.syntaxError();
        }
        return;
      case 34:
      case 39:
      case 123:
      case 42:
        break;
      default:
        if (this.pos === startPos + 6) return;
    }
    if (this.openTokenDepth !== 0) {
      this.pos--;
      return;
    }
    this.syntaxError();
  }

  private throwIfExportStatement() {
    this.pos += 6;
    const curPos = this.pos;
    const ch = this.commentWhitespace();
    if (this.pos === curPos && PUNCTUATOR[ch] !== 1) return;
    this.syntaxError();
  }

  parse(): boolean {
    const s = this.s;
    const end = this.end;
    if (end >= 2 && s[0] === 35 && s[1] === 33) {
      // shebang
      if (end === 2) return true;
      this.pos += 2;
      while (this.pos < end) {
        const ch = s[this.pos];
        if (ch === 10 || ch === 13) break;
        this.pos++;
      }
      this.lastTokenPos = this.pos;
    }

    while (this.pos++ < end) {
      const ch = s[this.pos];
      if (ch === 32 || (ch < 14 && ch > 8)) continue;

      if (this.openTokenDepth === 0) {
        switch (ch) {
          case 105: // i
            if (this.pos + 6 < end && this.matchesAt(this.pos + 1, K.mport) && this.keywordStart(this.pos)) this.throwIfImportStatement();
            this.lastTokenPos = this.pos;
            continue;
          case 114: {
            // r
            const startPos = this.pos;
            if (this.tryParseRequire(Req.Import) && this.keywordStart(startPos)) this.tryBacktrackAddStarExportBinding(startPos - 1);
            this.lastTokenPos = this.pos;
            continue;
          }
          case 95: // _
            if (this.pos + 23 < end && this.matchesAt(this.pos + 1, K.interopRequireWildcard) && (this.keywordStart(this.pos) || this.at(this.pos - 1) === 46)) {
              const startPos = this.pos;
              this.pos += 23;
              if (s[this.pos] === 40) {
                this.pos++;
                this.openTokenTypeStack[this.openTokenDepth] = 40;
                this.openTokenPosStack[this.openTokenDepth++] = this.lastTokenPos;
                if (this.tryParseRequire(Req.Import) && this.keywordStart(startPos)) this.tryBacktrackAddStarExportBinding(startPos - 1);
              }
            } else if (this.pos + 8 < end && this.matchesAt(this.pos + 1, K._export) && (this.keywordStart(this.pos) || this.at(this.pos - 1) === 46)) {
              this.pos += 8;
              if (this.pos + 4 < end && this.matchesAt(this.pos, K.Star)) this.pos += 4;
              if (s[this.pos] === 40) {
                this.openTokenTypeStack[this.openTokenDepth] = 40;
                this.openTokenPosStack[this.openTokenDepth++] = this.lastTokenPos;
                if (s[this.pos + 1] === 114) {
                  this.pos++;
                  this.tryParseRequire(Req.ExportStar);
                }
              }
            }
            this.lastTokenPos = this.pos;
            continue;
        }
      }

      switch (ch) {
        case 101: // e
          if (this.pos + 6 < end && this.matchesAt(this.pos + 1, K.xport) && this.keywordStart(this.pos)) {
            if (this.pos + 7 < end && s[this.pos + 6] === 115) this.tryParseExportsDotAssign(false);
            else if (this.openTokenDepth === 0) this.throwIfExportStatement();
          }
          break;
        case 99: // c
          if (this.keywordStart(this.pos) && this.matchesAt(this.pos + 1, K.lass) && BR_OR_WS[s[this.pos + 5]] === 1) this.nextBraceIsClass = true;
          break;
        case 109: // m
          if (this.pos + 6 < end && this.matchesAt(this.pos + 1, K.odule) && this.keywordStart(this.pos)) this.tryParseModuleExportsDotAssign();
          break;
        case 79: // O
          if (this.pos + 6 < end && this.matchesAt(this.pos + 1, K.bject) && this.keywordStart(this.pos)) this.tryParseObjectDefineOrKeys(this.openTokenDepth === 0);
          break;
        case 40:
          if (this.openTokenDepth >= STACK_DEPTH) return false;
          this.openTokenTypeStack[this.openTokenDepth] = 40;
          this.openTokenPosStack[this.openTokenDepth++] = this.lastTokenPos;
          break;
        case 41:
          if (this.openTokenDepth === 0) {
            this.syntaxError();
            return false;
          }
          this.openTokenDepth--;
          break;
        case 123:
          if (this.openTokenDepth >= STACK_DEPTH) return false;
          this.openClassPosStack[this.openTokenDepth] = this.nextBraceIsClass ? 1 : 0;
          this.nextBraceIsClass = false;
          this.openTokenTypeStack[this.openTokenDepth] = 123;
          this.openTokenPosStack[this.openTokenDepth++] = this.lastTokenPos;
          break;
        case 125:
          if (this.openTokenDepth === 0) {
            this.syntaxError();
            return false;
          }
          if (this.openTokenDepth-- === this.templateDepth) {
            this.templateDepth = this.templateStack[--this.templateStackDepth];
            this.templateString();
          } else if (this.templateDepth !== U16_MAX && this.openTokenDepth < this.templateDepth) {
            this.syntaxError();
            return false;
          }
          break;
        case 39:
        case 34:
          this.stringLiteral(ch);
          break;
        case 47: {
          const next = this.pos + 1 < end ? s[this.pos + 1] : 0;
          if (next === 47) {
            this.lineComment();
            continue;
          } else if (next === 42) {
            this.blockComment();
            continue;
          }
          const isStartOfInput = this.lastTokenPos < 0;
          const lastToken = isStartOfInput ? 0 : s[this.lastTokenPos];
          const ltp = this.lastTokenPos;
          const before = ltp > 0 ? s[ltp - 1] : 0;
          const openPos = this.openTokenPosStack[this.openTokenDepth];
          if (
            (EXPRESSION_PUNCTUATOR[lastToken] === 1 &&
              !(lastToken === 46 && ltp > 0 && before >= 48 && before <= 57) &&
              !(lastToken === 43 && ltp > 0 && before === 43) &&
              !(lastToken === 45 && ltp > 0 && before === 45)) ||
            (lastToken === 41 && this.isParenKeyword(openPos)) ||
            (lastToken === 125 && (openPos < 0 || this.isExpressionTerminator(openPos) || this.openClassPosStack[this.openTokenDepth] === 1)) ||
            (lastToken === 47 && this.lastSlashWasDivision) ||
            (!isStartOfInput && this.isExpressionKeyword(ltp)) ||
            !lastToken ||
            isStartOfInput
          ) {
            this.regularExpression();
            this.lastSlashWasDivision = false;
          } else {
            this.lastSlashWasDivision = true;
          }
          break;
        }
        case 96:
          if (this.templateDepth === U16_MAX - 1) {
            this.syntaxError();
            return false;
          }
          this.templateString();
          break;
      }
      this.lastTokenPos = this.pos;
    }

    if (this.templateDepth !== U16_MAX || this.openTokenDepth !== 0 || this.failed) return false;
    return true;
  }
}

export interface CjsAnalysis {
  /** names in the order found, without duplicates */
  exports: string[];
  /** specifiers of `module.exports = require(…)`, `__exportStar(require(…))`… */
  reexports: string[];
}

/** Lexes a CommonJS module as Node's internalBinding('cjs_lexer').parse; null when merve gives up. */
export function parseCjs(source: string): CjsAnalysis | null {
  const lexer = new Lexer(enc.encode(source));
  if (!lexer.parse()) return null;
  return { exports: lexer.exports.map((b) => dec.decode(b)), reexports: lexer.reexports.map((b) => dec.decode(b)) };
}
