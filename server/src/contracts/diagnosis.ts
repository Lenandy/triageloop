import { z } from 'zod';
import { JsonObjectSchema, SchemaVersionSchema } from './common';
import { ToolRiskSchema } from './tool';

export const DiagnosisOutcomeSchema = z.enum(['resolve', 'escalate']);

export const ProposedActionSchema = z.object({
  tool: z.string().min(1),
  args: JsonObjectSchema,
  rationale: z.string().min(1),
  risk: ToolRiskSchema,
});

export const DiagnosisSchema = z
  .object({
    schemaVersion: SchemaVersionSchema,
    summary: z.string().min(1),
    rootCause: z.string().min(1),
    evidenceRefs: z.array(z.string().min(1)),
    proposedAction: ProposedActionSchema.optional(),
    outcome: DiagnosisOutcomeSchema,
  })
  .superRefine((diagnosis, ctx) => {
    if (diagnosis.outcome === 'escalate' && diagnosis.proposedAction) {
      ctx.addIssue({
        code: 'custom',
        path: ['proposedAction'],
        message:
          'proposedAction is only allowed when outcome is "resolve"; omit proposedAction when escalating',
      });
    }
  });

export type Diagnosis = z.infer<typeof DiagnosisSchema>;
export type DiagnosisOutcome = z.infer<typeof DiagnosisOutcomeSchema>;
export type ProposedAction = z.infer<typeof ProposedActionSchema>;
