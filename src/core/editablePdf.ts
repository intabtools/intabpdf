import { decryptPDF } from '@pdfsmaller/pdf-decrypt';
import {
  PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRawStream,
  PDFRef, PDFString, type PDFObject,
} from 'pdf-lib';

const name = PDFName.of;
const strict = { updateMetadata: false, throwOnInvalidObject: true };

async function readSource(bytes: Uint8Array, inspectEncryption = false): Promise<PDFDocument> {
  try {
    // Only inspect the trailer and document structure until access is checked.
    return await PDFDocument.load(bytes, { ...strict, ignoreEncryption: inspectEncryption });
  } catch (error) {
    if (!inspectEncryption && error instanceof Error && error.message.includes('is encrypted')) {
      checkProtection(await readSource(bytes, true));
      throw new Error('Password required. Unlock this encrypted PDF for editing first.', { cause: error });
    }
    // pdf-lib tries to inflate object streams before it reads the trailer.
    const raw = new TextDecoder('latin1').decode(bytes);
    if (/\/Encrypt\b/.test(raw) && /\/ObjStm\b/.test(raw)) {
      throw new Error('Encrypted object streams (/ObjStm) are unsupported. Supply an unencrypted copy.', { cause: error });
    }
    throw new Error('Cannot read this PDF. Its structure is invalid or unsupported.', { cause: error });
  }
}

function checkProtection(doc: PDFDocument) {
  const ref = doc.context.trailerInfo.Encrypt;
  if (!ref) return;
  const dict = doc.context.lookup(ref);
  if (!(ref instanceof PDFRef) || !(dict instanceof PDFDict)) {
    throw new Error('Invalid PDF encryption dictionary.');
  }
  if (dict.get(name('Filter')) !== name('Standard')) {
    throw new Error('Unsupported PDF security handler. Only standard password protection is supported.');
  }
  const v = dict.lookupMaybe(name('V'), PDFNumber)?.asNumber();
  const r = dict.lookupMaybe(name('R'), PDFNumber)?.asNumber();
  const length = dict.lookupMaybe(name('Length'), PDFNumber)?.asNumber() ?? 40;
  const aes = v === 5 && r === 6 && length === 256;
  const rc4 = (v === 1 && r === 2 && length === 40) || (v === 2 && r === 3 && length === 128);
  if (!aes && !rc4) {
    throw new Error(`Unsupported PDF encryption (V=${v}, R=${r}, ${length} bits). Supply an unencrypted copy.`);
  }
  if (aes) {
    const filter = dict.get(name('StmF'));
    const cf = dict.lookupMaybe(name('CF'), PDFDict);
    if (!(filter instanceof PDFName) || dict.get(name('StrF')) !== filter ||
        cf?.lookupMaybe(filter, PDFDict)?.get(name('CFM')) !== name('AESV3') ||
        (dict.has(name('EFF')) && dict.get(name('EFF')) !== filter)) {
      throw new Error('Unsupported AES crypt filters. Supply an unencrypted copy.');
    }
  }
  // The decryptor accepts either credential but does not report owner access.
  // Exporting an unrestricted copy would discard any denied permission.
  if (dict.lookupMaybe(name('P'), PDFNumber)?.asNumber() !== -4) {
    throw new Error('This PDF has restricted permissions. Ask its owner for an unrestricted copy.');
  }
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream && obj.dict.lookup(name('Filter'))?.toString().includes('/Crypt')) {
      throw new Error('Per-stream encryption filters are unsupported.');
    }
  }
  return { ref, aes, clearMetadata: dict.get(name('EncryptMetadata'))?.toString() === 'false' };
}

function pageCount(doc: PDFDocument) {
  const count = doc.getPageCount();
  if (!count || doc.catalog.Pages().Count().asNumber() !== count) throw new Error('The PDF has an empty or invalid page tree.');
  return count;
}

export async function inspectEditSource(bytes: Uint8Array) {
  const doc = await readSource(bytes, true);
  const protection = checkProtection(doc);
  return { encrypted: !!protection, pages: pageCount(doc) };
}

export async function loadEditablePdf(bytes: Uint8Array) {
  const doc = await readSource(bytes);
  if (doc.context.trailerInfo.Encrypt) throw new Error('Invalid PDF encryption dictionary.');
  pageCount(doc);
  return doc;
}

// pdf-decrypt can return the original ciphertext on an AES padding failure.
// A decrypted AES value must lose its 16-byte IV and 1–16 padding bytes.
function verifyAesObjects(before: PDFObject, after: PDFObject | undefined) {
  function checkLength(input: number, output?: number) {
    if (input === 0 && output === 0) return;
    if (output === undefined || input % 16 || input - output < 17 || input - output > 32) {
      throw new Error('Could not verify decryption of every PDF stream and string.');
    }
  }
  if (before instanceof PDFRawStream) {
    const stream = after instanceof PDFRawStream ? after : undefined;
    checkLength(before.contents.length, stream?.contents.length);
    verifyAesObjects(before.dict, stream?.dict);
  } else if (before instanceof PDFString || before instanceof PDFHexString) {
    const value = after instanceof PDFString || after instanceof PDFHexString ? after : undefined;
    checkLength(before.asBytes().length, value?.asBytes().length);
  } else if (before instanceof PDFDict) {
    for (const [key, value] of before.entries()) {
      verifyAesObjects(value, after instanceof PDFDict ? after.get(key) : undefined);
    }
  } else if (before instanceof PDFArray) {
    before.asArray().forEach((value, i) => verifyAesObjects(value, after instanceof PDFArray ? after.get(i) : undefined));
  }
}

// Called only after an explicit request to produce an unencrypted working copy.
export async function unlockForEditing(bytes: Uint8Array, password: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const source = await readSource(bytes, true);
  const protection = checkProtection(source);
  if (!protection) throw new Error('This PDF is not encrypted.');
  if (!password) throw new Error('Password required to unlock this PDF for editing.');
  if (!protection.aes && Array.from(password).some(c => c.charCodeAt(0) > 127)) {
    throw new Error('Only ASCII passwords are supported for RC4 encryption.');
  }
  signal?.throwIfAborted();
  let plain: Uint8Array;
  try {
    plain = await decryptPDF(bytes, password);
  } catch (error) {
    if (error instanceof Error && /incorrect password/i.test(error.message)) {
      throw new Error('Incorrect password. Try again.', { cause: error });
    }
    throw new Error('Cannot decrypt this PDF. Its encryption data is invalid or unsupported.', { cause: error });
  }
  signal?.throwIfAborted();
  const doc = await PDFDocument.load(plain, strict);
  if (doc.context.trailerInfo.Encrypt || pageCount(doc) !== pageCount(source)) {
    throw new Error('Decrypted PDF failed validation.');
  }
  // The library removes the trailer entry but leaves the credential dictionary registered.
  doc.context.delete(protection.ref);
  for (const [ref, obj] of source.context.enumerateIndirectObjects()) {
    if (ref === protection.ref) continue;
    if (obj instanceof PDFDict && (obj.has(name('ByteRange')) || obj.get(name('Type')) === name('Sig'))) {
      throw new Error('Editing would invalidate an existing digital signature.');
    }
    if (protection.clearMetadata && obj instanceof PDFRawStream && obj.dict.get(name('Type')) === name('Metadata')) continue;
    if (protection.aes) verifyAesObjects(obj, doc.context.lookup(ref));
  }
  signal?.throwIfAborted();
  return doc.save({ updateFieldAppearances: false });
}
