import { afterEach, describe, expect, it, vi } from 'vitest'
import { getVersionHistory, isTextVersion, type VersionDetail } from '../solis'

function version(id: number, previousId: number | null, content: string, previousContent = ''): VersionDetail {
  const previous = previousId === null ? null : {
    id: previousId,
    name: '学习记录.md',
    content: previousContent,
    mime: 'text/markdown',
    previous: null,
    baseline: previousId === 1,
    created: previousId * 100,
  }
  return {
    id,
    name: '学习记录.md',
    content,
    mime: 'text/markdown',
    previous,
    baseline: !previous,
    created: id * 100,
    diff: previous ? `--- 版本 ${previous.id}\n+++ 版本 ${id}\n-${previous.content}\n+${content}` : '',
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('SOLIS 版本历史', () => {
  it('通过每个 previous 链节点请求版本详情并保留差异', async () => {
    const first = version(1, null, '第一版')
    const second = version(2, 1, '第二版', '第一版')
    const third = version(3, 2, '第三版', '第二版')
    const details = new Map([
      ['/api/versions/3', third],
      ['/api/versions/2', second],
      ['/api/versions/1', first],
    ])
    const fetchMock = vi.fn(async (path: string) => ({ ok: true, json: async () => details.get(path) }) as Response)
    vi.stubGlobal('fetch', fetchMock)

    const history = await getVersionHistory(3)

    expect(history.map((item) => item.id)).toEqual([3, 2, 1])
    expect(history.map((item) => item.content)).toEqual(['第三版', '第二版', '第一版'])
    expect(history[0].diff).toContain('第二版')
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual(['/api/versions/3', '/api/versions/2', '/api/versions/1'])
  })

  it('拒绝重复的 previous 节点，避免无限加载', async () => {
    const first = version(1, 2, '第一版', '第二版')
    const second = version(2, 1, '第二版', '第一版')
    const details = new Map([['/api/versions/2', second], ['/api/versions/1', first]])
    const fetchMock = vi.fn(async (path: string) => ({ ok: true, json: async () => details.get(path) }) as Response)
    vi.stubGlobal('fetch', fetchMock)

    await expect(getVersionHistory(2)).rejects.toThrow('重复记录')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('按后端规则识别可生成逐行差异的文本版本', () => {
    expect(isTextVersion({ mime: 'text/markdown' })).toBe(true)
    expect(isTextVersion({ mime: 'application/json' })).toBe(true)
    expect(isTextVersion({ mime: 'text/csv' })).toBe(true)
    expect(isTextVersion({ mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })).toBe(false)
  })
})
