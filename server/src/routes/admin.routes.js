import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin } from '../middleware/auth.js';
import {
  approveAndSyncReport,
  getDashboardStats,
  getReportWithConversation,
  listReports,
  rejectReport,
} from '../services/report.service.js';
import {
  COMPONENT_LABEL_MAP,
  SEVERITY_LABEL_MAP,
  TYPE_LABEL_MAP,
} from '../config/routingMap.js';
import { env } from '../config/env.js';

const router = Router();

// Protect all admin routes
router.use(requireAdmin);

const approveBodySchema = z.object({
  title: z.string().min(3).max(200).optional(),
  summary: z.string().min(5).max(2000).optional(),
  severity: z.enum(['low', 'medium', 'high', 'critical']).optional(),
  component: z.enum(['auth', 'ui', 'api', 'payments', 'other']).optional(),
});

router.get('/stats', async (_req, res, next) => {
  try {
    const stats = await getDashboardStats();
    res.json(stats);
  } catch (err) {
    next(err);
  }
});

router.get('/reports', async (req, res, next) => {
  try {
    const data = await listReports({
      search: req.query.search,
      status: req.query.status,
      severity: req.query.severity,
      type: req.query.type,
      page: req.query.page,
      limit: req.query.limit,
    });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.get('/reports/:id', async (req, res, next) => {
  try {
    const data = await getReportWithConversation(req.params.id);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.post('/reports/:id/approve', async (req, res, next) => {
  try {
    const parsed = approveBodySchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid report edit payload.',
        details: parsed.error.flatten(),
      });
    }

    const result = await approveAndSyncReport(
      req.params.id,
      parsed.data,
      req.admin.id
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/reports/:id/reject', async (req, res, next) => {
  try {
    const report = await rejectReport(req.params.id, req.admin.id);
    res.json({ report });
  } catch (err) {
    next(err);
  }
});

router.get('/routing-map', (_req, res) => {
  res.json({
    labels: {
      severity: SEVERITY_LABEL_MAP,
      component: COMPONENT_LABEL_MAP,
      type: TYPE_LABEL_MAP,
    },
    assignees: env.assignees,
  });
});

export default router;
