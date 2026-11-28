import { act, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SolisDialog } from '../SolisDialog'

describe('SolisDialog', () => {
  let container: HTMLDivElement
  let opener: HTMLButtonElement
  let root: Root | null = null

  beforeEach(() => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    opener = document.createElement('button')
    opener.textContent = '打开'
    document.body.append(opener)
    opener.focus()
    container = document.createElement('div')
    document.body.append(container)
  })

  afterEach(() => {
    if (root) act(() => root?.unmount())
    root = null
    container.remove()
    opener.remove()
    document.body.style.overflow = ''
  })

  it('focuses initially, traps Tab, closes on Escape, and restores the opener', () => {
    const onClose = vi.fn()
    const initialFocusRef = createRef<HTMLInputElement>()
    root = createRoot(container)
    act(() => root?.render(
      <SolisDialog titleId="test-title" onClose={onClose} initialFocusRef={initialFocusRef}>
        <h2 id="test-title">测试对话框</h2>
        <input ref={initialFocusRef} aria-label="姓名" />
        <button type="button">中间</button>
        <button type="button">最后</button>
        <button type="button" disabled>禁用</button>
      </SolisDialog>,
    ))

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!
    const input = dialog.querySelector<HTMLInputElement>('input')!
    const buttons = dialog.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
    const last = buttons[buttons.length - 1]
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.getAttribute('aria-labelledby')).toBe('test-title')
    expect(document.activeElement).toBe(input)
    expect(document.body.style.overflow).toBe('hidden')

    act(() => last.focus())
    const forward = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    act(() => document.dispatchEvent(forward))
    expect(forward.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(input)

    const backward = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
    act(() => document.dispatchEvent(backward))
    expect(backward.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(last)

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    act(() => document.dispatchEvent(escape))
    expect(escape.defaultPrevented).toBe(true)
    expect(onClose).toHaveBeenCalledTimes(1)

    act(() => root?.unmount())
    root = null
    expect(document.body.style.overflow).toBe('')
    expect(document.activeElement).toBe(opener)
  })

  it('falls back to the first enabled control and closes from the backdrop', () => {
    const onClose = vi.fn()
    root = createRoot(container)
    act(() => root?.render(
      <SolisDialog titleId="fallback-title" onClose={onClose}>
        <h2 id="fallback-title">焦点回退</h2>
        <button type="button" disabled>禁用</button>
        <button type="button">可用</button>
      </SolisDialog>,
    ))

    const enabled = document.querySelector<HTMLButtonElement>('[role="dialog"] button:not(:disabled)')!
    expect(document.activeElement).toBe(enabled)
    const backdrop = document.querySelector<HTMLElement>('.solis-modal-backdrop')!
    act(() => backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
