import { act, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkspaceProvider, type WorkspaceValue } from '../../store/WorkspaceProvider'
import { useWorkspace } from '../../store/WorkspaceContext'
import { NotificationPanel } from '../../components/AttendanceDialog'
import { staticCompetitions } from '../competitions'
import type { Competition, VerifiedSchedule, WorkspaceExport } from '../types'

const catalog = vi.hoisted(() => ({ value: null as unknown }))
vi.mock('../../hooks/useCatalog', () => ({ useCatalog: () => catalog.value }))

let current: WorkspaceValue
let root: Root | undefined
let container: HTMLDivElement | undefined

function fixture(overrides: Partial<Competition> = {}): Competition {
  return {
    ...structuredClone(staticCompetitions[0]),
    id: 'fixture',
    shortTitle: '测试赛事',
    title: '测试赛事',
    officialRegistration: undefined,
    registrationStart: '2026-11-01',
    registrationEnd: '2026-11-30T14:00',
    competitionStart: '2026-12-03T10:00',
    competitionTime: '10:00',
    submissionEnd: '2026-11-30T14:00',
    submissionTime: '14:00',
    ...overrides,
  }
}

function Probe() {
  const workspace = useWorkspace()
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  useEffect(() => { current = workspace }, [workspace])
  return <NotificationPanel open={notificationsOpen} onOpenChange={setNotificationsOpen} trigger={<button type="button" onClick={() => setNotificationsOpen((open) => !open)}>通知</button>} />
}

function emptyBackup(): WorkspaceExport {
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: { competitionContext: false, reduceMotion: false, theme: 'light' },
    follows: [],
    schedules: {},
    participation: {},
    projects: [],
    awards: [],
  }
}

function renderProvider() {
  container?.remove()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => root!.render(<WorkspaceProvider><Probe /></WorkspaceProvider>))
}

function useCompetition(item: Competition, now: string) {
  catalog.value = {
    competitions: [item],
    job: { running: false, total: 0, completed: 0, currentIds: [], startedAt: null, finishedAt: null, error: null },
    serviceOnline: true,
    loading: false,
    refresh: vi.fn(),
    startRefresh: vi.fn(),
    checkOne: vi.fn(),
  }
  vi.setSystemTime(Date.parse(now))
  act(() => window.dispatchEvent(new Event('focus')))
}

function register() {
  const item = (catalog.value as { competitions: Competition[] }).competitions[0]
  act(() => current.toggleRegistration(item))
}

function schedule(submissionEnd: string, submissionTime?: string): VerifiedSchedule {
  return {
    dates: { registrationStart: '', registrationEnd: '', submissionEnd, competitionStart: '' },
    submissionTime,
    source: 'https://example.edu.cn/personal',
    confirmedAt: new Date().toISOString(),
  }
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  vi.setSystemTime(Date.parse('2026-11-30T05:59:59Z'))
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })))
  localStorage.clear()
  catalog.value = {
    competitions: [fixture()],
    job: { running: false, total: 0, completed: 0, currentIds: [], startedAt: null, finishedAt: null, error: null },
    serviceOnline: true,
    loading: false,
    refresh: vi.fn(),
    startRefresh: vi.fn(),
    checkOne: vi.fn(),
  }
  renderProvider()
  act(() => current.importData(JSON.stringify(emptyBackup())))
  vi.clearAllTimers()
})

afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = undefined
  container = undefined
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('作品截止与参赛询问', () => {
  it('在最近截止分钟唤醒，13:59:59 锁定而 14:00:00 可询问', () => {
    useCompetition(fixture(), '2026-11-30T05:59:59Z')
    const interval = vi.spyOn(window, 'setInterval')
    const timeout = vi.spyOn(window, 'setTimeout')
    register()
    expect(current.registered[0].status).toBe('upcoming')
    expect(interval).not.toHaveBeenCalled()
    expect(timeout).toHaveBeenCalledWith(expect.any(Function), 1000)
    act(() => vi.advanceTimersByTime(1000))
    expect(current.registered[0].status).toBe('pending')
    expect(document.hidden).toBe(false)
    expect(document.hasFocus()).toBe(true)
    expect(current.pending[0].prompted).toBe(false)
    act(() => vi.advanceTimersByTime(1))
    expect(current.prompt).toEqual({ id: 'fixture', deadline: '2026-11-30T14:00' })
  })

  it('仅日期的作品截止到次日北京时间零点才可询问', () => {
    useCompetition(fixture({ submissionEnd: '2026-11-29', submissionTime: undefined }), '2026-11-29T15:59:59Z')
    register()
    expect(current.registered[0].status).toBe('upcoming')
    act(() => vi.advanceTimersByTime(1000))
    expect(current.registered[0].status).toBe('pending')
  })

  it('报名截止或开赛到达不会代替作品截止解锁', () => {
    useCompetition(fixture({ submissionEnd: '2026-12-01', submissionTime: undefined }), '2026-11-30T07:00:00Z')
    register()
    expect(current.registered[0].status).toBe('upcoming')
    act(() => current.requestPrompt('fixture'))
    expect(current.prompt).toBeNull()
  })

  it('稍后处理保留全局待办，刷新后仍不重复强制弹出', () => {
    useCompetition(fixture(), '2026-11-30T07:00:00Z')
    register()
    act(() => current.requestPrompt('fixture'))
    act(() => current.closePrompt())
    expect(current.pending).toHaveLength(1)
    expect(current.prompt).toBeNull()
    const notificationTrigger = [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === '通知')!
    act(() => notificationTrigger.click())
    expect(document.querySelector('.notification-list')?.textContent).toContain('确认参赛 · 测试赛事')
    act(() => notificationTrigger.click())
    act(() => vi.advanceTimersByTime(60_000))
    expect(current.prompt).toBeNull()
    act(() => root!.unmount())
    renderProvider()
    act(() => vi.advanceTimersByTime(0))
    expect(current.pending).toHaveLength(1)
    expect(current.prompt).toBeNull()
  })

  it('旧询问不能把确认写到改期后的新截止', () => {
    useCompetition(fixture(), '2026-11-30T07:00:00Z')
    register()
    act(() => current.requestPrompt('fixture'))
    const staleAnswer = current.answerPrompt
    act(() => current.saveSchedule('fixture', schedule('2026-12-10', '14:00')))
    expect(current.registered[0].deadline).toBe('2026-12-10T14:00')
    expect(current.registered[0].status).toBe('upcoming')
    expect(current.prompt).toBeNull()
    act(() => staleAnswer(true))
    const saved = JSON.parse(current.exportData()) as WorkspaceExport
    expect(saved.participation.fixture.response).toBeUndefined()
    expect(current.registered[0].status).toBe('upcoming')
  })

  it('个人快照明确清空作品截止后保持未知，不回退到报名时底表截止', () => {
    register()
    expect(current.registered[0].deadline).toBe('2026-11-30T14:00')
    act(() => current.saveSchedule('fixture', schedule('')))
    expect(current.registered[0].deadline).toBe('')
    expect(current.registered[0].status).toBe('missing')
    expect(current.pending).toHaveLength(0)
    expect(current.prompt).toBeNull()
  })

  it('切回可见页面时重新读取时钟和存储状态', () => {
    register()
    vi.setSystemTime(Date.parse('2026-11-30T06:00:00Z'))
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    expect(current.registered[0].status).toBe('pending')
    act(() => current.closePrompt())
    vi.setSystemTime(Date.parse('2026-11-30T06:00:01Z'))
    act(() => window.dispatchEvent(new StorageEvent('storage', { key: 'uni-competition-schedules-v1' })))
    expect(current.now).toBe(Date.parse('2026-11-30T06:00:01Z'))
  })
})
