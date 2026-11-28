import type { IncomingMessage, ServerResponse } from 'node:http'

type Middleware = (req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void) => void | Promise<void>

export function createMonitorMiddleware(): Middleware
export function startScheduledMonitoring(): Promise<() => void>
export function runRefresh(ids?: string[]): Promise<boolean>
