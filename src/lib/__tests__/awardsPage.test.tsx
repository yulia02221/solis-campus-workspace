import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AwardsPage from '../../pages/AwardsPage'
import { createProjectFromCompetition } from '../projects'
import { staticCompetitions } from '../competitions'
import type { AwardRecord, Competition, CompetitionProject } from '../types'

type MockWorkspace = {
  awards: AwardRecord[]
  projects: CompetitionProject[]
  competitions: Competition[]
  addAward: ReturnType<typeof vi.fn>
  updateAward: ReturnType<typeof vi.fn>
  removeAward: ReturnType<typeof vi.fn>
  notify: ReturnType<typeof vi.fn>
}

const workspace = vi.hoisted(() => ({ value: null as unknown as MockWorkspace }))
vi.mock('../../store/WorkspaceContext', () => ({ useWorkspace: () => workspace.value }))

let root: Root | undefined
let container: HTMLDivElement | undefined

function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)
  if (!found) throw new Error(`找不到按钮：${label}`)
  return found as HTMLButtonElement
}

function click(label: string) {
  act(() => button(label).click())
}

function clickInDialog(label: string) {
  const target = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((item) => item.textContent?.trim() === label)
  if (!target) throw new Error(`找不到对话框按钮：${label}`)
  act(() => target.click())
}

function setValue(selector: string, value: string) {
  const element = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)
  if (!element) throw new Error(`找不到输入框：${selector}`)
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
  act(() => {
    setter?.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function renderPage() {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => root!.render(<MemoryRouter initialEntries={['/workspace/competition/awards']}><AwardsPage /></MemoryRouter>))
}

function openDraft(type: '参赛复盘' | '具体奖项' = '参赛复盘') {
  click('新增参赛复盘')
  if (type === '具体奖项') {
    clickInDialog('具体奖项')
    setValue('input[placeholder="例如：全国一等奖"]', '测试奖')
  }
  click('生成并编辑草稿')
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const project = { ...createProjectFromCompetition(staticCompetitions[0]), id: 'project-test', title: '测试项目' }
  workspace.value = {
    awards: [],
    projects: [project],
    competitions: [staticCompetitions[0]],
    addAward: vi.fn(),
    updateAward: vi.fn(),
    removeAward: vi.fn(),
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

describe('复盘草稿显式归档', () => {
  it('放弃草稿不新增记录', () => {
    openDraft()
    setValue('.review-reflection', '这是一条不会保存的修改')
    expect(workspace.value.addAward).not.toHaveBeenCalled()
    click('放弃草稿并返回')
    expect(workspace.value.addAward).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('把一次参赛变成可复用的经验')
    expect(document.body.textContent).not.toContain('这是一条不会保存的修改')
  })

  it('具体奖项保存一次入档，重入保存不重复且类型正确', () => {
    openDraft('具体奖项')
    expect(workspace.value.addAward).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('未保存草稿')
    setValue('.review-reflection', '已核对的参赛总结')

    const save = button('保存到成长档案')
    act(() => { save.click(); save.click() })
    expect(workspace.value.addAward).toHaveBeenCalledTimes(1)
    const record = workspace.value.addAward.mock.calls[0][0] as AwardRecord
    expect(record.type).toBe('具体奖项')
    expect(record.award).toBe('测试奖')
    expect(record.reflection).toBe('已核对的参赛总结')
    expect(record.projectId).toBe('project-test')
  })
})
