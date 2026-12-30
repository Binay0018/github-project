import { env } from './env.js';

export const SEVERITY_LABEL_MAP = {
  low: 'priority:low',
  medium: 'priority:medium',
  high: 'priority:high',
  critical: 'priority:critical',
};

export const COMPONENT_LABEL_MAP = {
  auth: 'component:auth',
  ui: 'component:ui',
  api: 'component:api',
  payments: 'component:payments',
  other: 'component:other',
};

export const TYPE_LABEL_MAP = {
  bug: 'bug',
  feature_request: 'enhancement',
};

export const LABEL_COLORS = {
  'priority:low': '0e8a16',
  'priority:medium': 'fbca04',
  'priority:high': 'd93f0b',
  'priority:critical': 'b60205',
  'component:auth': '1d76db',
  'component:ui': '5319e7',
  'component:api': '006b75',
  'component:payments': '0052cc',
  'component:other': 'c5def5',
  bug: 'd73a4a',
  enhancement: 'a2eeef',
};

export function getLabelsForReport(report) {
  const labels = new Set();
  const type = report.adminReview?.type || report.aiPrediction?.type;
  const severity = report.adminReview?.severity || report.aiPrediction?.severity;
  const component = report.adminReview?.component || report.aiPrediction?.component;

  if (type && TYPE_LABEL_MAP[type]) {
    labels.add(TYPE_LABEL_MAP[type]);
  }
  if (type === 'bug' && severity && SEVERITY_LABEL_MAP[severity]) {
    labels.add(SEVERITY_LABEL_MAP[severity]);
  }
  if (component && COMPONENT_LABEL_MAP[component]) {
    labels.add(COMPONENT_LABEL_MAP[component]);
  }

  return Array.from(labels);
}

export function getAssigneesForComponent(component, assigneeMap = env.assignees) {
  const username = assigneeMap?.[component]?.trim();
  return username ? [username] : [];
}
