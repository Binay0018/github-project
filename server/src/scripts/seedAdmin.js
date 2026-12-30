import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { seedAdminFromEnv } from '../services/auth.service.js';

async function run() {
  await connectDB();
  const result = await seedAdminFromEnv();
  if (result.created) {
    console.log(`Initial admin created for ${result.email}`);
  } else {
    console.log(`Admin already exists for ${result.email}`);
  }
}

run()
  .catch((err) => {
    console.error('Failed to seed admin:', err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
