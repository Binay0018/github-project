import app from './src/app.js';
import { env } from './src/config/env.js';
import { connectDB } from './src/config/db.js';

async function startServer() {
  try {
    await connectDB();
  } catch (err) {
    console.warn('Starting server without active MongoDB connection:', err.message);
  }

  app.listen(env.port, () => {
    console.log(`Server running on http://localhost:${env.port}`);
  });
}

startServer();
