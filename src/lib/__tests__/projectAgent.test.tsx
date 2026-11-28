import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentChat } from '../../components/AgentChat'
import ProjectsPage from '../../pages/ProjectsPage'
import { staticCompetitions } from '../competitions'
import { createProjectFromCompetition } from '../projects'
import type { CompetitionProject } from '../types'

type MockWorkspace = {
  settings: { competitionContext: boolean; reduceMotion: boolean }
  schedules: Record<string, unknown>
  projects: CompetitionProject[]
  competitions: typeof staticCompetitions
  updateProject: ReturnType<typeof vi.fn>
  notify: ReturnType<typeof vi.fn>
}

const mocks = vi.hoisted(() => ({
  workspace: null as unknown as MockWorkspace,
  getStatus: vi.fn(),
  generate: vi.fn(),
}))

vi.mock('../../store/WorkspaceContext', () => ({ useWorkspace: () => mocks.workspace }))
vi.mock('../../lib/localAgent', () => ({ getAgentStatus: mocks.getStatus, generateProjectReply: mocks.generate }))

let root: Root | undefined
let container: HTMLDivElement | undefined
const competition = staticCompetitions[0]
const project = { ...createProjectFromCompetition(competition), id: 'project-agent-test', title: '同屏项目档案' }

function render(node: React.ReactNode, path = '/workspace/competition/projects') {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => root!.render(<MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>))
}

async function flush() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  HTMLElement.prototype.scrollTo = vi.fn()
  mocks.getStatus.mockReset()
  mocks.generate.mockReset()
  mocks.workspace = {
    settings: { competitionContext: false, reduceMotion: true },
    schedules: {},
    projects: [project],
    competitions: [competition],
    updateProject: vi.fn(),
    notify: vi.fn(),
  }
})

afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = undefined
  container = undefined
  document.body.innerHTML = ''
})

describe('项目 Agent 授权与可用性', () => {
  it('未授权时不探测模型服务', () => {
    render(<AgentChat project={project} competition={competition} onNavigate={vi.fn()} />)
    expect(document.body.textContent).toContain('项目 Agent 尚未获得上下文授权')
    expect(mocks.getStatus).not.toHaveBeenCalled()
    expect(mocks.generate).not.toHaveBeenCalled()
  })

  it('缺少模型时禁用建议和发送', async () => {
    mocks.workspace.settings.competitionContext = true
    mocks.getStatus.mockResolvedValue({ available: false })
    render(<AgentChat project={project} competition={competition} onNavigate={vi.fn()} />)
    await flush()
    expect(document.body.textContent).toContain('本机还没有可用的 GGUF 模型')
    expect(document.querySelector<HTMLTextAreaElement>('.agent-composer textarea')?.disabled).toBe(true)
    expect([...document.querySelectorAll<HTMLButtonElement>('.agent-welcome button')].every((button) => button.disabled)).toBe(true)
    expect(mocks.generate).not.toHaveBeenCalled()
  })

  it('模型可用后建议可生成带来源标记的回复', async () => {
    mocks.workspace.settings.competitionContext = true
    mocks.getStatus.mockResolvedValue({ available: true, model: 'qwen-test.gguf' })
    mocks.generate.mockResolvedValue('请先补充证据。[S1]')
    render(<AgentChat project={project} competition={competition} onNavigate={vi.fn()} />)
    await flush()
    const suggestion = document.querySelector<HTMLButtonElement>('.agent-welcome button')
    expect(suggestion?.disabled).toBe(false)
    await act(async () => {
      suggestion!.click()
      await Promise.resolve()
      await Promise.resolve()
    })
    await flush()
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(mocks.workspace.updateProject).toHaveBeenCalledTimes(2)
  })

  it('Agent 深链在同屏保留项目档案与赛事来源', () => {
    render(<ProjectsPage />, `/workspace/competition/projects?project=${project.id}&panel=agent`)
    expect(document.querySelector('.project-agent-context')).not.toBeNull()
    expect(document.body.textContent).toContain('项目档案')
    expect(document.body.textContent).toContain('赛事来源')
    expect(document.body.textContent).toContain('项目 Agent 尚未获得上下文授权')
  })
})
