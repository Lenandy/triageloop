import { TicketSchema, type Ticket } from '../contracts';
import type { TicketStore } from '../tickets';

export class InMemoryTicketStore implements TicketStore {
  private tickets: Map<string, Ticket>;

  constructor(private readonly initialTickets: Ticket[]) {
    this.tickets = this.buildMap(initialTickets);
  }

  async get(ticketId: string): Promise<Ticket | undefined> {
    const ticket = this.tickets.get(ticketId);
    return ticket ? structuredClone(ticket) : undefined;
  }

  async save(ticket: Ticket): Promise<void> {
    const parsed = TicketSchema.parse(ticket);
    this.tickets.set(parsed.id, structuredClone(parsed));
  }

  async list(): Promise<Ticket[]> {
    return [...this.tickets.values()].map((ticket) =>
      structuredClone(ticket),
    );
  }

  async reset(): Promise<void> {
    this.tickets = this.buildMap(this.initialTickets);
  }

  private buildMap(tickets: Ticket[]): Map<string, Ticket> {
    const map = new Map<string, Ticket>();
    for (const ticket of tickets) {
      const parsed = TicketSchema.parse(ticket);
      map.set(parsed.id, structuredClone(parsed));
    }
    return map;
  }
}
