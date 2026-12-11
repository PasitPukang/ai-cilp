import { XMLParser, XMLValidator } from 'fast-xml-parser';
import type { CharacterRig } from '@clip/core';

export const SVG_REJECTED_MESSAGE = 'SVG ที่ได้ไม่ปลอดภัยหรือไม่สมบูรณ์';

/** Thrown for any fragment that is malformed or uses anything outside the allowlist. */
export class SvgRejectedError extends Error {
  constructor(
    /** What was wrong, e.g. `element <script>` (English; fed back to the LLM on retry). */
    public readonly detail: string,
    /** Path of the offending part inside a rig, set by sanitizeRig. */
    public readonly path?: (string | number)[],
  ) {
    super(SVG_REJECTED_MESSAGE);
    this.name = 'SvgRejectedError';
  }
}

export const ALLOWED_ELEMENTS: ReadonlySet<string> = new Set([
  'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'defs',
  'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask', 'title', 'desc',
]);

export const ALLOWED_ATTRIBUTES: ReadonlySet<string> = new Set([
  'id', 'class', 'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'width', 'height',
  'points', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray',
  'stroke-opacity', 'fill-opacity', 'fill-rule', 'opacity', 'transform', 'offset', 'stop-color',
  'stop-opacity', 'gradientUnits', 'gradientTransform', 'clip-path', 'mask', 'clipPathUnits',
  'maskUnits', 'style',
]);

const TEXT_ELEMENTS = new Set(['title', 'desc']);
const WRAP_OPEN = '<svg xmlns="http://www.w3.org/2000/svg">';
const WRAP_CLOSE = '</svg>';

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  processEntities: true,
  trimValues: false,
});

/** Decode numeric character references so `&#x6a;avascript:` cannot hide from the checks. */
function decodeNumericEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);?/gi, (_, h: string) => safeFromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, d: string) => safeFromCodePoint(parseInt(d, 10)));
}
function safeFromCodePoint(n: number): string {
  return n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
}

/** Lowercased with all whitespace/control characters removed. */
const squash = (s: string) => s.replace(/[\s\u0000-\u001f\u007f]+/g, '').toLowerCase();

function checkValue(attr: string, raw: string): void {
  const value = decodeNumericEntities(raw);
  const squashed = squash(value);
  if (squashed.includes('javascript:')) throw new SvgRejectedError(`javascript: in attribute ${attr}`);
  for (const m of value.matchAll(/url\(\s*(['"]?)\s*([^)]*)/gi)) {
    if (!m[2].trim().startsWith('#')) throw new SvgRejectedError(`url() to a non-# target in attribute ${attr}`);
  }
  if (attr === 'mask' || attr === 'clip-path') {
    if (!/^(none|url\(\s*#[^)\s'"]+\s*\))$/.test(value.trim())) {
      throw new SvgRejectedError(`attribute ${attr} must be none or url(#id)`);
    }
  } else if (attr === 'transform' || attr === 'gradientTransform') {
    for (const m of value.matchAll(/([a-z][a-z0-9-]*)\s*\(/gi)) {
      if (!TRANSFORM_FUNCTIONS.has(m[1])) throw new SvgRejectedError(`function ${m[1]}() is not allowed in attribute ${attr}`);
    }
  } else if (!UNCHECKED_VALUE_ATTRIBUTES.has(attr) && attr !== 'style') {
    checkCssValue(attr, value);
  }
  if (attr === 'style') {
    if (squashed.includes('@import')) throw new SvgRejectedError('@import in attribute style');
    if (squashed.includes('expression(')) throw new SvgRejectedError('expression() in attribute style');
    if (value.includes('\\')) throw new SvgRejectedError('CSS escape in attribute style');
    if (value.includes('/*')) throw new SvgRejectedError('CSS comment in attribute style');
    checkStyle(value);
  }
}

export const ALLOWED_STYLE_PROPERTIES: ReadonlySet<string> = new Set([
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin',
  'stroke-dasharray', 'stroke-opacity', 'opacity', 'stop-color', 'stop-opacity',
]);
const ALLOWED_CSS_FUNCTIONS = new Set(['url', 'rgb', 'rgba', 'hsl', 'hsla']);

const TRANSFORM_FUNCTIONS = new Set(['translate', 'rotate', 'scale', 'matrix', 'skewX', 'skewY']);
// Geometry/identifier attributes whose values are not CSS values.
const UNCHECKED_VALUE_ATTRIBUTES = new Set(['d', 'points', 'id']);

/** Presentation-attribute values: unquoted, and only safe functions (no image-set(), path(), ...). */
function checkCssValue(attr: string, val: string): void {
  if (/['"]/.test(val)) throw new SvgRejectedError(`quoted value in attribute ${attr}`);
  for (const m of val.matchAll(/([a-z][a-z0-9-]*)\s*\(/gi)) {
    if (!ALLOWED_CSS_FUNCTIONS.has(m[1].toLowerCase())) throw new SvgRejectedError(`CSS function ${m[1]}() is not allowed in attribute ${attr}`);
  }
}

/** style="" may only set paint/stroke properties, with unquoted values and safe functions. */
function checkStyle(value: string): void {
  for (const decl of value.split(';')) {
    if (decl.trim() === '') continue;
    const colon = decl.indexOf(':');
    if (colon < 0) throw new SvgRejectedError('malformed declaration in attribute style');
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const val = decl.slice(colon + 1);
    if (!ALLOWED_STYLE_PROPERTIES.has(prop)) throw new SvgRejectedError(`style property ${prop} is not allowed`);
    if (/['"]/.test(val)) throw new SvgRejectedError('quoted value in attribute style');
    for (const m of val.matchAll(/([a-z][a-z0-9-]*)\s*\(/gi)) {
      if (!ALLOWED_CSS_FUNCTIONS.has(m[1].toLowerCase())) throw new SvgRejectedError(`CSS function ${m[1]}() is not allowed in style`);
    }
  }
}

type Node = Record<string, unknown>;

function walk(nodes: unknown, parent: string | null): void {
  if (!Array.isArray(nodes)) return;
  for (const node of nodes as Node[]) {
    for (const key of Object.keys(node)) {
      if (key === ':@') continue;
      if (key === '#text') {
        const text = String(node[key]);
        if (text.trim() !== '' && !(parent && TEXT_ELEMENTS.has(parent))) {
          throw new SvgRejectedError('text content outside <title>/<desc>');
        }
        if (squash(decodeNumericEntities(text)).includes('javascript:')) throw new SvgRejectedError('javascript: in text');
        continue;
      }
      if (!ALLOWED_ELEMENTS.has(key)) throw new SvgRejectedError(`element <${key}> is not allowed`);
      const attrs = (node[':@'] ?? {}) as Record<string, unknown>;
      for (const [name, value] of Object.entries(attrs)) {
        const attr = name.replace(/^@_/, '');
        if (!ALLOWED_ATTRIBUTES.has(attr)) throw new SvgRejectedError(`attribute ${attr} is not allowed on <${key}>`);
        checkValue(attr, String(value));
      }
      walk(node[key], key);
    }
  }
}

/**
 * Validates an SVG fragment (the children of an <svg>) against an element/attribute allowlist.
 * Returns the fragment unchanged when clean, otherwise throws SvgRejectedError.
 */
export function sanitizeSvgFragment(fragment: string): string {
  // Comments are rejected too: XML and HTML disagree on where a comment ends (`<!-->`, `--!>`),
  // so a "comment" can hide markup that a browser would execute.
  if (fragment.includes('<!') || fragment.includes('<?')) {
    throw new SvgRejectedError('comments, DOCTYPE, CDATA and processing instructions are not allowed');
  }
  // Only XML's predefined and numeric references; named HTML references (&lpar; &colon; ...) hide payloads.
  if (/&(?!(amp|lt|gt|quot|apos|#\d+|#[xX][0-9a-fA-F]+);)/.test(fragment)) {
    throw new SvgRejectedError('unsupported character reference (only &amp; &lt; &gt; &quot; &apos; and numeric)');
  }
  const wrapped = WRAP_OPEN + fragment + WRAP_CLOSE;
  const valid = XMLValidator.validate(wrapped);
  if (valid !== true) throw new SvgRejectedError(`malformed XML: ${valid.err.msg}`);
  let tree: unknown;
  try {
    tree = parser.parse(wrapped);
  } catch (e) {
    throw new SvgRejectedError(`malformed XML: ${(e as Error).message}`);
  }
  // The wrapper is the only root; its children are the fragment.
  const root = (tree as Node[])[0];
  walk(root?.svg, 'svg');
  return fragment;
}

export type RigViolation = { path: (string | number)[]; detail: string };

function* rigParts(rig: CharacterRig): Generator<{ path: (string | number)[]; svg: string }> {
  for (const [bone, p] of Object.entries(rig.bones)) {
    if (p) yield { path: ['bones', bone, 'svg'], svg: p.svg };
  }
  for (const [e, svg] of Object.entries(rig.face.eyes)) yield { path: ['face', 'eyes', e], svg };
  for (const [e, svg] of Object.entries(rig.face.brows)) yield { path: ['face', 'brows', e], svg };
  for (let i = 0; i < rig.face.mouths.length; i++) yield { path: ['face', 'mouths', i], svg: rig.face.mouths[i] };
  if (rig.face.tongue !== undefined) yield { path: ['face', 'tongue'], svg: rig.face.tongue };
}

/** Every rejected part of a rig (empty when the rig is clean). */
export function findRigViolations(rig: CharacterRig): RigViolation[] {
  const out: RigViolation[] = [];
  for (const { path, svg } of rigParts(rig)) {
    try {
      sanitizeSvgFragment(svg);
    } catch (e) {
      if (!(e instanceof SvgRejectedError)) throw e;
      out.push({ path, detail: e.detail });
    }
  }
  return out;
}

/** Sanitizes every bone svg and face part; throws SvgRejectedError (with `path`) on the first bad one. */
export function sanitizeRig(rig: CharacterRig): CharacterRig {
  const [first] = findRigViolations(rig);
  if (first) throw new SvgRejectedError(first.detail, first.path);
  return rig;
}
