import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SolisApp } from '../SolisApp'

vi.mock('../../../store/SolisContext', () => ({
  SolisProvider: ({ children }: { children: ReactNode }) => children,
  useSolis: () => ({ loading: false, loadError: '' }),
}))
vi.mock('../../../store/WorkspaceContext', () => ({
  useWorkspace: () => ({
    notice: '', competitions: [], pending: [], registered: [], prompt: null,
    serviceOnline: true, catalogJob: { running: false, completed: 0, total: 0 },
    refreshCatalog: vi.fn(), closePrompt: vi.fn(), answerPrompt: vi.fn(),
  }),
}))
vi.mock('../../../lib/solis', () => ({
  api: vi.fn(async () => ({ reminders: [] })),
  calendarUrl: vi.fn(),
}))
vi.mock('../SolisSidebar', () => ({ SolisSidebar: () => <aside className="solis-sidebar" aria-label="序光导航" /> }))
vi.mock('../SolisHome', () => ({ SolisHome: () => <div>序光首页</div> }))
vi.mock('../SolisSpaces', () => ({ SolisSpaces: () => <div>空间</div> }))
vi.mock('../SolisProfile', () => ({ SolisProfile: () => <div>我的</div> }))
vi.mock('../../AttendanceDialog', () => ({
  AttendanceDialog: () => null,
  NotificationPanel: ({ trigger }: { trigger: ReactNode }) => trigger,
}))
vi.mock('../../CommandPalette', () => ({ CommandPalette: () => null }))
vi.mock('../../../pages/OverviewPage', () => ({ default: () => <div data-testid="competition-page">竞赛总览</div> }))
vi.mock('../../../pages/CalendarPage', () => ({ default: () => <div data-testid="competition-page">备赛日历</div> }))
vi.mock('../../../pages/ProjectsPage', () => ({ default: () => <div data-testid="competition-page">我的项目</div> }))
vi.mock('../../../pages/AwardsPage', () => ({ default: () => <div data-testid="competition-page">获奖记录</div> }))
vi.mock('../../../pages/SettingsPage', () => ({ default: () => <div data-testid="competition-page">竞赛设置</div> }))

describe('SOLIS competition shell', () => {
  let container: HTMLDivElement
  let root: Root | null = null

  beforeEach(() => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    HTMLElement.prototype.scrollTo = vi.fn()
    container = document.createElement('div')
    document.body.append(container)
  })

  afterEach(() => {
    act(() => root?.unmount())
    root = null
    container.remove()
  })

  it.each([
    '/workspace/competition',
    '/workspace/competition/calendar',
    '/workspace/competition/projects',
    '/workspace/competition/awards',
    '/workspace/competition/settings',
  ])('keeps %s inside the continuous SOLIS shell', async (entry) => {
    root = createRoot(container)
    await act(async () => {
      root?.render(<MemoryRouter initialEntries={[entry]}><SolisApp /></MemoryRouter>)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(container.querySelector('.solis-app')).not.toBeNull()
    expect(container.querySelector('.solis-optical-background')).not.toBeNull()
    expect(container.querySelector('.solis-sidebar')).not.toBeNull()
    expect(container.querySelector('.solis-topbar')).not.toBeNull()
    expect(container.querySelector('.solis-workspace-tabs')).not.toBeNull()
    expect(container.querySelector('.solis-workspace-content [data-testid="competition-page"]')).not.toBeNull()
    expect(container.querySelector('.app-shell, .sidebar, .topbar')).toBeNull()
  })
})
