import crypto from 'node:crypto';
import { RoutingLock } from '../models/RoutingLock.js';

const DEFAULT_TTL_MS = 120000;
const DEFAULT_WAIT_MS = 20000;
const RETRY_DELAY_MS = 100;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function busyError() {
  const err = new Error('GitHub routing is busy for this repository. Please retry.');
  err.statusCode = 409;
  err.code = 'GITHUB_ROUTING_BUSY';
  return err;
}

export async function acquireRepoRoutingLock(
  repoKey,
  { ownerToken = crypto.randomUUID(), ttlMs = DEFAULT_TTL_MS, waitMs = DEFAULT_WAIT_MS } = {}
) {
  const deadline = Date.now() + waitMs;

  while (true) {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlMs);
    let acquired = null;
    try {
      acquired = await RoutingLock.findOneAndUpdate(
        {
          _id: repoKey,
          $or: [{ expiresAt: { $lte: now } }],
        },
        { $set: { owner: ownerToken, expiresAt } },
        { new: true, upsert: true, setDefaultsOnInsert: true }
      );
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }

    if (acquired?.owner === ownerToken) {
      return ownerToken;
    }

    if (Date.now() >= deadline) {
      throw busyError();
    }
    await sleep(RETRY_DELAY_MS + Math.floor(Math.random() * 50));
  }
}

export async function releaseRepoRoutingLock(repoKey, ownerToken) {
  if (!repoKey || !ownerToken) return;
  await RoutingLock.deleteOne({ _id: repoKey, owner: ownerToken });
}
