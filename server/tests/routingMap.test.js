import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getAssigneesForComponent,
  getLabelsForReport,
} from '../src/config/routingMap.js';

describe('routingMap', () => {
  it('maps bug severity, component, and type to GitHub labels', () => {
    const labels = getLabelsForReport({
      aiPrediction: {
        type: 'bug',
        severity: 'critical',
        component: 'payments',
      },
    });

    assert.deepEqual(labels.sort(), [
      'bug',
      'component:payments',
      'priority:critical',
    ]);
  });

  it('prefers adminReview overrides when mapping labels', () => {
    const labels = getLabelsForReport({
      aiPrediction: {
        type: 'bug',
        severity: 'low',
        component: 'other',
      },
      adminReview: {
        severity: 'high',
        component: 'auth',
      },
    });

    assert.deepEqual(labels.sort(), [
      'bug',
      'component:auth',
      'priority:high',
    ]);
  });

  it('maps feature_request to enhancement without priority label', () => {
    const labels = getLabelsForReport({
      aiPrediction: {
        type: 'feature_request',
        severity: 'low',
        component: 'ui',
      },
    });

    assert.deepEqual(labels.sort(), ['component:ui', 'enhancement']);
  });

  it('maps component to configured assignee or empty array when unset', () => {
    const map = { auth: 'alice-dev', ui: '', api: 'bob-api' };

    assert.deepEqual(getAssigneesForComponent('auth', map), ['alice-dev']);
    assert.deepEqual(getAssigneesForComponent('ui', map), []);
    assert.deepEqual(getAssigneesForComponent('payments', map), []);
  });
});
