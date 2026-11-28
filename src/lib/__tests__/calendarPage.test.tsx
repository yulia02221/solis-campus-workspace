import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CalendarPage from '../../pages/CalendarPage'
import { staticCompetitions } from '../competitions'
import type { Competition, CompetitionSchedules, ParticipationItem } from '../types'

type MockWorkspace = {
  competitions: Competition[]
  schedules: CompetitionSchedules
  follows: string[]
  registered: ParticipationItem[]
  now: number
  requestPrompt: ReturnType<typeof vi.fn>
  notify: ReturnType<typeof vi.fn>
}

const workspace = vi.hoisted(() => ({ value: null as unknown as MockWorkspace }))
vi.mock('../../store/WorkspaceContext', () => ({ useWorkspace: () => workspace.value }))
vi.mock('../../components/CompetitionDetail', () => ({
  CompetitionDetail: ({ competition, open }: { competition?: { id: string } | null; open?: boolean }) => open && competition ? <div data-testid="competition-detail">{competition.id}</div> : null,
}))

let root: Root | undefined
let container: HTMLDivElement | undefined

function competition(id: string, shortTitle: string, overrides: Partial<Competition> = {}): Competition {
  return {
    ...structuredClone(staticCompetitions[0]),
    id,
    shortTitle,
    title: shortTitle,
    officialRegistration: undefined,
    registrationStart: '2026-11-01',
    registrationEnd: '2026-11-30T14:00',
    competitionStart: '2026-12-03T10:00',
    competitionTime: '10:00',
    submissionEnd: '2026-12-04T18:00',
    submissionTime: '18:00',
    officialUrl: 'https://example.edu.cn',
    ...overrides,
  }
}

function renderPage() {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => root!.render(<CalendarPage />))
}

function click(selector: string) {
  const element = document.querySelector<HTMLButtonElement>(selector)
  if (!element) throw new Error(`找不到控件：${selector}`)
  act(() => element.click())
}

function legend(label: string) {
  const element = [...document.querySelectorAll<HTMLButtonElement>('.calendar-legend button')].find((item) => item.textContent?.trim() === label)
  if (!element) throw new Error(`找不到图例：${label}`)
  act(() => element.click())
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const alpha = competition('alpha', '甲赛事')
  const beta = competition('beta', '乙赛事', { registrationStart: '2026-11-05', registrationEnd: '2026-11-06', competitionStart: '2026-11-07', submissionEnd: '2026-11-08' })
  workspace.value = {
    competitions: [alpha, beta],
    schedules: {},
    follows: ['beta'],
    registered: [{ id: 'alpha', title: '甲赛事', deadline: '2026-12-04T18:00', status: 'upcoming', prompted: false }],
    now: Date.parse('2026-11-27T04:00:00Z'),
    requestPrompt: vi.fn(),
    notify: vi.fn(),
  }
  renderPage()
})

afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = undefined
  container = undefined
  document.body.innerHTML = ''
})

describe('竞赛月历', () => {
  it('固定六周，选择日期只更新明细而不隐藏其他格子的节点', () => {
    expect(document.querySelectorAll('.calendar-day')).toHaveLength(42)
    const before = document.querySelectorAll('.calendar-day__nodes > span').length
    click('.calendar-day__button[data-date="2026-11-01"]')
    expect(document.querySelector('.calendar-day__button[data-date="2026-11-01"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelectorAll('.calendar-day__nodes > span')).toHaveLength(before)
    expect(document.querySelector('.calendar-day[data-date="2026-11-30"]')?.textContent).toContain('甲赛事')
    expect(document.querySelector('.agenda-panel h2')?.textContent).toContain('2026年11月1日')
    expect(document.querySelector('.agenda-list')?.textContent).toContain('报名开始')
  })

  it('类型图例一次只激活一个类型，也可以恢复全部', () => {
    legend('报名截止')
    expect([...document.querySelectorAll('.calendar-day__nodes > span')].map((item) => item.getAttribute('data-node-type'))).toEqual(['registration-end'])
    legend('比赛开始')
    expect([...document.querySelectorAll('.calendar-day__nodes > span')].map((item) => item.getAttribute('data-node-type'))).toEqual(['competition-start'])
    legend('全部')
    expect(document.querySelectorAll('.calendar-day__nodes > span')).toHaveLength(4)
  })

  it('切到已关注只改变月历范围，右侧仍始终列出已报名赛事', () => {
    click('.segmented button:nth-child(2)')
    expect(document.querySelector('.participation-panel h2')?.textContent).toBe('已报名名单')
    expect(document.querySelector('.participation-panel')?.textContent).toContain('甲赛事')
    expect(document.querySelector('.participation-panel')?.textContent).not.toContain('乙赛事')
    expect([...document.querySelectorAll('.calendar-day__nodes strong')].every((item) => item.textContent === '乙赛事')).toBe(true)
  })

  it('定位清类型和范围，优先比赛开始，选日并把焦点移到日期按钮', () => {
    legend('报名截止')
    const scopes = document.querySelectorAll<HTMLButtonElement>('.segmented button')
    act(() => scopes[1].click())
    const row = document.querySelector<HTMLButtonElement>('.participation-row__main')!
    act(() => row.click())
    expect(document.querySelector('.segmented button')?.getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('.calendar-legend button')?.getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('.calendar-paper__header h2')?.textContent).toContain('12 月')
    expect(document.querySelector('.calendar-day__button[data-date="2026-12-03"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(document.querySelector('.calendar-day__button[data-date="2026-12-03"]'))
    expect(document.querySelector('.agenda-list')?.textContent).toContain('比赛开始')
    expect(document.querySelector('.agenda-list')?.textContent).not.toContain('报名截止')
  })

  it('今天按钮选中今天并显示当日明细', () => {
    click('button[aria-label="下个月"]')
    expect(document.querySelector('.calendar-day.is-selected')).toBeNull()
    act(() => [...document.querySelectorAll<HTMLButtonElement>('.calendar-nav button')].find((item) => item.textContent === '今天')!.click())
    expect(document.querySelector('.calendar-paper__header h2')?.textContent).toContain('11 月')
    expect(document.querySelector('.calendar-day__button[data-date="2026-11-27"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('.agenda-panel h2')?.textContent).toContain('2026年11月27日')
    expect(document.activeElement).toBe(document.querySelector('.calendar-day__button[data-date="2026-11-27"]'))
  })

  it('名单赛事没有节点时打开赛事资料', () => {
    const empty = competition('empty', '无日期赛事', { registrationStart: '', registrationEnd: '', competitionStart: '', submissionEnd: '' })
    workspace.value = {
      ...workspace.value,
      competitions: [...workspace.value.competitions, empty],
      registered: [...workspace.value.registered, { id: 'empty', title: '无日期赛事', deadline: '', status: 'missing', prompted: false }],
    }
    act(() => root!.render(<CalendarPage />))
    const rows = document.querySelectorAll<HTMLButtonElement>('.participation-row__main')
    act(() => rows[1].click())
    expect(document.querySelector('[data-testid="competition-detail"]')?.textContent).toBe('empty')
  })
})
