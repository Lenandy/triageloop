import { z } from 'zod';

export const SCHEMA_VERSION = 1 as const;
export const PROMPT_VERSION = 'bootstrap-v3' as const;
export const FAKE_LLM_MODEL_ID = 'fake-llm-v1' as const;

export const SchemaVersionSchema = z.literal(SCHEMA_VERSION);
export const IsoDateTimeSchema = z.iso.datetime();
export const JsonObjectSchema = z.record(z.string(), z.unknown());

export type JsonObject = z.infer<typeof JsonObjectSchema>;
