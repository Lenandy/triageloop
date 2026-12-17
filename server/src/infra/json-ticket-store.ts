import { join } from 'node:path';
import {
  SCHEMA_VERSION,
  TicketSchema,
  TicketSeedFileSchema,
  type Ticket,
} from '../contracts';
import type { TicketStore } from '../tickets';
import {
  JsonFileError,
  readOptionalJsonFile,
  writeJsonFileAtomic,
} from './json-file';
import { loadSandboxSeed } from './seed-loader';

export interface JsonTicketStoreOptions {
  runtimeDir: string;
  seedDir: string;
}

export class JsonTicketStore implements TicketStore {
  private readonly filePath: string;

  constructor(private readonly options: JsonTicketStoreOptions) {
    this.filePath = join(options.runtimeDir, 'tickets.json');
  }

  async get(ticketId: string): Promise<Ticket | undefined> {
    const file = await this.loadFile();
    return file.tickets.find((ticket) => ticket.id === ticketId);
  }

  async save(ticket: Ticket): Promise<void> {
    const parsed = TicketSchema.parse(ticket);
    const file = await this.loadFile();
    const index = file.tickets.findIndex((item) => item.id === parsed.id);
    if (index >= 0) {
      file.tickets[index] = parsed;
    } else {
      file.tickets.push(parsed);
    }
    await writeJsonFileAtomic(
      this.filePath,
      TicketSeedFileSchema.parse({
        schemaVersion: SCHEMA_VERSION,
        tickets: file.tickets,
      }),
    );
  }

  async list(): Promise<Ticket[]> {
    const file = await this.loadFile();
    return structuredClone(file.tickets);
  }

  async reset(): Promise<void> {
    const seed = await loadSandboxSeed(this.options.seedDir);
    await writeJsonFileAtomic(
      this.filePath,
      TicketSeedFileSchema.parse({
        schemaVersion: SCHEMA_VERSION,
        tickets: seed.tickets,
      }),
    );
  }

  private async loadFile(): Promise<{ schemaVersion: 1; tickets: Ticket[] }> {
    const raw = await readOptionalJsonFile(this.filePath);
    if (raw === undefined) {
      throw new JsonFileError(
        `Runtime tickets file not found: ${this.filePath}. Run sandbox reset first.`,
        this.filePath,
      );
    }
    return TicketSeedFileSchema.parse(raw);
  }
}
