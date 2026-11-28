import { createContext, useContext } from 'react'
import type { WorkspaceValue } from './WorkspaceProvider'

export const WorkspaceContext = createContext<WorkspaceValue | null>(null)

export function useWorkspace() {
  const context = useContext(WorkspaceContext)
  if (!context) throw new Error('useWorkspace must be used inside WorkspaceProvider')
  return context
}
