import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createSigameMcpServer } from './server.js';

interface ParsedArgs {
  allowedRoots: string[];
  enableNetwork: boolean;
  maxReadQuestions: number;
  maxReadBytes: number;
  help: boolean;
  version: boolean;
}

function parseCliArgs(argv: string[]): ParsedArgs {
  const allowedRoots: string[] = [];
  let enableNetwork = true;
  let maxReadQuestions = 120;
  let maxReadBytes = 64 * 1024;
  let help = false;
  let version = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--version' || arg === '-v') {
      version = true;
    } else if (arg === '--offline') {
      enableNetwork = false;
    } else if (arg === '--allowed-roots' || arg === '--allowed-root') {
      const next = argv[++i];
      if (!next) throw new Error(`${arg} requires a directory path`);
      for (const part of next.split(',')) {
        const trimmed = part.trim();
        if (trimmed) allowedRoots.push(trimmed);
      }
    } else if (arg.startsWith('--allowed-roots=')) {
      const val = arg.slice('--allowed-roots='.length);
      for (const part of val.split(',')) {
        const trimmed = part.trim();
        if (trimmed) allowedRoots.push(trimmed);
      }
    } else if (arg === '--max-read-questions') {
      maxReadQuestions = Math.max(1, parseInt(argv[++i] || '120', 10) || 120);
    } else if (arg === '--max-read-bytes') {
      maxReadBytes = Math.max(4096, parseInt(argv[++i] || '65536', 10) || 65536);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return {
    allowedRoots: allowedRoots.length > 0 ? allowedRoots : [process.cwd()],
    enableNetwork,
    maxReadQuestions,
    maxReadBytes,
    help,
    version,
  };
}

function printHelp(): void {
  process.stderr.write(`sigame-mcp v0.1.0 — Local stdio MCP server for SIGame (.siq) quiz packs

Usage:
  sigame-mcp [--allowed-roots <dir1,dir2>] [--offline]

Options:
  --allowed-roots <dirs>     Comma-separated (or repeated) directories the server may read/write (default: cwd)
  --offline                  Disable outbound network actions (media.embed and media.check checkExternal)
  --max-read-questions <n>   Auto-outline threshold for read_pack (default: 120)
  --max-read-bytes <n>       Auto-outline JSON byte threshold for read_pack (default: 65536)
  -v, --version              Print version and exit
  -h, --help                 Print this help and exit
`);
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    process.exit(0);
  }
  if (args.version) {
    process.stderr.write('sigame-mcp 0.1.0\n');
    process.exit(0);
  }

  const { server } = createSigameMcpServer({
    allowedRoots: args.allowedRoots,
    enableNetwork: args.enableNetwork,
    maxReadQuestions: args.maxReadQuestions,
    maxReadBytes: args.maxReadBytes,
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write(
    `[sigame-mcp] Ready (stdio, mode=${args.enableNetwork ? 'network-enabled' : 'offline'}, roots=${args.allowedRoots.join(', ')})\n`
  );
}

main().catch(err => {
  process.stderr.write(`[sigame-mcp] Fatal error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
