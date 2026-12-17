import { join } from 'node:path';
import {
  DevicesSeedFileSchema,
  HistorySeedFileSchema,
  SCHEMA_VERSION,
  ServicesSeedFileSchema,
  TicketSeedFileSchema,
  UsersSeedFileSchema,
  type SandboxState,
  type Ticket,
} from '../contracts';
import { readJsonFile } from './json-file';

export interface LoadedSandboxSeed {
  sandbox: SandboxState;
  tickets: Ticket[];
}

export async function loadSandboxSeed(
  seedDir: string,
): Promise<LoadedSandboxSeed> {
  const [usersFile, devicesFile, servicesFile, historyFile, ticketsFile] =
    await Promise.all([
      readJsonFile(join(seedDir, 'users.json')).then((raw) =>
        UsersSeedFileSchema.parse(raw),
      ),
      readJsonFile(join(seedDir, 'devices.json')).then((raw) =>
        DevicesSeedFileSchema.parse(raw),
      ),
      readJsonFile(join(seedDir, 'services.json')).then((raw) =>
        ServicesSeedFileSchema.parse(raw),
      ),
      readJsonFile(join(seedDir, 'ticket-history.json')).then((raw) =>
        HistorySeedFileSchema.parse(raw),
      ),
      readJsonFile(join(seedDir, 'tickets.json')).then((raw) =>
        TicketSeedFileSchema.parse(raw),
      ),
    ]);

  return {
    sandbox: {
      schemaVersion: SCHEMA_VERSION,
      users: usersFile.users,
      devices: devicesFile.devices,
      services: servicesFile.services,
      history: historyFile.history,
    },
    tickets: ticketsFile.tickets,
  };
}
