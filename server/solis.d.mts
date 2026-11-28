import type { IncomingMessage, ServerResponse } from 'node:http'

type Middleware = ((req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void) => void | Promise<void>) & {
  close: () => void
}

interface SolisMiddlewareOptions {
  dataDir?: string
  catalog?: unknown
  store?: unknown
  modelKeys?: Map<string, string>
  competitionPort?: number
}

export function createSolisMiddleware(options?: SolisMiddlewareOptions): Middleware
