import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFName,
  PDFRawStream,
  PDFString,
  type PDFPage,
} from 'pdf-lib';
import { pageGeometry, type PdfBox } from '../pageGeometry';
import { requireContent as check, textMetrics } from './textMetrics';

const key = PDFName.of;
type Checkpoint = () => Promise<void>;
type Matrix = [number, number, number, number, number, number];
const identity: Matrix = [1, 0, 0, 1, 0, 0];
function concat([a, b, c, d, e, f]: Matrix, [u, v, w, z, x, y]: Matrix): Matrix {
  return [a * u + c * v, b * u + d * v, a * w + c * z, b * w + d * z, a * x + c * y + e, b * x + d * y + f];
}

// Bound only the decoded drawing instructions, never image or font streams.
// Read in chunks so a fallback task can yield between inflate operations.
async function instructions(page: PDFPage, checkpoint?: Checkpoint) {
  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray() : [contents];
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (const ref of streams) {
    if (checkpoint) await checkpoint();
    const stream = page.doc.context.lookup(ref);
    check(stream instanceof PDFRawStream, 'Invalid page contents.');
    const filter = stream.dict.lookup(key('Filter'));
    check(
      !stream.dict.has(key('F')) &&
        !stream.dict.has(key('DecodeParms')) &&
        (!filter ||
          filter === key('FlateDecode') ||
          (filter instanceof PDFArray && filter.size() === 1 && filter.lookup(0) === key('FlateDecode'))),
      'Unsupported page content compression.',
    );
    const decoder = decodePDFRawStream(stream);
    let size = 2048;
    for (;;) {
      const data = decoder.getBytes(size);
      if (!data.length) break;
      total += data.length;
      check(total <= 16 * 1024 * 1024, 'Page drawing instructions exceed the inspection budget.');
      chunks.push(new Uint8Array(data));
      if (data.length < size) break;
      size = 65536;
      if (checkpoint) await checkpoint();
    }
  }
  if (chunks.length === 1) return chunks[0];
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

const space = /[\0\t\n\f\r ]/;
const boundary = /[\0\t\n\f\r ()<>[\]{}/%]/;
// PDF names can use #xx escapes even in marked-content tags and keys.
function contentName(token: string) {
  check(!/#(?![0-9a-f]{2})/i.test(token), 'Invalid PDF name escape.');
  return token.replace(/#([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

type DictOperand = { kind: 'dict'; hasOC: boolean; hasActualText: boolean };
type Operand = number | string | Uint8Array | DictOperand;
const paint = new Set(
  'w J j M d ri i m l c v y h re S s f F f* B B* b b* n W W* CS cs SC SCN sc scn G g RG rg K k sh'.split(' '),
);

// Parse a balanced inline PDF dictionary (e.g. for BDC/DP marked-content properties).
// Returns the index immediately after the closing ">>" and flags /OC or /ActualText keys.
function skipInlineDict(s: string, start: number): { end: number; operand: DictOperand } {
  let i = start + 2;
  let depth = 1;
  let hasOC = false;
  let hasActualText = false;
  let expectKey = true;
  let arrayDepth = 0;
  while (i < s.length && depth > 0) {
    check(depth <= 16 && i - start <= 65536, 'Marked content dictionary exceeds inspection budget.');
    const c = s[i];
    if (space.test(c)) {
      i++;
      continue;
    }
    if (c === '%') {
      while (i < s.length && !/[\r\n]/.test(s[i])) i++;
      continue;
    }
    if (c === '(') {
      i++;
      let parens = 1;
      while (i < s.length && parens) {
        const a = s[i++];
        if (a === '\\') i++;
        else if (a === '(') parens++;
        else if (a === ')') parens--;
      }
      check(!parens, 'Unterminated string in marked content dictionary.');
      if (arrayDepth === 0) expectKey = true;
      continue;
    }
    if (c === '<' && s[i + 1] === '<') {
      depth++;
      i += 2;
      expectKey = true;
      continue;
    }
    if (c === '>' && s[i + 1] === '>') {
      depth--;
      i += 2;
      if (depth > 0 && arrayDepth === 0) expectKey = true;
      continue;
    }
    if (c === '<') {
      const end = s.indexOf('>', i + 1);
      check(end >= 0, 'Unterminated hex string in marked content dictionary.');
      i = end + 1;
      if (arrayDepth === 0) expectKey = true;
      continue;
    }
    if (c === '[') {
      arrayDepth++;
      i++;
      continue;
    }
    if (c === ']') {
      check(arrayDepth > 0, 'Unbalanced array in marked content dictionary.');
      arrayDepth--;
      i++;
      if (arrayDepth === 0) expectKey = true;
      continue;
    }
    if (c === '/') {
      const nameStart = i + 1;
      i++;
      while (i < s.length && !boundary.test(s[i])) i++;
      const name = contentName(s.slice(nameStart, i));
      if (expectKey && arrayDepth === 0) {
        if (name === 'OC') hasOC = true;
        if (name === 'ActualText') hasActualText = true;
        expectKey = false;
      } else {
        if (name === 'OCG' || name === 'OCMD') hasOC = true;
        if (arrayDepth === 0) expectKey = true;
      }
      continue;
    }
    // Reject unmatched delimiters rather than spinning at the same byte.
    check(!boundary.test(c), 'Unexpected delimiter in marked content dictionary.');
    while (i < s.length && !boundary.test(s[i])) i++;
    if (arrayDepth === 0) expectKey = true;
  }
  check(depth === 0 && arrayDepth === 0, 'Unterminated marked content dictionary.');
  return { end: i, operand: { kind: 'dict', hasOC, hasActualText } };
}

// Decode without allocating a substring and calling parseInt for each byte.
const digits = new Int8Array(256).fill(-1);
for (const char of '0123456789abcdefABCDEF') digits[char.charCodeAt(0)] = parseInt(char, 16);
function hexBytes(s: string, start: number, end: number) {
  const bytes = new Uint8Array(Math.ceil((end - start) / 2));
  let n = 0;
  for (let i = start; i < end; i++) {
    const digit = digits[s.charCodeAt(i)];
    if (digit < 0) {
      check(space.test(s[i]), 'Invalid hex string.');
      continue;
    }
    // PDF pads an unmatched high nibble with zero.
    bytes[n >> 1] |= n & 1 ? digit : digit << 4;
    n++;
  }
  return bytes.subarray(0, Math.ceil(n / 2));
}

// Byte offsets must stay exact. Never tokenize operator-looking bytes inside
// strings, comments or image data. Only flat TJ and dash arrays are accepted.
const decoder = new TextDecoder();
function byteString(bytes: Uint8Array) {
  // Fast path for ASCII drawing instructions. Literal strings can contain
  // arbitrary bytes, so use a lossless one-byte mapping otherwise.
  let i = 0;
  while (i < bytes.length && bytes[i] < 128) i++;
  if (i === bytes.length) return decoder.decode(bytes);
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192)
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  return parts.join('');
}

function* operations(bytes: Uint8Array) {
  const s = byteString(bytes);
  let i = 0,
    begin = 0,
    array = false,
    closed = false,
    arrayLength = 0;
  let args: Operand[] = [];
  while (i < s.length) {
    const start = i,
      c = s[i++];
    if (space.test(c)) continue;
    if (c === '%') {
      while (i < s.length && !/[\r\n]/.test(s[i])) i++;
      continue;
    }
    if (!args.length && !array && !closed) begin = start;
    check(args.length < 65536, 'Drawing operation exceeds the operand budget.');
    if (c === '[') {
      check(!array && !closed && !args.length, 'Unsupported array.');
      array = true;
      continue;
    }
    if (c === ']') {
      check(array, 'Unexpected array end.');
      array = false;
      closed = true;
      arrayLength = args.length;
      continue;
    }
    if (c === '(') {
      let depth = 1;
      while (i < s.length && depth) {
        const a = s[i++];
        if (a === '\\') i++;
        else if (a === '(') depth++;
        else if (a === ')') depth--;
      }
      check(!depth, 'Unterminated literal string.');
      check(i - start <= 65536, 'Literal text exceeds the inspection budget.');
      args.push(PDFString.of(s.slice(start + 1, i - 1).replace(/\r\n?/g, '\n')).asBytes());
      continue;
    }
    if (c === '<') {
      if (s[i] === '<') {
        check(!array && !closed, 'Unsupported dictionary in array.');
        const { end, operand } = skipInlineDict(s, start);
        args.push(operand);
        i = end;
        continue;
      }
      const end = s.indexOf('>', i);
      check(end >= 0, 'Unterminated hex string.');
      check(end - i <= 131072, 'Hex text exceeds the inspection budget.');
      args.push(hexBytes(s, i, end));
      i = end + 1;
      continue;
    }
    while (i < s.length && !boundary.test(s[i])) i++;
    const token = s.slice(start, i);
    if (c === '/') {
      args.push(contentName(token.slice(1)));
      continue;
    }
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(token)) {
      const n = Number(token);
      check(Number.isFinite(n), 'Invalid coordinate.');
      args.push(n);
      continue;
    }
    check(
      !array && (!closed || (token === 'TJ' && args.length === arrayLength) || token === 'd'),
      'Unsupported content array.',
    );
    yield { op: token, args, begin, end: i, closed };
    args = [];
    closed = false;
  }
  check(!array && !closed && !args.length, 'Incomplete drawing instructions.');
}

type State = {
  ctm: Matrix;
  font?: ReturnType<typeof textMetrics>;
  size: number;
  rise: number;
  leading: number;
  spacing: number;
  word: number;
  scale: number;
  mode: number;
};

// A show is indivisible. Use the font envelope to prove exclusion, and
// advance cells to detect cuts through a run. Never reconstruct glyphs.
function measure(state: State, line: Matrix, args: Operand[], begin: number, end: number) {
  const { font, size, rise, scale, spacing, word } = state;
  check(font && size > 0 && scale > 0, 'Missing or unsupported text metrics.');
  const [a, b, c, d, x, y] = concat(state.ctm, line);
  check(!b && !c && a > 0 && d !== 0, 'Rotated or skewed text needs a different cut.');
  const [left, bottom, right, top] = font.bounds;
  const baseline = y + d * rise;
  const dy = (d * size) / 1000;
  const dx = (a * scale * size) / 1000;
  check([baseline, dy, dx, x].every(Number.isFinite), 'Invalid text transform.');
  let cursor = x,
    min = Infinity,
    last = -Infinity,
    count = 0,
    firstEnd = Infinity;
  for (const item of args) {
    if (typeof item === 'number') {
      cursor -= item * dx;
      continue;
    }
    check(item instanceof Uint8Array && (!font.cid || item.length % 2 === 0), 'Invalid encoded text.');
    for (let i = 0; i < item.length; i++) {
      const code = font.cid ? item[i] * 256 + item[++i] : item[i];
      const width = font.width(code);
      check(Number.isFinite(width) && width >= 0, 'Invalid character width.');
      min = Math.min(min, cursor);
      last = Math.max(last, cursor);
      firstEnd = Math.min(firstEnd, cursor + width * dx);
      cursor += width * dx;
      count++;
      cursor += a * scale * (spacing + (!font.cid && code === 32 ? word : 0));
    }
  }
  if (!count) return;
  check(Number.isFinite(min) && Number.isFinite(last) && Number.isFinite(cursor), 'Invalid text advance.');
  return {
    begin,
    end,
    baseline,
    last,
    firstEnd,
    left: min + left * dx,
    right: last + right * dx,
    bottom: baseline + Math.min(bottom * dy, top * dy),
    top: baseline + Math.max(bottom * dy, top * dy),
    actualText: false,
  };
}

type Run = NonNullable<ReturnType<typeof measure>>;
function excluded(run: Run, box: PdfBox) {
  if (run.top < box.bottom || run.bottom > box.top || run.right < box.left || run.left > box.right) {
    check(
      !run.actualText,
      'Crop would exclude replacement text (ActualText). Keep the full sequence or move the crop edge.',
    );
    return true;
  }
  const { baseline } = run;
  // If a baseline is outside but the global font envelope overlaps, we
  // cannot tell whether a descender or accent paints inside. Do not guess.
  check(
    baseline >= box.bottom && baseline < box.top,
    'Crop is too close to a text baseline. Move the edge into whitespace.',
  );
  check(
    run.last < box.right && run.firstEnd > box.left,
    'Crop crosses a text run. Move the edge into whitespace.',
  );
  return false;
}

function inspectMarkedProperties(
  resources: PDFDict | undefined,
  operand: Operand,
): { hasActualText: boolean } {
  if (typeof operand === 'object' && operand !== null && 'kind' in operand) {
    check(!operand.hasOC, 'Unsupported optional content layer.');
    return { hasActualText: operand.hasActualText };
  }
  check(typeof operand === 'string', 'Invalid marked content properties.');
  const props = resources?.lookupMaybe(key('Properties'), PDFDict)?.lookup(key(operand));
  check(props instanceof PDFDict, 'Missing Properties resource.');
  const type = props.lookup(key('Type'));
  check(type !== key('OCG') && type !== key('OCMD'), 'Unsupported optional content layer.');
  return { hasActualText: props.has(key('ActualText')) };
}

const nonTextPaint = new Set(
  'S s f F f* B B* b b* sh Do'.split(' '),
);

async function analyze(
  page: PDFPage,
  tables: WeakMap<PDFDict, ReturnType<typeof textMetrics>>,
  checkpoint?: Checkpoint,
) {
  const runs: Run[] = [];
  const bytes = await instructions(page, checkpoint);
  const resources = page.node.Resources();
  const fonts = new Map<string, ReturnType<typeof textMetrics>>();
  const stack: State[] = [];
  const markStack: { tag: string; actualText: boolean }[] = [];
  let actualTextDepth = 0;
  let actualTextHasNonText = false;
  let state: State = { ctm: identity, size: 0, rise: 0, leading: 0, spacing: 0, word: 0, scale: 1, mode: 0 };
  let line: Matrix = identity,
    text = false,
    shown = false,
    steps = 0;
  for (const { op, args, begin, end, closed } of operations(bytes)) {
    if (checkpoint && ++steps % 256 === 0) await checkpoint();
    if (actualTextDepth > 0 && nonTextPaint.has(op)) {
      actualTextHasNonText = true;
    }
    if (paint.has(op)) continue;
    const numbers = (n: number) => {
      check(args.length === n && args.every((x) => typeof x === 'number'), 'Invalid drawing operands.');
      return args as number[];
    };
    const resource = (group: string) => {
      check(typeof args[0] === 'string', 'Missing resource name.');
      const value = resources?.lookupMaybe(key(group), PDFDict)?.lookup(key(args[0]));
      check(value, 'Missing ' + group + ' resource.');
      return value;
    };
    switch (op) {
      case 'q':
        check(!text && stack.length < 256, 'Unsupported graphics nesting.');
        stack.push(state);
        state = { ...state };
        break;
      case 'Q': {
        const saved = stack.pop();
        check(saved && !text, 'Unbalanced graphics state.');
        state = saved;
        break;
      }
      case 'cm':
        check(!text, 'Unexpected transform inside text.');
        state.ctm = concat(state.ctm, numbers(6) as Matrix);
        break;
      case 'gs': {
        const gs = resource('ExtGState');
        check(
          gs instanceof PDFDict && !gs.has(key('Font')) && !gs.has(key('SMask')),
          'Unsupported graphics state font or mask.',
        );
        break;
      }
      case 'Do': {
        const obj = resource('XObject');
        check(
          obj instanceof PDFRawStream && obj.dict.lookup(key('Subtype')) === key('Image'),
          'Nested forms cannot be cropped safely.',
        );
        break;
      }
      case 'BMC': {
        check(args.length === 1 && typeof args[0] === 'string', 'Invalid marked content tag.');
        check(args[0] !== 'OC', 'Unsupported optional content layer.');
        check(markStack.length < 256, 'Unsupported marked content nesting.');
        markStack.push({ tag: args[0], actualText: false });
        break;
      }
      case 'BDC': {
        check(args.length === 2 && typeof args[0] === 'string', 'Invalid marked content operands.');
        check(args[0] !== 'OC', 'Unsupported optional content layer.');
        check(markStack.length < 256, 'Unsupported marked content nesting.');
        const { hasActualText } = inspectMarkedProperties(resources, args[1]);
        if (hasActualText) actualTextDepth++;
        markStack.push({ tag: args[0], actualText: hasActualText });
        break;
      }
      case 'MP': {
        check(args.length === 1 && typeof args[0] === 'string', 'Invalid marked content point.');
        check(args[0] !== 'OC', 'Unsupported optional content layer.');
        break;
      }
      case 'DP': {
        check(args.length === 2 && typeof args[0] === 'string', 'Invalid marked content point operands.');
        check(args[0] !== 'OC', 'Unsupported optional content layer.');
        inspectMarkedProperties(resources, args[1]);
        break;
      }
      case 'EMC': {
        const entry = markStack.pop();
        check(entry, 'Unbalanced marked content.');
        if (entry.actualText) actualTextDepth--;
        break;
      }
      case 'BT':
        check(!text, 'Nested text object.');
        text = true;
        shown = false;
        line = identity;
        break;
      case 'ET':
        check(text, 'Unbalanced text object.');
        text = false;
        break;
      case 'Tf': {
        check(
          typeof args[0] === 'string' && args.length === 2 && typeof args[1] === 'number',
          'Invalid font selection.',
        );
        let metrics = fonts.get(args[0]);
        if (!metrics) {
          const font = resource('Font');
          check(font instanceof PDFDict, 'Invalid font resource.');
          metrics = tables.get(font) ?? textMetrics(font);
          tables.set(font, metrics);
          fonts.set(args[0], metrics);
        }
        state.font = metrics;
        state.size = args[1];
        break;
      }
      case 'Tr':
        state.mode = numbers(1)[0];
        break;
      case 'Ts':
        state.rise = numbers(1)[0];
        break;
      case 'Tz':
        state.scale = numbers(1)[0] / 100;
        break;
      case 'Tc':
        state.spacing = numbers(1)[0];
        break;
      case 'Tw':
        state.word = numbers(1)[0];
        break;
      case 'TL':
        state.leading = numbers(1)[0];
        break;
      case 'Tm':
        line = numbers(6) as Matrix;
        shown = false;
        break;
      case 'T*':
      case 'Td':
      case 'TD': {
        const [x, y] = op === 'T*' ? [0, -state.leading] : numbers(2);
        if (op === 'TD') state.leading = -y;
        line = concat(line, [1, 0, 0, 1, x, y]);
        shown = false;
        break;
      }
      case 'TJ':
      case 'Tj': {
        check(text && !shown, 'Dependent text advances cannot be separated safely.');
        check(state.mode === 0 || state.mode === 3, 'Stroked or clipping text cannot be cropped safely.');
        check(
          op === 'TJ' ? closed : !closed && args.length === 1 && args[0] instanceof Uint8Array,
          'Invalid text operands.',
        );
        // Only the text matrix advances. A subsequent Tm/Td/T*/BT resets it
        // independently of that advance. Leave all graphics and text state intact.
        const run = measure(state, line, args, begin, end);
        if (run) {
          run.actualText = actualTextDepth > 0;
          check(runs.length < 65536, 'Page exceeds the text run inspection budget.');
          runs.push(run);
        }
        shown = true;
        break;
      }
      default:
        throw new Error(
          op === 'BI' ? 'Inline images require separate inspection.' : 'Unsupported page drawing operator.',
        );
    }
  }
  check(!stack.length && !text && !markStack.length, 'Unbalanced page content.');
  return { page, bytes, runs, actualTextHasNonText };
}

function isStrictCrop(page: PDFPage, box: PdfBox): boolean {
  const { visible } = pageGeometry(page);
  const eps = 1e-4;
  return (
    box.left > visible.left + eps ||
    box.bottom > visible.bottom + eps ||
    box.right < visible.right - eps ||
    box.top < visible.top - eps
  );
}

// One export, one recent page. Never edit shared instructions or key font
// metrics by resource name across pages (different subsets can share a name).
export function contentReader(checkpoint?: Checkpoint) {
  const tables = new WeakMap<PDFDict, ReturnType<typeof textMetrics>>();
  let recent: Awaited<ReturnType<typeof analyze>> | undefined;
  return async (page: PDFPage, box: PdfBox) => {
    if (recent?.page !== page) {
      recent = undefined;
      recent = await analyze(page, tables, checkpoint);
    }
    const { bytes, runs, actualTextHasNonText } = recent;
    if (actualTextHasNonText && isStrictCrop(page, box)) {
      throw new Error(
        'Crop may affect replacement text (ActualText) attached to non-text artwork. Keep the full page or move the crop edge.',
      );
    }
    let filtered: Uint8Array | undefined;
    for (const [index, run] of runs.entries()) {
      if (checkpoint && index % 256 === 0) await checkpoint();
      if (excluded(run, box)) {
        filtered ??= bytes.slice();
        filtered.fill(32, run.begin, run.end);
      }
    }
    return page.doc.context.stream(filtered ?? bytes);
  };
}
