// Imported only by the development Editor. Inline assets also work in the
// sandboxed file:// renderer and worker without fetch or platform font lookup.
import regular from './fonts/LiberationSans-Regular.ttf?inline'
import bold from './fonts/LiberationSans-Bold.ttf?inline'
import italic from './fonts/LiberationSans-Italic.ttf?inline'
import boldItalic from './fonts/LiberationSans-BoldItalic.ttf?inline'
import { verifyFace, type LiberationFace } from './liberation'

const files = { L: regular, LB: bold, LI: italic, LBI: boldItalic }
export const bundledFaces = Object.keys(files) as LiberationFace[]
const loaded = new Map<LiberationFace, Promise<Uint8Array<ArrayBuffer>>>()

export function loadFace(face: LiberationFace) {
  let pending = loaded.get(face)
  if (!pending) {
    const url = files[face]
    // Decode directly into a bounded buffer without an intermediate array of characters.
    const binary = atob(url.slice(url.indexOf(',') + 1))
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
    pending = verifyFace(face, bytes).then(() => bytes).catch(error => {
      loaded.delete(face)
      throw error
    })
    loaded.set(face, pending)
  }
  return pending
}
