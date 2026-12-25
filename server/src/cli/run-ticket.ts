import {
  createDefaultTicketRuntimeService,
  loadEnvFileIfPresent,
} from '../composition/app-runtime';
import { runTicketCli, TICKET_CLI_USAGE } from '../runtime';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(TICKET_CLI_USAGE);
    return;
  }
  loadEnvFileIfPresent();
  await runTicketCli(args, {
    createRuntime: () => createDefaultTicketRuntimeService(),
  });
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
