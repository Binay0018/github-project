import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { env } from './config/env.js';
import { errorHandler } from './middleware/errorHandler.js';
import chatRoutes from './routes/chat.routes.js';
import authRoutes from './routes/auth.routes.js';
import adminRoutes from './routes/admin.routes.js';
import webhookRoutes from './routes/webhook.routes.js';

const app = express();

app.use(helmet());
app.use(
  cors({
    origin: env.clientUrl,
    credentials: true,
  })
);

// Raw body must be preserved for GitHub HMAC-SHA256 webhook signature verification
app.use(
  '/api/webhooks',
  express.raw({ type: 'application/json', limit: '1mb' }),
  webhookRoutes
);

app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

// Healthcheck endpoint
app.get('/api/health', (_req, res) => {
  const dbStateMap = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting',
  };

  res.json({
    status: 'ok',
    db: dbStateMap[mongoose.connection.readyState] || 'unknown',
    models: {
      chat: env.geminiChatModel,
      embedding: env.geminiEmbeddingModel,
    },
    timestamp: new Date().toISOString(),
  });
});

app.use('/api/chat', chatRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);

app.use(errorHandler);

export default app;
