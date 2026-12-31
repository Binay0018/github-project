import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';

export const CHAT_RATE_WINDOW_MS = 60 * 1000; // 1 minute
export const CHAT_RATE_LIMIT = 20; // max 20 chat requests per IP per minute

export function createChatRateLimiter({
  windowMs = CHAT_RATE_WINDOW_MS,
  limit = CHAT_RATE_LIMIT,
} = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: 'Too many messages sent. Please wait a minute before trying again.',
    },
  });
}

export function createLoginRateLimiter({
  windowMs = 15 * 60 * 1000, // 15 minutes
  limit = env.authLoginRateLimit,
} = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: 'Too many login attempts. Please try again later.',
    },
  });
}

export const chatRateLimiter = createChatRateLimiter();
export const loginRateLimiter = createLoginRateLimiter();
