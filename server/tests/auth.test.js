import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import app from '../src/app.js';
import { AdminUser } from '../src/models/AdminUser.js';
import { hashPassword, seedAdminFromEnv } from '../src/services/auth.service.js';
import { env } from '../src/config/env.js';

describe('Admin authentication & protected routes', () => {
  const originalFindOne = AdminUser.findOne;
  const originalCreate = AdminUser.create;
  const originalEmail = env.adminEmail;
  const originalPassword = env.adminPassword;

  afterEach(() => {
    AdminUser.findOne = originalFindOne;
    AdminUser.create = originalCreate;
    env.adminEmail = originalEmail;
    env.adminPassword = originalPassword;
  });

  it('seeds initial admin from environment variables', async () => {
    env.adminEmail = 'lead@example.com';
    env.adminPassword = 'StrongPassword123!';

    AdminUser.findOne = async () => null;
    let createdPayload = null;
    AdminUser.create = async (doc) => {
      createdPayload = doc;
      return { email: doc.email };
    };

    const result = await seedAdminFromEnv();
    assert.equal(result.created, true);
    assert.equal(result.email, 'lead@example.com');
    assert.ok(createdPayload.passwordHash.startsWith('$2'));
    assert.notEqual(createdPayload.passwordHash, env.adminPassword);
  });

  it('logs in with valid credentials, sets HttpOnly cookie, accesses protected route, and logs out', async () => {
    const hash = await hashPassword('CorrectPass123!');
    AdminUser.findOne = () => ({
      select: async () => ({
        _id: '507f1f77bcf86cd799439011',
        email: 'admin@example.com',
        name: 'Administrator',
        role: 'admin',
        passwordHash: hash,
      }),
    });

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'admin@example.com', password: 'CorrectPass123!' });

    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.user.email, 'admin@example.com');
    assert.equal(loginRes.body.user.passwordHash, undefined);

    const cookies = loginRes.headers['set-cookie'];
    assert.ok(Array.isArray(cookies) && cookies.length > 0);
    assert.match(cookies[0], /HttpOnly/i);

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Cookie', cookies);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.user.email, 'admin@example.com');

    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', cookies);
    assert.equal(logoutRes.status, 200);
    assert.equal(logoutRes.body.ok, true);
  });

  it('rejects invalid login credentials with 401', async () => {
    const hash = await hashPassword('CorrectPass123!');
    AdminUser.findOne = () => ({
      select: async () => ({
        _id: '507f1f77bcf86cd799439011',
        email: 'admin@example.com',
        name: 'Administrator',
        role: 'admin',
        passwordHash: hash,
      }),
    });

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'admin@example.com', password: 'WrongPassword' });

    assert.equal(res.status, 401);
  });

  it('blocks unauthenticated access to protected admin routes', async () => {
    const meRes = await request(app).get('/api/auth/me');
    assert.equal(meRes.status, 401);

    const reportsRes = await request(app).get('/api/admin/reports');
    assert.equal(reportsRes.status, 401);

    const approveRes = await request(app)
      .post('/api/admin/reports/507f1f77bcf86cd799439011/approve')
      .send({});
    assert.equal(approveRes.status, 401);
  });
});
