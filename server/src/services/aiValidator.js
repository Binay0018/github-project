import { z } from 'zod';

export const needInfoSchema = z.object({
  intent: z.literal('need_info'),
  followUpQuestion: z.string().min(1).max(600),
  confidence: z.number().min(0).max(1).default(0.5),
});

export const questionSchema = z.object({
  intent: z.literal('question'),
  answer: z.string().min(1).max(2000),
  answeredFromDocs: z.boolean().default(true),
  confidence: z.number().min(0).max(1),
});

export const bugSchema = z.object({
  intent: z.literal('bug'),
  title: z.string().min(3).max(200),
  summary: z.string().min(5).max(2000),
  steps: z.array(z.string().min(1)).default([]),
  expected: z.string().default('Not specified'),
  actual: z.string().default('Not specified'),
  browser: z.string().default('Not specified'),
  severity: z.enum(['low', 'medium', 'high', 'critical']),
  component: z.enum(['auth', 'ui', 'api', 'payments', 'other']),
  confidence: z.number().min(0).max(1),
});

export const featureRequestSchema = z.object({
  intent: z.literal('feature_request'),
  title: z.string().min(3).max(200),
  summary: z.string().min(5).max(2000),
  component: z.enum(['auth', 'ui', 'api', 'payments', 'other']).default('other'),
  confidence: z.number().min(0).max(1),
});

export const aiDecisionSchema = z.discriminatedUnion('intent', [
  needInfoSchema,
  questionSchema,
  bugSchema,
  featureRequestSchema,
]);

/**
 * Parses and validates raw JSON text from Gemini.
 * Strips markdown code fences if the model wraps its JSON output.
 */
export function validateAiDecision(rawText, followUpCount = 0) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error('Empty AI response.');
  }

  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const parsed = JSON.parse(cleaned);
  const validated = aiDecisionSchema.parse(parsed);

  // Hard cap: never allow more than 3 follow-ups
  if (validated.intent === 'need_info' && followUpCount >= 3) {
    throw new Error('AI attempted a follow-up after reaching the max limit of 3.');
  }

  return validated;
}
