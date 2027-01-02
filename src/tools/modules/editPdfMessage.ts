// Only display known application guidance. Parser and worker failures can contain
// object names, file content or technical diagnostics even in short messages.
const accessMessages = new Set([
  'Cannot read this PDF. Its structure is invalid or unsupported.',
  'This PDF has restricted permissions. Ask its owner for an unrestricted copy.',
  'Password required. Unlock this encrypted PDF for editing first.',
  'Incorrect password. Try again.',
  'Password required to unlock this PDF for editing.',
  'Editing would invalidate an existing digital signature.',
  'Cannot decrypt this PDF. Its encryption data is invalid or unsupported.',
  'The page counts disagree. Choose a repaired PDF.',
  'Unsupported PDF page rotation.',
  'Invalid physical page size.',
]);

export function safeUserMessage(error: unknown, fallback: string): string {
  if (!(error instanceof Error) || typeof error.message !== 'string') return fallback;
  const text = error.message.trim();
  if (accessMessages.has(text)) return text;
  if (
    /^(Unsupported (PDF encryption|PDF security handler|AES crypt filters)|Encrypted object streams|Per-stream encryption filters|Invalid PDF encryption dictionary)\b/.test(
      text,
    )
  ) {
    return 'Unsupported PDF encryption. Supply an unencrypted copy.';
  }
  if (text === 'Only ASCII passwords are supported for RC4 encryption.') {
    return 'This password uses unsupported characters. Supply an unencrypted copy.';
  }
  return fallback;
}
