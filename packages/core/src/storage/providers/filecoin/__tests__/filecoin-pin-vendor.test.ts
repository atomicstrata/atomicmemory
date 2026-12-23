/** Verify the installed Filecoin driver against Core's Synapse client without live provider I/O. */
import { asPieceCID } from '@filoz/synapse-core/piece';
import { CID } from 'multiformats/cid';
import { afterEach, expect, it, vi } from 'vitest';
import { loadUploadToSynapse, noopLogger } from '../filecoin-pin-vendor.js';
import { REAL_PIECE_CID_A } from '../../../__tests__/filecoin-cid-fixtures.js';
import { buildSynapse } from '../synapse-construction.js';
import { parseFilecoinProviderConfig } from '../config.js';
import { mapPutResult } from '../filecoin-pin-mapping.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function fixture() {
  const fetch = vi.fn().mockRejectedValue(new Error('Unexpected network request'));
  vi.stubGlobal('fetch', fetch);
  const uploadToSynapse = await loadUploadToSynapse();
  const synapse = buildSynapse(parseFilecoinProviderConfig({
    RAW_STORAGE_FILECOIN_DRIVER: 'filecoin_pin',
    RAW_STORAGE_FILECOIN_NETWORK: 'calibration',
    RAW_STORAGE_FILECOIN_PRIVATE_KEY: `0x${'a'.repeat(64)}`,
    RAW_STORAGE_FILECOIN_SOURCE: 'atomicmemory-test',
    RAW_STORAGE_FILECOIN_WITH_CDN: 'false',
  }));
  const pieceCid = asPieceCID(REAL_PIECE_CID_A);
  if (!pieceCid) throw new Error('Invalid fixture');
  const bytes = new Uint8Array([1, 2, 3]);
  const root = CID.parse('QmYwAPJzv5CZsnAzt8auVZRnGiRAzWQnhcFoaWMWqYj5ST');
  const options = {
    copies: 2, signal: new AbortController().signal, providerIds: [4n, 9n],
    metadata: { app: 'test' }, pieceMetadata: { artifact_id: 'doc-1' },
  };
  return { fetch, synapse, uploadToSynapse, pieceCid, bytes, root, options };
}

it('passes partial copy receipts without IPNI or telemetry requests', async () => {
  const { fetch, synapse, uploadToSynapse, pieceCid, bytes, root, options } = await fixture();
  const upload = vi.spyOn(synapse.storage, 'upload').mockImplementation(async (_, options) => {
    options?.callbacks?.onPiecesAdded?.('0x01', 4n, []);
    return {
      pieceCid, size: 3, requestedCopies: 2, complete: false,
      copies: [{
        role: 'primary', providerId: 4n, dataSetId: 42n, pieceId: 7n,
        retrievalUrl: 'https://example.invalid/piece', isNewDataSet: false,
      }],
      failedAttempts: [{ providerId: 9n, role: 'secondary', error: 'offline', explicit: true }],
    };
  });
  const result = await uploadToSynapse(synapse, bytes, root, noopLogger(), options);

  expect(upload).toHaveBeenCalledOnce();
  expect(upload).toHaveBeenCalledWith(bytes, expect.objectContaining({ copies: 2, signal: options.signal }));
  expect(upload.mock.calls[0]?.[1]?.pieceMetadata).toMatchObject({
    ipfsRootCID: root.toString(), artifact_id: 'doc-1',
  });
  expect(result).toMatchObject({
    copies: [{ providerId: 4n }], complete: false, pieceCid: REAL_PIECE_CID_A,
    failedAttempts: [{ providerId: 9n, error: 'offline' }],
  });
  expect(fetch).not.toHaveBeenCalled();
});

it('forwards explicit provider selection and propagates SDK failures', async () => {
  const { fetch, synapse, uploadToSynapse, bytes, root, options } = await fixture();
  const contexts = vi.spyOn(synapse.storage, 'createContexts')
    .mockRejectedValue(new Error('offline provider'));
  await expect(uploadToSynapse(synapse, bytes, root, noopLogger(), options))
    .rejects.toThrow('offline provider');
  expect(contexts).toHaveBeenCalledWith(expect.objectContaining({
    copies: 2, providerIds: [4n, 9n],
    metadata: expect.objectContaining({ app: 'test', withIPFSIndexing: '' }),
  }));
  expect(fetch).not.toHaveBeenCalled();
});

it('maps the real SDK receipt including deletion hints without telemetry', async () => {
  const { fetch, synapse, uploadToSynapse, pieceCid, bytes, root, options } = await fixture();
  type Context = Awaited<ReturnType<typeof synapse.storage.createContexts>>[number];
  const commit = vi.fn().mockResolvedValue({
    txHash: '0x01', pieceIds: [7n], dataSetId: 42n, isNewDataSet: false,
  });
  const provider = {
    provider: { id: 4n },
    store: vi.fn().mockResolvedValue({ pieceCid, size: bytes.length }),
    commit,
    getPieceUrl: () => 'https://example.invalid/piece',
  };
  vi.spyOn(synapse.storage, 'createContexts').mockResolvedValue([provider as unknown as Context]);
  const success = await uploadToSynapse(synapse, bytes, root, noopLogger(), {
    ...options, copies: 1, providerIds: [4n],
  });
  expect(commit).toHaveBeenCalledWith(expect.objectContaining({
    pieces: [{ pieceCid, pieceMetadata: { ipfsRootCID: root.toString(), artifact_id: 'doc-1' } }],
  }));
  expect(mapPutResult(success, { carBytes: Buffer.from(bytes), rootCid: root })).toEqual({
    pieceCid: REAL_PIECE_CID_A, storageUri: `filecoin://piece/${REAL_PIECE_CID_A}`,
    sizeBytes: bytes.length, ipfsCid: root.toString(), requestedCopies: 1,
    copies: [{ providerId: '4', dataSetId: '42', pieceId: '7', role: 'primary' }],
    complete: true, failedAttempts: [],
  });
  expect(fetch).not.toHaveBeenCalled();
});
