const TEST_SUFFIX = '_test';

/**
 * Derives a dedicated test database URI from a MongoDB URI without ever
 * returning the main database. Credentials, hosts, and query options are kept.
 */
export function deriveTestMongoUri(uri, suffix = TEST_SUFFIX) {
  if (typeof uri !== 'string') {
    throw new Error('MongoDB URI must be a string.');
  }

  const trimmed = uri.trim();
  const schemeEnd = trimmed.indexOf('://');
  const scheme = schemeEnd > 0 ? trimmed.slice(0, schemeEnd).toLowerCase() : '';
  if (scheme !== 'mongodb' && scheme !== 'mongodb+srv') {
    throw new Error('MongoDB URI must start with mongodb:// or mongodb+srv://.');
  }

  const prefix = trimmed.slice(0, schemeEnd + 3); // e.g. "mongodb://"
  const authorityStart = prefix.length;
  const queryIndex = trimmed.indexOf('?', authorityStart);
  const beforeQuery = queryIndex === -1 ? trimmed : trimmed.slice(0, queryIndex);
  const query = queryIndex === -1 ? '' : trimmed.slice(queryIndex);

  const pathIndex = beforeQuery.indexOf('/', authorityStart);
  const authority =
    pathIndex === -1
      ? beforeQuery.slice(authorityStart)
      : beforeQuery.slice(authorityStart, pathIndex);
  const existingDb =
    pathIndex === -1 ? '' : beforeQuery.slice(pathIndex + 1);

  if (!authority) {
    throw new Error('MongoDB URI is missing a host.');
  }

  const dbName = existingDb ? decodeURIComponent(existingDb) : 'ai-bug-router';
  const safeSuffix = suffix.startsWith('_') ? suffix : `_${suffix}`;
  const testDbName = dbName.endsWith(safeSuffix)
    ? dbName
    : `${dbName}${safeSuffix}`;

  return `${prefix}${authority}/${encodeURIComponent(testDbName)}${query}`;
}
