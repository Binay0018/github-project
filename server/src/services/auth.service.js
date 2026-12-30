import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { AdminUser } from '../models/AdminUser.js';
import { env } from '../config/env.js';

const BCRYPT_ROUNDS = 12;

export async function hashPassword(plainPassword) {
  return bcrypt.hash(plainPassword, BCRYPT_ROUNDS);
}

export async function verifyPassword(plainPassword, passwordHash) {
  return bcrypt.compare(plainPassword, passwordHash);
}

export function signAdminToken(admin) {
  return jwt.sign(
    {
      sub: String(admin._id),
      email: admin.email,
      name: admin.name,
      role: admin.role,
    },
    env.jwtSecret,
    { expiresIn: env.authTokenExpiresIn }
  );
}

export function verifyAdminToken(token) {
  return jwt.verify(token, env.jwtSecret);
}

export function getAuthCookieOptions() {
  return {
    httpOnly: true,
    secure: env.authCookieSecure,
    sameSite: env.authCookieSameSite,
    ...(env.authCookieDomain ? { domain: env.authCookieDomain } : {}),
    path: '/',
    maxAge: 24 * 60 * 60 * 1000, // 1 day
  };
}

export async function authenticateAdmin(email, password) {
  const normalizedEmail = email.trim().toLowerCase();
  const admin = await AdminUser.findOne({ email: normalizedEmail }).select(
    '+passwordHash'
  );

  if (!admin) {
    return null;
  }

  const isMatch = await verifyPassword(password, admin.passwordHash);
  if (!isMatch) {
    return null;
  }

  const token = signAdminToken(admin);
  return {
    token,
    user: {
      id: String(admin._id),
      email: admin.email,
      name: admin.name,
      role: admin.role,
    },
  };
}

export async function seedAdminFromEnv() {
  const email = env.adminEmail.trim().toLowerCase();
  const password = env.adminPassword;

  if (!email || !password || password === 'change_this_password') {
    throw new Error(
      'ADMIN_EMAIL and a strong ADMIN_PASSWORD must be set in .env before seeding.'
    );
  }

  const existing = await AdminUser.findOne({ email });
  if (existing) {
    return { created: false, email: existing.email };
  }

  const passwordHash = await hashPassword(password);
  const admin = await AdminUser.create({
    email,
    passwordHash,
    name: 'Administrator',
    role: 'admin',
  });

  return { created: true, email: admin.email };
}
