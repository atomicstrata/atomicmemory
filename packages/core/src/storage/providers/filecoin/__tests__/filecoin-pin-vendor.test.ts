import type { Synapse } from '@filoz/synapse-sdk';
import { CID } from 'multiformats/cid';
import { expect, it, vi } from 'vitest';
import { loadExecuteUpload, noopLogger } from '../filecoin-pin-vendor.js';
import { uploadResultFixture } from './filecoin-pin-test-fixtures.js';

it('passes upload options and copy receipts through the installed filecoin-pin driver', async () => {
  const executeUpload = await loadExecuteUpload();
  const receipt = uploadResultFixture();
  const upload = vi.fn().mockResolvedValue(receipt);
  const synapse = { chain: { id: 314159 }, storage: { upload } } as unknown as Synapse;
  const bytes = new Uint8Array([1, 2, 3]);
  const root = CID.parse('QmYwAPJzv5CZsnAzt8auVZRnGiRAzWQnhcFoaWMWqYj5ST');
  const signal = new AbortController().signal;
  const result = await executeUpload(synapse, bytes, root, {
    copies: 2, signal, logger: noopLogger(), ipniValidation: { enabled: false },
  });

  expect(upload).toHaveBeenCalledOnce();
  expect(upload).toHaveBeenCalledWith(bytes, expect.objectContaining({ copies: 2, signal }));
  expect(Object.values(upload.mock.calls[0][1].pieceMetadata)).toContain(root.toString());
  expect(result).toMatchObject({
    copies: receipt.copies, complete: true, pieceCid: receipt.pieceCid, failedAttempts: [],
  });
});
