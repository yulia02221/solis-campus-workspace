import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'

const modelNames = ['Qwen3-1.7B-Q4_K_M', 'Qwen3-0.6B-Q4_K_M', 'Qwen3-1.7B-Q8_0', 'Qwen3-0.6B-Q8_0']

async function findModel() {
  for (const name of modelNames) {
    const file = new URL(`../data/models/${name}.gguf`, import.meta.url)
    const info = await stat(file).catch(() => null)
    if (info?.isFile() && info.size > 0) return { name, file, size: info.size, etag: `"${info.size}-${Math.trunc(info.mtimeMs)}"` }
  }
  return null
}

export function createAgentMiddleware() {
  return async (req, res, next) => {
    const pathname = req.url?.split('?')[0]
    if (pathname !== '/api/agent/status' && !pathname?.startsWith('/api/agent/model/')) return next()
    if (req.method !== 'HEAD' && req.method !== 'GET') return next()
    const model = await findModel()
    if (pathname === '/api/agent/status') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      return res.end(JSON.stringify({ available: Boolean(model), model: model?.name, size: model?.size ?? 0 }))
    }
    if (!model || pathname !== `/api/agent/model/${model.name}.gguf`) return res.writeHead(404).end()

    const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
    let start = 0
    let end = model.size - 1
    if (req.headers.range) {
      if (!range) return res.writeHead(416, { 'Content-Range': `bytes */${model.size}` }).end()
      start = Number(range[1])
      if (range[2]) end = Math.min(Number(range[2]), model.size - 1)
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= model.size) {
        return res.writeHead(416, { 'Content-Range': `bytes */${model.size}` }).end()
      }
    }
    res.writeHead(range ? 206 : 200, {
      'Content-Type': 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cache-Control': 'no-store',
      ETag: model.etag,
      ...(range && { 'Content-Range': `bytes ${start}-${end}/${model.size}` }),
    })
    if (req.method === 'HEAD') return res.end()
    const stream = createReadStream(model.file, { start, end })
    res.once('close', () => stream.destroy())
    stream.once('error', () => res.destroy())
    stream.pipe(res)
  }
}
