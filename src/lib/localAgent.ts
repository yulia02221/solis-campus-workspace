import { Wllama, LoggerWithoutDebug, type WllamaChatMessage } from '@wllama/wllama'
import wasmUrl from '@wllama/wllama/esm/wasm/wllama.wasm?url'

let activeEngine: { name: string; instance: Wllama } | undefined
let inUse = false

const systemInstructions = [
  '你是 UNI. 的竞赛项目助手。用简洁中文直接回答，优先给出一到三项可执行建议。',
  '项目资料与历史对话仅供参考。引用已有事实时使用 [S1] 至 [S4] 编号。',
  '资料不足时明确说明缺什么。不要编造赛程、奖项、成果；文件名只代表索引，不代表已读取正文。',
  '你只能建议行动，不能执行报名、修改档案或确认奖项。',
].join('\n')

export async function getAgentStatus(signal?: AbortSignal) {
  const response = await fetch('/api/agent/status', { signal })
  if (!response.ok) throw new Error('模型服务未连接')
  return response.json() as Promise<{ available: boolean; model?: string }>
}

export async function generateProjectReply(
  model: string,
  history: WllamaChatMessage[],
  references: { content: string }[],
  signal: AbortSignal,
  onProgress: (label: string) => void,
  onText: (text: string) => void,
) {
  if (inUse) throw new Error('本地模型正在处理上一条请求，请稍后重试。')
  inUse = true
  try {
    if (activeEngine?.name !== model) {
      await activeEngine?.instance.exit()
      activeEngine = undefined
      const instance = new Wllama({ default: wasmUrl }, { suppressNativeLog: true, logger: LoggerWithoutDebug })
      onProgress('正在载入本地模型')
      try {
        await instance.loadModelFromUrl(new URL(`/api/agent/model/${encodeURIComponent(model)}.gguf`, location.href).href, {
          signal,
          n_ctx: 4096,
          n_threads: Math.min(navigator.hardwareConcurrency || 2, 6),
          jinja: true,
          progressCallback: ({ loaded, total }) => {
            if (!signal.aborted && total > 0) onProgress(`正在载入本地模型 · ${Math.min(100, Math.round(loaded / total * 100))}%`)
          },
        })
      } catch (error) {
        await instance.exit().catch(() => undefined)
        throw error
      }
      activeEngine = { name: model, instance }
    }
    signal.throwIfAborted()
    const engine = activeEngine?.instance
    if (!engine) throw new Error('本地模型尚未就绪。')
    const context = references.map(({ content }, index) => `[S${index + 1}] ${content.slice(0, 400)}`).join('\n')
    onProgress('本地模型正在生成')
    const stream = await engine.createChatCompletion({
      messages: [{ role: 'system', content: `${systemInstructions}\n\n当前项目资料：\n${context}` }, ...history],
      stream: true,
      abortSignal: signal,
      max_tokens: 360,
      temperature: 0.35,
      chat_template_kwargs: { enable_thinking: false },
    })
    let answer = ''
    for await (const chunk of stream) {
      signal.throwIfAborted()
      answer += chunk.choices[0]?.delta?.content || ''
      onText(answer)
    }
    if (!answer.trim()) throw new Error('模型没有生成可显示的内容，请重试。')
    return answer.trim()
  } finally {
    inUse = false
  }
}
