import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import { createAgentMiddleware } from '../../../server/agent.mjs'
import { createMonitorMiddleware } from '../../../server/monitor.mjs'

function request(method: string, url: string, headers: Record<string, string> = {}) {
  return { method, url, headers } as IncomingMessage
}

async function dispatch(middlewares: Array<(req: IncomingMessage, res: ServerResponse, next: () => void) => Promise<void> | void>, req: IncomingMessage) {
  let statusCode = 200
  let body = ''
  const res = {
    get statusCode() { return statusCode },
    set statusCode(value: number) { statusCode = value },
    setHeader() {},
    writeHead(value: number) { statusCode = value },
    end(value = '') { body = value },
  } as unknown as ServerResponse
  let index = 0
  const next = async () => {
    const middleware = middlewares[index++]
    if (middleware) await middleware(req, res, next)
  }
  await next()
  return { statusCode, body }
}

describe('本地 API 中间件', () => {
  const middlewares = [createAgentMiddleware(), createMonitorMiddleware()]

  it('Agent 状态接口先于监控中间件命中，并返回明确的可用性', async () => {
    const response = await dispatch(middlewares, request('GET', '/api/agent/status'))
    expect(response.statusCode).toBe(200)
    const status = JSON.parse(response.body)
    expect(status.available).toBeTypeOf('boolean')
    expect(status).toHaveProperty('size')
  })

  it('赛事目录仍由监控服务提供', async () => {
    const response = await dispatch(middlewares, request('GET', '/api/competitions'))
    expect(response.statusCode).toBe(200)
    expect(JSON.parse(response.body).competitions).toBeInstanceOf(Array)
  })
})
