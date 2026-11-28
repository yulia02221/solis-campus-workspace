import { useRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import * as Switch from '@radix-ui/react-switch'
import { AlertCircle, Check, LoaderCircle, X } from 'lucide-react'
import { clsx } from 'clsx'

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'small' | 'medium' | 'large'
  loading?: boolean
  icon?: ReactNode
}

export function Button({ variant = 'secondary', size = 'medium', loading, icon, className, children, disabled, ...props }: ButtonProps) {
  return <button className={clsx('button', `button--${variant}`, `button--${size}`, className)} disabled={disabled || loading} {...props}>
    {loading ? <LoaderCircle className="spin" size={16} aria-hidden="true" /> : icon}
    {children}
  </button>
}

export function IconButton({ label, className, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button className={clsx('icon-button', className)} aria-label={label} title={label} {...props}>{children}</button>
}

export function Field({ label, hint, error, required, children, className }: { label: string; hint?: string; error?: string; required?: boolean; children: ReactNode; className?: string }) {
  return <label className={clsx('field', className)}>
    <span className="field__label">{label}{required && <span aria-hidden="true"> *</span>}</span>
    {children}
    {error ? <span className="field__error"><AlertCircle size={13} aria-hidden="true" />{error}</span> : hint ? <span className="field__hint">{hint}</span> : null}
  </label>
}

export function Toggle({ checked, onCheckedChange, label, description }: { checked: boolean; onCheckedChange: (checked: boolean) => void; label: string; description?: string }) {
  return <div className="toggle-row">
    <span className="toggle-row__copy"><strong>{label}</strong>{description && <small>{description}</small>}</span>
    <Switch.Root className="switch" checked={checked} onCheckedChange={onCheckedChange} aria-label={label}>
      <Switch.Thumb className="switch__thumb"><Check size={11} aria-hidden="true" /></Switch.Thumb>
    </Switch.Root>
  </div>
}

export function DialogShell({ open, onOpenChange, title, description, children, className, wide, drawer }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: ReactNode
  className?: string
  wide?: boolean
  drawer?: boolean
}) {
  const returnFocusRef = useRef<HTMLElement | null>(null)
  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className={clsx('dialog', wide && 'dialog--wide', className)} data-overlay-open="true" onOpenAutoFocus={() => { if (document.activeElement instanceof HTMLElement) returnFocusRef.current = document.activeElement }} onCloseAutoFocus={(event) => { const target = returnFocusRef.current; if (target?.isConnected) { event.preventDefault(); target.focus() } returnFocusRef.current = null }}>
        <div className="dialog__header">
          <div><Dialog.Title className="dialog__title">{title}</Dialog.Title>{description && <Dialog.Description className="dialog__description">{description}</Dialog.Description>}</div>
          <Dialog.Close asChild><IconButton label="关闭"><X size={18} /></IconButton></Dialog.Close>
        </div>
        {drawer ? <div className="dialog__body dialog__body--drawer">{children}</div> : children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}

export function SegmentedControl<T extends string>({ value, onChange, options, label }: {
  value: T
  onChange: (value: T) => void
  options: { value: T; label: string; icon?: ReactNode }[]
  label: string
}) {
  return <div className="segmented" role="group" aria-label={label}>
    {options.map((option) => <button key={option.value} type="button" className={clsx('segmented__item', value === option.value && 'is-active')} aria-pressed={value === option.value} onClick={() => onChange(option.value)}>
      {option.icon}<span>{option.label}</span>
    </button>)}
  </div>
}

export function ProgressBar({ value, label }: { value: number; label?: string }) {
  return <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-label={label ?? '完成进度'}>
    <span style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
  </div>
}

export function EmptyState({ icon, title, description, action }: { icon: ReactNode; title: string; description: string; action?: ReactNode }) {
  return <div className="empty-state">
    <span className="empty-state__icon" aria-hidden="true">{icon}</span>
    <h3>{title}</h3><p>{description}</p>{action}
  </div>
}

export function StatusDot({ tone = 'neutral', children }: { tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info'; children: ReactNode }) {
  return <span className={clsx('status-dot-label', `status-dot-label--${tone}`)}><i aria-hidden="true" />{children}</span>
}

export function Toast({ message }: { message: string }) {
  return <div className={clsx('toast', message && 'is-visible')} role="status" aria-live="polite"><Check size={16} aria-hidden="true" /><span>{message}</span></div>
}
