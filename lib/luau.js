// A small Luau syntax checker. It reads a script the way Roblox would and
// reports the first mistake with its line number. It does not run anything.

const KEYWORDS = new Set(['and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'if', 'in',
  'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while']);
const OPS = ['...', '..=', '//=', '::', '->', '==', '~=', '<=', '>=', '..', '//', '+=', '-=', '*=', '/=', '%=', '^=',
  '+', '-', '*', '/', '%', '^', '#', '<', '>', '=', '(', ')', '{', '}', '[', ']', ';', ':', ',', '.', '|', '&', '?', '@'];
const COMPOUND = new Set(['+=', '-=', '*=', '/=', '//=', '%=', '^=', '..=']);
const BINARY = { or: [1, 1], and: [2, 2], '<': [3, 3], '>': [3, 3], '<=': [3, 3], '>=': [3, 3], '~=': [3, 3], '==': [3, 3],
  '..': [5, 4], '+': [6, 6], '-': [6, 6], '*': [7, 7], '/': [7, 7], '//': [7, 7], '%': [7, 7], '^': [10, 9] };

class LuauError extends Error {
  constructor(message, line) { super(message); this.line = line; }
}

export function tokenize(src) {
  const toks = [];
  const braces = []; // tracks `{` so a `}` can resume an interpolated string
  let i = 0, line = 1;
  const fail = (m, l = line) => { throw new LuauError(m, l); };

  const longBracket = () => {
    const m = /^\[(=*)\[/.exec(src.slice(i, i + 64));
    if (!m) return null;
    const close = ']' + m[1] + ']';
    const end = src.indexOf(close, i + m[0].length);
    if (end < 0) fail('A [[ long string or comment ]] is never closed');
    const text = src.slice(i, end + close.length);
    i = end + close.length;
    line += text.split('\n').length - 1;
    return text;
  };
  const escape = () => {
    i++; // backslash
    const c = src[i];
    if (c === undefined) fail('String is never closed');
    if (c === 'z') { i++; while (/\s/.test(src[i] || '')) { if (src[i] === '\n') line++; i++; } return; }
    if (c === 'x') { if (!/^[0-9a-fA-F]{2}/.test(src.slice(i + 1, i + 3))) fail('Bad \\x escape in string'); i += 3; return; }
    if (c === 'u') { const m = /^u\{[0-9a-fA-F]+\}/.exec(src.slice(i, i + 14)); if (!m) fail('Bad \\u{} escape in string'); i += m[0].length; return; }
    if (/\d/.test(c)) { const m = /^\d{1,3}/.exec(src.slice(i, i + 3)); if (+m[0] > 255) fail('Bad number escape in string'); i += m[0].length; return; }
    if (c === '\r' && src[i + 1] === '\n') i++;
    if (src[i] === '\n') line++;
    i++;
  };
  // Reads an interpolated string section, starting just after ` or }
  const interp = (first) => {
    const start = line;
    for (;;) {
      const c = src[i];
      if (c === undefined || c === '\n') fail('A `string` is never closed', start);
      if (c === '\\') { escape(); continue; }
      if (c === '`') { i++; toks.push({ t: first ? 'string' : 'interpEnd', v: '`', line: start }); return; }
      if (c === '{') {
        if (src[i + 1] === '{') fail('Use \\{ to put a { inside a `string`');
        i++; braces.push('interp');
        toks.push({ t: first ? 'interpStart' : 'interpMid', v: '`{', line: start });
        return;
      }
      i++;
    }
  };

  if (src.startsWith('#!')) while (i < src.length && src[i] !== '\n') i++;
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (/\s/.test(c) || c === '﻿') { i++; continue; }
    if (c === '-' && src[i + 1] === '-') {
      i += 2;
      if (src[i] === '[' && /^\[=*\[/.test(src.slice(i, i + 64))) { longBracket(); continue; }
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    const at = line;
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z0-9_]+/.exec(src.slice(i, i + 400));
      i += m[0].length;
      toks.push({ t: KEYWORDS.has(m[0]) ? 'kw' : 'name', v: m[0], line: at });
      continue;
    }
    if (/\d/.test(c) || (c === '.' && /\d/.test(src[i + 1] || ''))) {
      const rest = src.slice(i, i + 200);
      const m = /^0[xX][0-9a-fA-F_]+/.exec(rest) || /^0[bB][01_]+/.exec(rest) || /^(\d[\d_]*)?(\.[\d_]*)?([eE][+-]?[\d_]+)?/.exec(rest);
      i += m[0].length;
      if (/[A-Za-z_]/.test(src[i] || '')) fail(`Malformed number near "${m[0]}${src[i]}"`);
      toks.push({ t: 'number', v: m[0], line: at });
      continue;
    }
    if (c === '"' || c === "'") {
      i++;
      for (;;) {
        const d = src[i];
        if (d === undefined || d === '\n') fail('String is never closed', at);
        if (d === '\\') { escape(); continue; }
        i++;
        if (d === c) break;
      }
      toks.push({ t: 'string', v: c, line: at });
      continue;
    }
    if (c === '`') { i++; interp(true); continue; }
    if (c === '[' && /^\[=*\[/.test(src.slice(i, i + 64))) { longBracket(); toks.push({ t: 'string', v: '[[', line: at }); continue; }
    if (c === '}' && braces.at(-1) === 'interp') { braces.pop(); i++; interp(false); continue; }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) {
      if (src.startsWith('!=', i)) fail('Use ~= for "not equal" in Luau, not !=');
      fail(`Unexpected character "${c}"`);
    }
    if (op === '{') braces.push('{');
    if (op === '}') braces.pop();
    i += op.length;
    toks.push({ t: 'op', v: op, line: at });
  }
  toks.push({ t: 'eof', v: 'end of script', line });
  return toks;
}

class Parser {
  constructor(toks) { this.toks = toks; this.p = 0; this.loops = 0; this.vararg = [true]; }
  get cur() { return this.toks[this.p]; }
  peek(n = 1) { return this.toks[Math.min(this.p + n, this.toks.length - 1)]; }
  is(v) { const c = this.cur; return (c.t === 'op' || c.t === 'kw') && c.v === v; }
  isName(v) { return this.cur.t === 'name' && this.cur.v === v; }
  next() { return this.toks[this.p++]; }
  accept(v) { if (this.is(v)) { this.p++; return true; } return false; }
  near() { return this.cur.t === 'eof' ? 'the end of the script' : `"${this.cur.v}"`; }
  fail(m, line = this.cur.line) { throw new LuauError(m, line); }
  expect(v, why) { if (!this.accept(v)) this.fail(`Expected "${v}"${why ? ' ' + why : ''}, got ${this.near()}`); }
  close(v, open, line) { if (!this.accept(v)) this.fail(`Expected "${v}" to close "${open}" from line ${line}, got ${this.near()}`); }
  name(what = 'a name') { if (this.cur.t !== 'name') this.fail(`Expected ${what}, got ${this.near()}`); return this.next(); }

  program() { this.block(); if (this.cur.t !== 'eof') this.fail(`Unexpected ${this.near()}`); }
  blockEnd() { const c = this.cur; return c.t === 'eof' || (c.t === 'kw' && ['end', 'else', 'elseif', 'until'].includes(c.v)); }
  block() {
    while (!this.blockEnd()) {
      const last = this.statement();
      this.accept(';');
      if (last) { if (!this.blockEnd()) this.fail(`Nothing can come after "${last}" in the same block, got ${this.near()}`); break; }
    }
  }
  loopBody() { this.loops++; this.block(); this.loops--; }

  statement() {
    const c = this.cur, line = c.line;
    if (c.t === 'op' && c.v === '@') { while (this.accept('@')) { if (this.accept('[')) { while (!this.accept(']')) { if (this.cur.t === 'eof') this.fail('Attribute is never closed'); this.next(); } } else this.name('an attribute'); } return this.statement(); }
    if (c.t === 'kw') switch (c.v) {
      case 'if': {
        this.next(); this.expr(); this.expect('then', 'after the condition'); this.block();
        while (this.is('elseif')) { this.next(); this.expr(); this.expect('then', 'after the condition'); this.block(); }
        if (this.accept('else')) this.block();
        this.close('end', 'if', line); return;
      }
      case 'while': this.next(); this.expr(); this.expect('do', 'after the condition'); this.loopBody(); this.close('end', 'while', line); return;
      case 'do': this.next(); this.block(); this.close('end', 'do', line); return;
      case 'repeat': this.next(); this.loopBody(); this.close('until', 'repeat', line); this.expr(); return;
      case 'for': {
        this.next(); this.binding();
        if (this.accept('=')) { this.expr(); this.expect(',', 'between the start and end of the loop'); this.expr(); if (this.accept(',')) this.expr(); }
        else { while (this.accept(',')) this.binding(); this.expect('in', 'or "=" in the for loop'); this.exprList(); }
        this.expect('do', 'after the for loop'); this.loopBody(); this.close('end', 'for', line); return;
      }
      case 'function': {
        this.next(); this.name('a function name');
        while (this.accept('.')) this.name();
        if (this.accept(':')) this.name('a method name');
        this.funcBody(line); return;
      }
      case 'local': {
        this.next();
        if (this.is('function')) { this.next(); this.name('a function name'); this.funcBody(line); return; }
        do this.binding(); while (this.accept(','));
        if (this.accept('=')) this.exprList();
        return;
      }
      case 'return': this.next(); if (!this.blockEnd() && !this.is(';')) this.exprList(); return 'return';
      case 'break': this.next(); if (!this.loops) this.fail('"break" can only be used inside a loop', line); return 'break';
    }
    if (c.t === 'name') {
      const n = this.peek();
      if (c.v === 'continue' && !(n.t === 'op' && ['=', '.', '(', '[', ':', ','].includes(n.v)) && !COMPOUND.has(n.v) && n.t !== 'string') {
        this.next(); if (!this.loops) this.fail('"continue" can only be used inside a loop', line); return 'continue';
      }
      if (c.v === 'const' && (n.t === 'name' || (n.t === 'kw' && n.v === 'function'))) {
        this.next();
        if (this.is('function')) { this.next(); this.name('a function name'); this.funcBody(line); return; }
        do this.binding(); while (this.accept(','));
        this.expect('=', 'because a const needs a value'); this.exprList(); return;
      }
      if (c.v === 'export' && n.t === 'name' && n.v === 'type') { this.next(); this.typeAlias(); return; }
      if (c.v === 'type' && (n.t === 'name' || (n.t === 'kw' && n.v === 'function'))) { this.typeAlias(); return; }
    }
    const kind = this.suffixed();
    if (this.is('=') || this.is(',')) {
      if (kind !== 'var') this.fail('This cannot be assigned to', line);
      while (this.accept(',')) if (this.suffixed() !== 'var') this.fail('This cannot be assigned to', line);
      this.expect('=', 'in the assignment'); this.exprList(); return;
    }
    if (this.cur.t === 'op' && COMPOUND.has(this.cur.v)) {
      if (kind !== 'var') this.fail('This cannot be assigned to', line);
      this.next(); this.expr(); return;
    }
    if (kind !== 'call') {
      if (this.is('+') && this.peek().v === '+') this.fail('Luau has no ++, use += 1');
      this.fail(`Incomplete statement near ${this.near()}: expected an assignment or a function call`, this.cur.t === 'eof' ? line : this.cur.line);
    }
  }
  typeAlias() {
    this.next();
    if (this.is('function')) { const l = this.next().line; this.name(); this.funcBody(l); return; }
    this.name('a type name'); if (this.is('<')) this.generics(true); this.expect('=', 'in the type'); this.type();
  }
  binding() { this.name('a variable name'); if (this.accept(':')) this.type(); if (this.is('<') && this.peek().t === 'name') { this.next(); this.next(); this.expect('>'); } }
  generics(defaults) {
    this.expect('<');
    do { this.name('a type name'); this.accept('...'); if (defaults && this.accept('=')) this.typeOrPack(); } while (this.accept(','));
    this.expect('>');
  }
  funcBody(line) {
    if (this.is('<')) this.generics(false);
    this.expect('(', 'to start the function parameters');
    let va = false;
    if (!this.is(')')) do {
      if (this.accept('...')) { va = true; if (this.accept(':')) { this.type(); this.accept('...'); } break; }
      this.binding();
    } while (this.accept(','));
    this.expect(')', 'after the function parameters');
    if (this.accept(':')) this.typeOrPack();
    const loops = this.loops; this.loops = 0; this.vararg.push(va);
    this.block();
    this.loops = loops; this.vararg.pop();
    this.close('end', 'function', line);
  }
  exprList() { do this.expr(); while (this.accept(',')); }
  expr(limit = 0) {
    if (this.is('not') || this.is('-') || this.is('#')) { this.next(); this.expr(8); }
    else if (this.is('!')) this.fail('Use "not" instead of "!"');
    else { this.simple(); }
    while (this.accept('::')) this.type();
    for (;;) {
      const c = this.cur, b = (c.t === 'op' || c.t === 'kw') && Object.hasOwn(BINARY, c.v) ? BINARY[c.v] : null;
      if (!b || b[0] <= limit) return;
      this.next(); this.expr(b[1]);
    }
  }
  simple() {
    const c = this.cur;
    if (c.t === 'number' || c.t === 'string') { this.next(); return; }
    if (c.t === 'interpStart') { this.interpolated(); return; }
    if (c.t === 'kw') {
      if (c.v === 'nil' || c.v === 'true' || c.v === 'false') { this.next(); return; }
      if (c.v === 'function') { this.next(); this.funcBody(c.line); return; }
      if (c.v === 'if') {
        this.next(); this.expr(); this.expect('then', 'in the if expression'); this.expr();
        while (this.accept('elseif')) { this.expr(); this.expect('then', 'in the if expression'); this.expr(); }
        this.expect('else', 'in the if expression'); this.expr(); return;
      }
    }
    if (this.is('...')) { if (!this.vararg.at(-1)) this.fail('"..." can only be used in a function that accepts it'); this.next(); return; }
    if (this.is('{')) { this.table(); return; }
    this.suffixed();
  }
  interpolated() {
    this.next();
    for (;;) {
      this.expr();
      if (this.cur.t === 'interpMid') { this.next(); continue; }
      if (this.cur.t === 'interpEnd') { this.next(); return; }
      this.fail(`Expected } inside the \`string\`, got ${this.near()}`);
    }
  }
  table() {
    const line = this.cur.line; this.expect('{');
    while (!this.is('}')) {
      if (this.accept('[')) { this.expr(); this.expect(']'); this.expect('=', 'in the table'); this.expr(); }
      else if (this.cur.t === 'name' && this.peek().t === 'op' && this.peek().v === '=') { this.next(); this.next(); this.expr(); }
      else this.expr();
      if (!this.accept(',') && !this.accept(';')) break;
    }
    this.close('}', '{', line);
  }
  callArgs() {
    const c = this.cur;
    if (c.t === 'string') { this.next(); return true; }
    if (c.t === 'interpStart') { this.interpolated(); return true; }
    if (this.is('{')) { this.table(); return true; }
    if (this.is('(')) { this.next(); if (!this.is(')')) this.exprList(); this.close(')', '(', c.line); return true; }
    return false;
  }
  suffixed() {
    let kind;
    const c = this.cur;
    if (c.t === 'name') { this.next(); kind = 'var'; }
    else if (this.accept('(')) { this.expr(); this.close(')', '(', c.line); kind = 'paren'; }
    else this.fail(`Unexpected ${this.near()}`);
    for (;;) {
      if (this.accept('.')) { this.name('a property name after "."'); kind = 'var'; }
      else if (this.is('[')) { const l = this.next().line; this.expr(); this.close(']', '[', l); kind = 'var'; }
      else if (this.is(':')) { this.next(); this.name('a method name after ":"'); if (!this.callArgs()) this.fail(`Expected "(" to call the method, got ${this.near()}`); kind = 'call'; }
      else if (this.callArgs()) kind = 'call';
      else return kind;
    }
  }

  // Types
  typeOrPack() {
    if (this.is('...')) { this.next(); this.type(); return; }
    this.type(); this.accept('...');
  }
  type() {
    this.accept('|') || this.accept('&');
    this.typeAtom();
    for (;;) {
      if (this.accept('?')) continue;
      if (this.accept('|') || this.accept('&')) { this.typeAtom(); continue; }
      return;
    }
  }
  typeAtom() {
    const c = this.cur;
    if (c.t === 'string') { this.next(); return; }
    if (this.is('nil') || this.is('true') || this.is('false')) { this.next(); return; }
    if (this.is('{')) {
      this.next();
      while (!this.is('}')) {
        if ((this.isName('read') || this.isName('write')) && (this.peek().t === 'name' || this.peek().v === '[')) this.next();
        if (this.is('[')) { this.next(); this.type(); this.expect(']'); this.expect(':'); this.type(); }
        else if (this.cur.t === 'name' && this.peek().t === 'op' && this.peek().v === ':') { this.next(); this.next(); this.type(); }
        else this.type();
        if (!this.accept(',') && !this.accept(';')) break;
      }
      this.close('}', '{', c.line); return;
    }
    if (this.is('<')) this.generics(false);
    if (this.is('(')) {
      this.next();
      if (!this.is(')')) do {
        if (this.accept('...')) { this.type(); break; }
        if (this.cur.t === 'name' && this.peek().t === 'op' && this.peek().v === ':') { this.next(); this.next(); }
        this.type(); this.accept('...');
      } while (this.accept(','));
      this.close(')', '(', c.line);
      if (this.accept('->')) this.typeOrPack();
      return;
    }
    const n = this.name('a type');
    if (n.v === 'typeof' && this.is('(')) { this.next(); this.expr(); this.expect(')'); return; }
    if (this.accept('.')) this.name('a type name');
    if (this.accept('<')) {
      if (!this.is('>')) do this.typeOrPack(); while (this.accept(','));
      if (this.is('>=')) { this.cur.v = '='; return; }
      this.expect('>');
    }
  }
}

/** Returns null when the script is fine, or { line, message } for the first mistake. */
export function checkLuau(source) {
  try { new Parser(tokenize(String(source))).program(); return null; }
  catch (e) {
    if (e instanceof LuauError) return { line: e.line, message: e.message };
    if (e instanceof RangeError) return { line: 1, message: 'Script is nested too deeply to check' };
    throw e;
  }
}
