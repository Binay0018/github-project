import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import {
  authenticateAdmin,
  getAuthCookieOptions,
} from '../services/auth.service.js';
import { requireAdmin } from '../middleware/auth.js';
import { loginRateLimiter } from '../middleware/rateLimiter.js';

const router = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

router.post('/login', loginRateLimiter, async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid email and password are required.' });
    }

    const result = await authenticateAdmin(
      parsed.data.email,
      parsed.data.password
    );
    if (!result) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    res.cookie(env.authCookieName, result.token, getAuthCookieOptions());
    res.json({ user: result.user });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', (_req, res) => {
  const options = getAuthCookieOptions();
  delete options.maxAge;
  res.clearCookie(env.authCookieName, options);
  res.json({ ok: true });
});

router.get('/me', requireAdmin, (req, res) => {
  res.json({ user: req.admin });
});

export default router;
