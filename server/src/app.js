import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { env } from './config/env.js';
import { errorHandler } from './middleware/errorHandler.js';
import chatRoutes from './routes/chat.routes.js';

const app = express();

app.use(helmet());
app.use(
  cors({
    origin: env.clientUrl,
    credentials: true,
  })
);
app.use(express.json({ limit: '1mb' }));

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

app.use(errorHandler);

export default app;
