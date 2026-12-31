import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { createOctokitClient } from '../services/github.service.js';
import { syncAllGitHubIssues } from '../services/issueIndex.service.js';

async function main() {
  if (!env.mongodbUri) {
    throw new Error('MONGODB_URI is not configured in .env.');
  }

  await mongoose.connect(env.mongodbUri, { serverSelectionTimeoutMS: 10000 });
  const octokit = createOctokitClient();

  try {
    console.log(
      `Indexing GitHub issues for ${env.githubOwner}/${env.githubRepo} into IssueVector...`
    );
    const summary = await syncAllGitHubIssues({
      octokit,
      owner: env.githubOwner,
      repo: env.githubRepo,
      onProgress: (result) => {
        console.log(
          `#${result.issueNumber} ${result.action} (${result.state})${result.contentChanged ? ' [text refreshed]' : ''}`
        );
      },
    });
    console.log(
      JSON.stringify(
        {
          repo: summary.repo,
          totalIssues: summary.totalIssues,
          indexed: summary.indexed,
          reindexed: summary.reindexed,
          metadataUpdated: summary.metadataUpdated,
          failedCount: summary.failed.length,
          failed: summary.failed,
        },
        null,
        2
      )
    );
    if (summary.failed.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error('Issue indexing failed:', err?.code || err?.message || err);
  process.exitCode = 1;
});
