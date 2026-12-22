export const inputLimit = 16 * 1024 * 1024
export const pageLimit = 50
export const decodedContentLimit = 16 * 1024 * 1024
export const MAX_SCENE_BYTES = 512 * 1024
// Reserve one maximum metadata + drawing pair for serialization, across the whole file.
export const outputLimit = inputLimit + 2 * MAX_SCENE_BYTES
export const sizeMessage = 'The Editor supports source PDFs up to 16 MiB.'

export function pageLimitMessage(count: number) {
  return `This PDF has ${count} pages. The Editor currently supports up to ${pageLimit} pages.`
}

// A hint only. The worker must verify ownership and the stripped background size.
export function editorEligibility(bytes: Uint8Array, pages?: number) {
  if (pages !== undefined && pages > pageLimit) return pageLimitMessage(pages)
  if (bytes.length <= inputLimit) return ''
  if (bytes.length > outputLimit) return sizeMessage
  const prefixes = ['{"version":3,"id":"', '{"version":4,"id":"', '{"version":5,"id":"', '{"version":6,"id":"']
  for (let i = bytes.indexOf(123); i !== -1; i = bytes.indexOf(123, i + 1)) {
    for (const prefix of prefixes) {
      let j = 1
      while (j < prefix.length && bytes[i + j] === prefix.charCodeAt(j)) j++
      if (j === prefix.length) return ''
    }
  }
  return sizeMessage
}

export class InspectionLimitError extends Error {}

export function checkBudget(ok: boolean, message: string): void {
  if (!ok) throw new InspectionLimitError(message)
}
