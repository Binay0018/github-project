import { env } from '../config/env.js';
import { verifyAdminToken } from '../services/auth.service.js';

export function requireAdmin(req, res, next) {
  try {
    const cookieToken = req.cookies?.[env.authCookieName];
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : null;

    const token = cookieToken || bearerToken;
    if (!token) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const payload = verifyAdminToken(token);
    if (payload.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required.' });
    }

    req.admin = {
      id: payload.sub,
      email: payload.email,
      name: payload.name || 'Admin',
      role: payload.role,
    };
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired session.' });
  }
}
