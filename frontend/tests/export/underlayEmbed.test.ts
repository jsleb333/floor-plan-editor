import { beforeEach, describe, expect, it, vi } from 'vitest'

import { embedUnderlay } from '@/export/underlayEmbed'
import { readAssetBlob } from '@/persistence/assets'

import { makeUnderlay } from '../helpers/planFactory'

vi.mock('@/persistence/assets', () => ({
  uploadAsset: vi.fn(),
  resolveAssetUrl: vi.fn(),
  readAssetBlob: vi.fn(),
}))

const readAssetBlobMock = vi.mocked(readAssetBlob)

describe('embedUnderlay', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('reads the asset bytes and returns them as a data URI with the given pixel size', async () => {
    readAssetBlobMock.mockResolvedValue(new Blob(['image-bytes'], { type: 'image/png' }))

    const embed = await embedUnderlay(makeUnderlay({ image_ref: 'asset-42' }), {
      width: 640,
      height: 480,
    })

    expect(readAssetBlobMock).toHaveBeenCalledWith('asset-42')
    expect(embed.dataUri.startsWith('data:')).toBe(true)
    expect(embed.pixelWidth).toBe(640)
    expect(embed.pixelHeight).toBe(480)
  })

  it('propagates the failure when the asset bytes cannot be read', async () => {
    readAssetBlobMock.mockRejectedValue(new Error('Failed to load asset missing'))

    await expect(embedUnderlay(makeUnderlay(), { width: 1, height: 1 })).rejects.toThrow(
      /Failed to load asset/,
    )
  })
})
