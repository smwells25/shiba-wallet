// How the shop reads a request's declaration of the Personal Agent Protocol's
// Operations extension (phase 32, slice p32-6c).
//
// What the protocol says (version 1.0 of the specification and version 3 of
// the Operations extension, read in the protocol's repository at commit
// b34f347ff3db8d9403cde67292febe4699620a71):
//
//  - "A Personal Agent that supports this extension declares it in
//    `Poppy-Extensions`", with the example value `"operations";v="3"`
//    (content/versions/1.0/extensions/operations.mdx, lines 51-56).
//  - "The extension is used only when the Company lists `operations` with
//    `version` `"3"` and the request declares that version. [...] A Company
//    MUST NOT return operations in response to a request that doesn't
//    declare it. It handles approval itself, [...] or refuses the request
//    with `extension_required` and `extension` set to `operations`"
//    (operations.mdx, lines 62-66).
//  - `Poppy-Extensions` is "an RFC 9651 List of Strings, each the name of an
//    extension in the chosen document, with the version it uses as a String
//    in the `v` parameter. Without `Poppy-Extensions`, or when it fails to
//    parse (RFC 9651 §4.2), the request declares no extensions"
//    (content/versions/1.0/spec.mdx, lines 406-409).
//  - "Personal Agents and Companies MUST ignore extensions and versions they
//    don't support and fields they don't recognize" (spec.mdx, lines
//    360-361).
//
// So a request declares version 3 of the extension exactly when its
// Poppy-Extensions value parses as an RFC 9651 List and one member of that
// List is the String "operations" whose parameter `v` is the String "3".
// Anything else declares nothing the shop uses: no header, a value that does
// not parse, "operations" with another version, "operations" written as a
// Token rather than a String, or a version written as an Integer rather than
// a String. Other members (other extensions) are ignored.
//
// The reader below follows the parsing algorithms of RFC 9651 section 4.2
// (lists, inner lists, items, parameters, keys, integers and decimals,
// strings, tokens, byte sequences, booleans, dates and display strings). It
// was written without the RFC's text at hand; on 2026-12-20 it was then
// compared, step by step, with the text of sections 4.2, 4.2.1 to 4.2.1.2
// and 4.2.3.1 to 4.2.10 as published at rfc-editor.org, and no difference
// was found other than the simplification named below. Its behaviour on the
// RFC 8941 subset is also compared, in checks/check-agent-operations.mjs,
// with an independent implementation (the structured-headers package
// already installed under app/node_modules).
// Where it could be either, it is strict: a value it cannot read declares
// nothing, which the protocol's text allows ("when it fails to parse"). One
// simplification: a byte sequence's content is checked for base64
// characters only and is not decoded (the shop never uses one).

/** The request header that carries the declaration (spec 3.4). */
export const POPPY_EXTENSIONS_HEADER = 'Poppy-Extensions';

/** The extension's name and the version the shop implements (Operations 2). */
export const OPERATIONS_EXTENSION = 'operations';
export const OPERATIONS_VERSION = '3';

class SfParseError extends Error {}

function fail(message) {
  throw new SfParseError(message);
}

const DIGIT = /^[0-9]$/;
const ALPHA = /^[A-Za-z]$/;
const LCALPHA = /^[a-z]$/;
const KEY_CHAR = /^[a-z0-9_\-.*]$/;
const TOKEN_CHAR = /^[!#$%&'*+\-.^_`|~0-9A-Za-z:/]$/;
const BASE64_CHAR = /^[A-Za-z0-9+/=]$/;
const LCHEX = /^[0-9a-f]$/;

/**
 * Parses an RFC 9651 List (section 4.2, with field type "list"). Returns an
 * array of members, each { inner: false, value, params } or
 * { inner: true, items: [{ value, params }], params }, where a value is
 * { type, value } and params is a Map from key to value. Throws on anything
 * the RFC's algorithm fails on.
 */
export function parseSfList(text) {
  if (typeof text !== 'string') fail('The field value is not a string.');
  for (const ch of text) if (ch.charCodeAt(0) > 0x7f) fail('The field value is not ASCII.');
  const s = text;
  let i = 0;
  const peek = () => s[i];
  const empty = () => i >= s.length;

  const discardSp = () => {
    while (s[i] === ' ') i += 1;
  };
  const discardOws = () => {
    while (s[i] === ' ' || s[i] === '\t') i += 1;
  };

  function parseKey() {
    const first = peek();
    if (first === undefined || !(LCALPHA.test(first) || first === '*')) fail(`A key must start with a lower-case letter or "*" (position ${i}).`);
    let key = '';
    while (!empty() && KEY_CHAR.test(peek())) key += s[i++];
    return key;
  }

  function parseNumber() {
    let type = 'integer';
    let sign = 1n;
    let number = '';
    if (peek() === '-') {
      i += 1;
      sign = -1n;
    }
    if (empty()) fail('A number is empty.');
    if (!DIGIT.test(peek())) fail(`A number must start with a digit (position ${i}).`);
    while (!empty()) {
      const ch = s[i];
      if (DIGIT.test(ch)) {
        number += ch;
        i += 1;
      } else if (type === 'integer' && ch === '.') {
        if (number.length > 12) fail('A decimal has more than 12 digits before its point.');
        number += ch;
        i += 1;
        type = 'decimal';
      } else {
        break;
      }
      if (type === 'integer' && number.length > 15) fail('An integer has more than 15 digits.');
      if (type === 'decimal' && number.length > 16) fail('A decimal is longer than 16 characters.');
    }
    if (type === 'integer') return { type: 'integer', value: sign * BigInt(number) };
    if (number.endsWith('.')) fail('A decimal ends with its point.');
    if (number.split('.')[1].length > 3) fail('A decimal has more than 3 digits after its point.');
    return { type: 'decimal', value: (sign < 0n ? '-' : '') + number };
  }

  function parseString() {
    i += 1; // the opening DQUOTE
    let out = '';
    while (!empty()) {
      const ch = s[i++];
      if (ch === '\\') {
        if (empty()) fail('A string ends inside an escape.');
        const next = s[i++];
        if (next !== '"' && next !== '\\') fail('A string has a backslash that escapes neither a quote nor a backslash.');
        out += next;
      } else if (ch === '"') {
        return { type: 'string', value: out };
      } else if (ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) > 0x7e) {
        fail('A string holds a character outside printable ASCII.');
      } else {
        out += ch;
      }
    }
    return fail('A string is not terminated.');
  }

  function parseToken() {
    let out = '';
    while (!empty() && TOKEN_CHAR.test(peek())) out += s[i++];
    return { type: 'token', value: out };
  }

  function parseByteSequence() {
    i += 1; // the opening ":"
    const end = s.indexOf(':', i);
    if (end < 0) fail('A byte sequence is not terminated.');
    const content = s.slice(i, end);
    i = end + 1;
    for (const ch of content) if (!BASE64_CHAR.test(ch)) fail('A byte sequence holds a character that is not base64.');
    return { type: 'bytes', value: content };
  }

  function parseBoolean() {
    i += 1; // the "?"
    const ch = s[i++];
    if (ch === '1') return { type: 'boolean', value: true };
    if (ch === '0') return { type: 'boolean', value: false };
    return fail('A boolean must be ?0 or ?1.');
  }

  function parseDate() {
    i += 1; // the "@"
    const number = parseNumber();
    if (number.type !== 'integer') fail('A date must be an integer.');
    return { type: 'date', value: number.value };
  }

  function parseDisplayString() {
    i += 1; // the "%"
    if (peek() !== '"') fail('A display string must start with %".');
    i += 1;
    const bytes = [];
    while (!empty()) {
      const ch = s[i++];
      const code = ch.charCodeAt(0);
      if (code < 0x20 || code > 0x7e) fail('A display string holds a character outside printable ASCII.');
      if (ch === '%') {
        const hex = s.slice(i, i + 2);
        if (hex.length !== 2 || !LCHEX.test(hex[0]) || !LCHEX.test(hex[1])) fail('A display string has a bad percent escape.');
        bytes.push(parseInt(hex, 16));
        i += 2;
      } else if (ch === '"') {
        try {
          return { type: 'displaystring', value: new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes)) };
        } catch {
          return fail('A display string is not valid UTF-8.');
        }
      } else {
        bytes.push(code);
      }
    }
    return fail('A display string is not terminated.');
  }

  function parseBareItem() {
    const ch = peek();
    if (ch === undefined) fail('An item is missing.');
    if (ch === '-' || DIGIT.test(ch)) return parseNumber();
    if (ch === '"') return parseString();
    if (ALPHA.test(ch) || ch === '*') return parseToken();
    if (ch === ':') return parseByteSequence();
    if (ch === '?') return parseBoolean();
    if (ch === '@') return parseDate();
    if (ch === '%') return parseDisplayString();
    return fail(`An item starts with a character no item starts with (position ${i}).`);
  }

  function parseParameters() {
    const params = new Map();
    while (!empty()) {
      if (peek() !== ';') break;
      i += 1;
      discardSp();
      const key = parseKey();
      let value = { type: 'boolean', value: true };
      if (peek() === '=') {
        i += 1;
        value = parseBareItem();
      }
      params.set(key, value);
    }
    return params;
  }

  function parseItem() {
    const value = parseBareItem();
    return { value, params: parseParameters() };
  }

  function parseInnerList() {
    i += 1; // the "("
    const items = [];
    while (!empty()) {
      discardSp();
      if (peek() === ')') {
        i += 1;
        return { inner: true, items, params: parseParameters() };
      }
      items.push(parseItem());
      if (peek() !== ' ' && peek() !== ')') fail('An inner list expects a space or ")" after each item.');
    }
    return fail('An inner list is not terminated.');
  }

  discardSp();
  const members = [];
  while (!empty()) {
    members.push(peek() === '(' ? parseInnerList() : { inner: false, ...parseItem() });
    discardOws();
    if (empty()) break;
    if (s[i] !== ',') fail(`A list expects a comma between members (position ${i}).`);
    i += 1;
    discardOws();
    if (empty()) fail('A list ends with a comma.');
  }
  return members;
}

/**
 * Whether a request's Poppy-Extensions value declares version 3 of the
 * Operations extension. `value` is the header's value as Node gives it (one
 * string, field lines joined with ", "), or undefined when the request has
 * none. Never throws: a value that does not parse declares nothing.
 */
export function declaresOperations(value) {
  if (value === undefined) return false;
  let members;
  try {
    members = parseSfList(value);
  } catch (error) {
    if (error instanceof SfParseError) return false;
    throw error;
  }
  return members.some((member) => {
    if (member.inner || member.value.type !== 'string' || member.value.value !== OPERATIONS_EXTENSION) return false;
    const version = member.params.get('v');
    return version !== undefined && version.type === 'string' && version.value === OPERATIONS_VERSION;
  });
}
