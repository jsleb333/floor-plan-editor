import type { UnderlayEmbed } from '@/export/svgExport'
import { readAssetBlob } from '@/persistence/assets'
import type { Underlay } from '@/types/plan'

/**
 * Reads an underlay asset and resolves it to an inlinable data URI (spec U4).
 * The caller supplies the natural pixel size (the editor already loaded it);
 * this only performs the read + base64 encode, keeping it testable. A data URI
 * is mandatory rather than an object URL: `pngExport` rasterises the SVG by
 * loading it AS an image, where every external reference — `blob:` included —
 * is blocked and only `data:` survives.
 *
 * Kept out of `svgExport.ts`, which must stay loadable without persistence or
 * browser APIs (the plan CLI runs it under Node).
 *
 * @param underlay The document underlay (its `image_ref` names the asset).
 * @param pixelSize The image's natural pixel dimensions.
 */
export async function embedUnderlay(
  underlay: Underlay,
  pixelSize: { width: number; height: number },
): Promise<UnderlayEmbed> {
  const blob = await readAssetBlob(underlay.image_ref)
  const dataUri = await blobToDataUri(blob)
  return { dataUri, pixelWidth: pixelSize.width, pixelHeight: pixelSize.height }
}

function blobToDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read underlay image'))
    reader.readAsDataURL(blob)
  })
}
