import mongoose from 'mongoose';

const issueVectorSchema = new mongoose.Schema(
  {
    repo: {
      type: String,
      required: true,
      index: true,
      trim: true,
      lowercase: true,
    },
    issueNumber: {
      type: Number,
      required: true,
      min: 1,
    },
    issueUrl: { type: String, default: '' },
    title: { type: String, default: '' },
    textSnapshot: { type: String, default: '' },
    contentHash: { type: String, default: '' },
    // Embeddings can be large and must not be exposed by normal API queries.
    embedding: { type: [Number], default: undefined, select: false },
    embeddingModel: { type: String, default: '' },
    embeddingDimensions: { type: Number, default: null },
    state: {
      type: String,
      enum: ['open', 'closed'],
      default: 'open',
      index: true,
    },
    labels: { type: [String], default: [] },
    assignees: { type: [String], default: [] },
    lastIndexedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

issueVectorSchema.index({ repo: 1, issueNumber: 1 }, { unique: true });

export const IssueVector = mongoose.model('IssueVector', issueVectorSchema);
