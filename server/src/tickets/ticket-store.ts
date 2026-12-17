import type { Ticket } from '../contracts';

export interface TicketStore {
  get(ticketId: string): Promise<Ticket | undefined>;
  save(ticket: Ticket): Promise<void>;
  list(): Promise<Ticket[]>;
  reset(): Promise<void>;
}
