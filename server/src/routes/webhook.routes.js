import { Router } from 'express';
import {
  handleGitHubIssueEvent,
  verifyWebhookSignature,
} from '../services/webhook.service.js';

const router = Router();

router.post('/github', async (req, res, next) => {
  try {
    const signature = req.headers['x-hub-signature-256'];
    const eventName = req.headers['x-github-event'];

    if (!verifyWebhookSignature(req.body, signature)) {
      return res.status(401).json({ error: 'Invalid webhook signature.' });
    }

    if (eventName === 'ping') {
      return res.json({ ok: true, event: 'ping' });
    }

    const payload = JSON.parse(req.body.toString('utf8'));

    if (eventName !== 'issues') {
      return res.json({ ok: true, ignored: true, event: eventName });
    }

    const result = await handleGitHubIssueEvent(payload);
    res.json({ ok: true, ...result });
  } catch (err) {
    next(err);
  }
});

export default router;
