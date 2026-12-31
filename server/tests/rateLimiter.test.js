import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import {
  createChatRateLimiter,
  createLoginRateLimiter,
} from '../src/middleware/rateLimiter.js';

describe('rate limiter middleware', () => {
  it('uses the named express-rate-limit import and blocks chat traffic after the limit', async () => {
    const app = express();
    app.post(
      '/chat',
      createChatRateLimiter({ windowMs: 60000, limit: 2 }),
      (_req, res) => res.json({ ok: true })
    );

    const first = await request(app).post('/chat');
    const second = await request(app).post('/chat');
    const third = await request(app).post('/chat');

    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(third.status, 429);
    assert.match(third.body.error, /Too many messages/);
  });

  it('blocks login traffic after its configured limit', async () => {
    const app = express();
    app.post(
      '/login',
      createLoginRateLimiter({ windowMs: 60000, limit: 1 }),
      (_req, res) => res.json({ ok: true })
    );

    const first = await request(app).post('/login');
    const second = await request(app).post('/login');

    assert.equal(first.status, 200);
    assert.equal(second.status, 429);
    assert.match(second.body.error, /Too many login attempts/);
  });
});
