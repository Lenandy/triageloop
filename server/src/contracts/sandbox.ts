import { z } from 'zod';
import { IsoDateTimeSchema, SchemaVersionSchema } from './common';
import { TicketCategorySchema } from './assessment';

export const ServiceNameSchema = z.enum(['vpn', 'identity', 'software']);

export const SandboxUserSchema = z.object({
  userId: z.string().min(1),
  displayName: z.string().min(1),
  department: z.string().min(1),
  accountStatus: z.enum(['active', 'locked', 'disabled']),
  locked: z.boolean(),
  permissions: z.array(z.string()),
});

export const SandboxDeviceSchema = z.object({
  deviceId: z.string().min(1),
  userId: z.string().min(1),
  hostname: z.string().min(1),
  platform: z.string().min(1),
  compliant: z.boolean(),
  vpnClient: z.enum(['installed', 'missing', 'outdated']),
  installedSoftware: z.array(z.string()),
  lastSeenAt: IsoDateTimeSchema,
});

export const SandboxServiceSchema = z.object({
  service: ServiceNameSchema,
  status: z.enum(['operational', 'degraded', 'outage']),
  summary: z.string().min(1),
  activeIncident: z.string().min(1).optional(),
  updatedAt: IsoDateTimeSchema,
});

export const SandboxHistoryTicketSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  category: TicketCategorySchema,
  status: z.enum(['resolved', 'escalated']),
  summary: z.string().min(1),
  resolvedAt: IsoDateTimeSchema,
});

export const SandboxStateSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  users: z.array(SandboxUserSchema),
  devices: z.array(SandboxDeviceSchema),
  services: z.array(SandboxServiceSchema),
  history: z.array(SandboxHistoryTicketSchema),
});

export const UsersSeedFileSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  users: z.array(SandboxUserSchema),
});

export const DevicesSeedFileSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  devices: z.array(SandboxDeviceSchema),
});

export const ServicesSeedFileSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  services: z.array(SandboxServiceSchema),
});

export const HistorySeedFileSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  history: z.array(SandboxHistoryTicketSchema),
});

export type ServiceName = z.infer<typeof ServiceNameSchema>;
export type SandboxUser = z.infer<typeof SandboxUserSchema>;
export type SandboxDevice = z.infer<typeof SandboxDeviceSchema>;
export type SandboxService = z.infer<typeof SandboxServiceSchema>;
export type SandboxHistoryTicket = z.infer<typeof SandboxHistoryTicketSchema>;
export type SandboxState = z.infer<typeof SandboxStateSchema>;
