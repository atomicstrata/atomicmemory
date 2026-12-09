/**
 * @file Boundary tests for `PackageArgsSchema.tokenBudget`.
 *
 * Zod 4 limits `.int()` to safe integers, so `tokenBudget` is accepted up to
 * `Number.MAX_SAFE_INTEGER` and rejected beyond it. Zod 3 accepted larger
 * integers. The tighter bound is intentional: a budget past 2^53 - 1 cannot be
 * represented exactly in JSON by most clients and is not a meaningful token
 * count. The tests pin both sides of the boundary so a future schema change
 * cannot move it silently.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PackageArgsSchema } from './tools.js';

const QUERY = 'q';

test('PackageArgsSchema — accepts tokenBudget up to the largest safe integer', () => {
  for (const tokenBudget of [1, 1500, Number.MAX_SAFE_INTEGER]) {
    const parsed = PackageArgsSchema.safeParse({ query: QUERY, tokenBudget });
    assert.equal(parsed.success, true, `tokenBudget ${tokenBudget} should be accepted`);
  }
});

test('PackageArgsSchema — rejects tokenBudget beyond the safe integer range', () => {
  for (const tokenBudget of [Number.MAX_SAFE_INTEGER + 1, 1e21]) {
    const parsed = PackageArgsSchema.safeParse({ query: QUERY, tokenBudget });
    assert.equal(parsed.success, false, `tokenBudget ${tokenBudget} should be rejected`);
  }
});

test('PackageArgsSchema — still rejects zero, negative and fractional tokenBudget', () => {
  for (const tokenBudget of [0, -1, 1.5]) {
    const parsed = PackageArgsSchema.safeParse({ query: QUERY, tokenBudget });
    assert.equal(parsed.success, false, `tokenBudget ${tokenBudget} should be rejected`);
  }
});
