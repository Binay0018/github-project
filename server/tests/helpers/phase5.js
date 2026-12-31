import { env } from '../../src/config/env.js';

export function fakeEmbedding(seed = 0.01) {
  return Array.from(
    { length: env.geminiEmbeddingDimensions },
    (_, index) => seed + (index % 7) * 0.0001
  );
}

export const fakeEmbedText = async (text, options = {}) => {
  if (typeof options.embedTextOverride === 'function') {
    return options.embedTextOverride(text);
  }
  // Deterministic vector derived from text; sufficient for mocked tests.
  let seed = 0.01;
  const value = String(text || '');
  for (let i = 0; i < value.length; i += 1) {
    seed += (value.charCodeAt(i) % 17) * 0.00001;
  }
  return fakeEmbedding(seed);
};

export const noDuplicateDetector = async () => ({
  isDuplicate: false,
  similarity: 0,
  threshold: env.duplicateThreshold,
});

export function createMemoryIssueVectorModel() {
  const docs = new Map();
  const keyFor = (filter) => `${filter.repo}:${filter.issueNumber}`;

  return {
    docs,
    find(filter = {}) {
      const result = Array.from(docs.values()).filter((doc) => {
        if (filter.repo && doc.repo !== filter.repo) return false;
        if (filter.embeddingModel && doc.embeddingModel !== filter.embeddingModel) {
          return false;
        }
        if (
          filter.embeddingDimensions &&
          doc.embeddingDimensions !== filter.embeddingDimensions
        ) {
          return false;
        }
        if (filter.issueNumber?.$ne && doc.issueNumber === filter.issueNumber.$ne) {
          return false;
        }
        return true;
      });
      const query = {
        select() {
          return query;
        },
        lean() {
          return Promise.resolve(result.map((doc) => ({ ...doc })));
        },
      };
      return query;
    },
    findOne(filter = {}) {
      const existing = docs.get(keyFor(filter)) || null;
      const query = {
        select() {
          return query;
        },
        lean() {
          return Promise.resolve(existing ? { ...existing } : null);
        },
      };
      return query;
    },
    findOneAndUpdate(filter = {}, update = {}) {
      const key = keyFor(filter);
      const existing = docs.get(key) || {};
      const next = {
        ...existing,
        ...(update.$set || {}),
      };
      docs.set(key, next);
      return {
        lean: () => Promise.resolve({ ...next }),
        then: (resolve, reject) => Promise.resolve({ ...next }).then(resolve, reject),
      };
    },
  };
}
