import mongoose from 'mongoose';

/**
 * Short-lived MongoDB lease used to serialize GitHub routing work per repo.
 * A unique _id ensures two server instances cannot both create/link issues at
 * the same time. Expired leases are reclaimable after a crash.
 */
const routingLockSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    owner: { type: String, required: true },
    expiresAt: { type: Date, required: true, index: true },
  },
  { versionKey: false }
);

export const RoutingLock = mongoose.model('RoutingLock', routingLockSchema);
