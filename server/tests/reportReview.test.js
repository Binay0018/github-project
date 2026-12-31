import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Report } from '../src/models/Report.js';
import {
  approveAndSyncReport,
  rejectReport,
} from '../src/services/report.service.js';

describe('Admin review state transition guards', () => {
  const originalFindById = Report.findById;

  afterEach(() => {
    Report.findById = originalFindById;
  });

  it('blocks approval edits while GitHub issue creation is already in progress', async () => {
    let saved = false;
    const reportDoc = {
      _id: '507f1f77bcf86cd799439041',
      status: 'creating_issue',
      extracted: { title: 'Original title', summary: 'Original summary' },
      aiPrediction: { type: 'bug' },
      adminReview: {},
      save: async () => {
        saved = true;
      },
    };
    Report.findById = async () => reportDoc;

    await assert.rejects(
      () =>
        approveAndSyncReport(
          reportDoc._id,
          { title: 'Edited title' },
          '507f1f77bcf86cd799439011'
        ),
      (err) =>
        err.statusCode === 409 &&
        /already in progress/.test(err.message)
    );

    assert.equal(saved, false);
    assert.equal(reportDoc.extracted.title, 'Original title');
  });

  it('blocks rejection while GitHub issue creation is in progress', async () => {
    let saved = false;
    const reportDoc = {
      _id: '507f1f77bcf86cd799439042',
      status: 'creating_issue',
      aiPrediction: { type: 'bug' },
      adminReview: {},
      save: async () => {
        saved = true;
      },
    };
    Report.findById = async () => reportDoc;

    await assert.rejects(
      () => rejectReport(reportDoc._id, '507f1f77bcf86cd799439011'),
      (err) =>
        err.statusCode === 409 &&
        /while GitHub issue creation is in progress/.test(err.message)
    );

    assert.equal(saved, false);
    assert.equal(reportDoc.status, 'creating_issue');
  });
});
