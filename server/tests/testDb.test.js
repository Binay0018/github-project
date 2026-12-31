import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deriveTestMongoUri } from '../src/config/testDb.js';

describe('deriveTestMongoUri', () => {
  it('adds a _test suffix to a local database URI', () => {
    assert.equal(
      deriveTestMongoUri('mongodb://localhost:27017/ai-bug-router'),
      'mongodb://localhost:27017/ai-bug-router_test'
    );
  });

  it('keeps credentials, hosts, and query options while preserving an existing suffix', () => {
    assert.equal(
      deriveTestMongoUri(
        'mongodb+srv://user:pass@cluster.example.net/support_test?retryWrites=true&w=majority'
      ),
      'mongodb+srv://user:pass@cluster.example.net/support_test?retryWrites=true&w=majority'
    );
    assert.equal(
      deriveTestMongoUri(
        'mongodb+srv://user:pass@cluster.example.net/?retryWrites=true'
      ),
      'mongodb+srv://user:pass@cluster.example.net/ai-bug-router_test?retryWrites=true'
    );
  });

  it('rejects non-MongoDB and host-less URIs', () => {
    assert.throws(
      () => deriveTestMongoUri('http://localhost:27017/db'),
      /must start with mongodb/
    );
    assert.throws(
      () => deriveTestMongoUri('mongodb:///db'),
      /missing a host/
    );
  });
});
