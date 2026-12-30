import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateAiDecision } from '../src/services/aiValidator.js';

describe('validateAiDecision', () => {
  it('validates a well-formed bug JSON response (even with markdown fences)', () => {
    const raw = `\`\`\`json
    {
      "intent": "bug",
      "title": "Checkout button freezes on Safari",
      "summary": "Clicking Pay Now does nothing on Safari 17.",
      "steps": ["Add item to cart", "Click Pay Now"],
      "expected": "Payment modal opens",
      "actual": "Button stays disabled",
      "browser": "Safari 17",
      "severity": "high",
      "component": "payments",
      "confidence": 0.91
    }
    \`\`\``;

    const result = validateAiDecision(raw, 1);
    assert.equal(result.intent, 'bug');
    assert.equal(result.severity, 'high');
    assert.equal(result.component, 'payments');
    assert.equal(result.confidence, 0.91);
  });

  it('validates a grounded question response', () => {
    const raw = JSON.stringify({
      intent: 'question',
      answer: 'Reset links expire after 15 minutes.',
      answeredFromDocs: true,
      confidence: 0.95,
    });

    const result = validateAiDecision(raw, 0);
    assert.equal(result.intent, 'question');
    assert.equal(result.answeredFromDocs, true);
  });

  it('rejects need_info when followUpCount has already reached 3', () => {
    const raw = JSON.stringify({
      intent: 'need_info',
      followUpQuestion: 'Which browser are you using?',
      confidence: 0.4,
    });

    assert.throws(
      () => validateAiDecision(raw, 3),
      /max limit of 3/
    );
  });

  it('rejects invalid severity or confidence out of range', () => {
    const raw = JSON.stringify({
      intent: 'bug',
      title: 'Broken page',
      summary: 'Page fails to load',
      severity: 'extreme',
      component: 'ui',
      confidence: 1.5,
    });

    assert.throws(() => validateAiDecision(raw, 0));
  });
});
