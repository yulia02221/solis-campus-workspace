import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SolisSpaces } from '../SolisSpaces'

vi.mock('../LearningSpace', () => ({ LearningSpace: () => <div data-testid="learning-space">学习空间</div> }))
vi.mock('../CompetitionSpace', () => ({ CompetitionSpace: () => <div data-testid="competition-space">竞赛空间</div> }))
vi.mock('../CareerSpace', () => ({ CareerSpace: () => <div data-testid="career-space">就业工作台</div> }))

describe('competition routing', () => {
  let container: HTMLDivElement
  let root: Root | null = null

  beforeEach(() => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.append(container)
  })

  afterEach(() => {
    act(() => root?.unmount())
    root = null
    container.remove()
  })

  function render(entry: string) {
    root = createRoot(container)
    act(() => root?.render(
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/spaces" element={<SolisSpaces onMenu={() => undefined} onSearch={() => undefined} />} />
          <Route path="/workspace/competition" element={<div data-testid="personal-competition">个人竞赛工作区</div>} />
        </Routes>
      </MemoryRouter>,
    ))
  }

  it('keeps the normal competition space on the reference-style dashboard', () => {
    render('/spaces?space=competition')
    expect(container.querySelector('[data-testid="competition-space"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="personal-competition"]')).toBeNull()
  })

  it.each(['team', 'discovery', 'directory', 'plans'])('keeps the explicit %s view accessible', (view) => {
    render(`/spaces?space=competition&view=${view}`)
    expect(container.querySelector('[data-testid="competition-space"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="personal-competition"]')).toBeNull()
  })

  it('leaves the study space on the learning route', () => {
    render('/spaces?space=study')
    expect(container.querySelector('[data-testid="learning-space"]')).not.toBeNull()
  })

  it('opens the career workspace from its existing space link', () => {
    render('/spaces?space=career')
    expect(container.querySelector('[data-testid="career-space"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="learning-space"]')).toBeNull()
  })
})
