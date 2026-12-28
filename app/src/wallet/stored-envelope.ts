// The envelope of a record the wallet keeps in the device's storage: one JSON
// object whose first field is the version of the record's format, followed by
// the fields of the record's body, for example
//
//   {"version":1,"records":{…}}      most stores
//   {"v":1,"pending":[…]}            the stores that spell the field `v`
//
// One reader and one writer for every store that keeps such a record, so that
// each store states its format (the spelling of the version field, the version
// it reads and writes, and the cleaning of the body) and nothing else.
//
// What the reader answers is a small closed set of outcomes: nothing is
// stored, the record was read (with the body the store's own cleaning made of
// it), or the record cannot be read, with the reason. What a store does with
// each outcome (show nothing, refuse to write, fall back to a default) is the
// store's own decision and is written in the store, not here.
//
// The writer puts the version field first and the body's fields after it in
// the order the store gives them, and serialises with JSON.stringify, so that
// the same state gives the same stored text whichever store writes it.
//
// This module imports nothing. It never reaches the storage itself: a store
// hands the reader a function that reads its stored text, and writes the text
// that encodeEnvelope returns through the storage seam (store-keys.ts).

/** How a store spells the field that holds its record's version. */
export type EnvelopeVersionField = 'version' | 'v';

/** The part of a format the writer needs: the spelling of the version field and the version written. */
export interface EnvelopeHeader {
  /** The field that holds the version, as the store has always spelled it on disk. */
  readonly versionField: EnvelopeVersionField;
  /** The version this build reads and writes. */
  readonly version: number;
}

/** A store's format: its header and the cleaning of a body this build can read. */
export interface EnvelopeFormat<Body> extends EnvelopeHeader {
  /**
   * The store's own cleaning. It receives the whole parsed object (the version
   * field included, so that a store which allows no other field can say so),
   * only once the object is a plain object whose version field holds exactly
   * `version`, and returns the body the store works with, or null when the
   * record's shape is not one this build can read. A throw is not caught here.
   */
  readonly clean: (envelope: Record<string, unknown>) => Body | null;
}

/** Why a stored record cannot be read. */
export type EnvelopeUnreadableReason =
  /** Reading the stored text failed (readEnvelope only). */
  | 'storage'
  /** The stored text is not JSON. */
  | 'not-json'
  /** The JSON is not a plain object (null, an array, a string, a number, a boolean). */
  | 'not-an-object'
  /** The version field is missing, or holds anything but exactly the format's version. */
  | 'version'
  /** The store's cleaning refused the record's shape. */
  | 'shape';

/** What a read of a stored record found. */
export type EnvelopeRead<Body> =
  | { readonly state: 'absent' }
  | { readonly state: 'read'; readonly body: Body }
  | { readonly state: 'unreadable'; readonly reason: EnvelopeUnreadableReason };

/**
 * Reads the stored text `text` (null when nothing is stored) in the format
 * `format`. Never throws, unless the store's cleaning throws.
 *
 * The checks run in this order, and the first that fails gives the reason:
 * the text parses as JSON; the JSON is a plain object; its version field,
 * under the format's spelling only, holds exactly the format's version (the
 * other spelling is not looked at); the store's cleaning returns a body.
 */
export function parseEnvelope<Body>(text: string | null, format: EnvelopeFormat<Body>): EnvelopeRead<Body> {
  if (text === null) return { state: 'absent' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { state: 'unreadable', reason: 'not-json' };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { state: 'unreadable', reason: 'not-an-object' };
  }
  const envelope = parsed as Record<string, unknown>;
  if (envelope[format.versionField] !== format.version) return { state: 'unreadable', reason: 'version' };
  const body = format.clean(envelope);
  if (body === null) return { state: 'unreadable', reason: 'shape' };
  return { state: 'read', body };
}

/**
 * Reads a stored record through `read` (the store's own read of its key
 * through the storage seam) and parses it as parseEnvelope does. A read that
 * fails, by a rejected promise or a throw, answers unreadable with the reason
 * 'storage', so that a store which must never write over a record it could
 * not see can tell this case apart. Never rejects, unless the store's
 * cleaning throws.
 */
export async function readEnvelope<Body>(
  read: () => Promise<string | null>,
  format: EnvelopeFormat<Body>,
): Promise<EnvelopeRead<Body>> {
  let text: string | null;
  try {
    text = await read();
  } catch {
    return { state: 'unreadable', reason: 'storage' };
  }
  return parseEnvelope(text, format);
}

/** True for a property name that JavaScript orders before every other (an array index such as "0"). */
function isIndexName(name: string): boolean {
  return /^(0|[1-9][0-9]*)$/.test(name) && Number(name) < 4294967295;
}

/**
 * The stored text of a record: the version field first, under the header's
 * spelling, then each field of `fields` in its own order, serialised by
 * JSON.stringify exactly as a store that wrote
 * `JSON.stringify({ version: 1, a, b })` itself would. A field that is
 * undefined is left out, as JSON.stringify leaves it out.
 *
 * Refuses (throws a TypeError) a field named like either spelling of the
 * version field, which would change or repeat the version, and a field named
 * like an array index, which JavaScript would put before the version field.
 * Both are mistakes in the calling store, never something stored data causes.
 */
export function encodeEnvelope(header: EnvelopeHeader, fields: Readonly<Record<string, unknown>>): string {
  const out: Record<string, unknown> = { [header.versionField]: header.version };
  for (const name of Object.keys(fields)) {
    if (name === 'version' || name === 'v' || isIndexName(name)) {
      throw new TypeError(`encodeEnvelope: the body may not have a field named "${name}".`);
    }
    out[name] = fields[name];
  }
  return JSON.stringify(out);
}
