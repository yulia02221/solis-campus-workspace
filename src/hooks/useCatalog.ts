import { useCallback, useEffect, useRef, useState } from 'react'
import type { CatalogResponse, Competition, MonitorJob } from '../lib/types'
import { withOfficialRegistration } from '../lib/officialRegistration'
import { staticCompetitions } from '../lib/competitions'

const emptyJob: MonitorJob = { running: false, total: 0, completed: 0, currentIds: [], startedAt: null, finishedAt: null, error: null }

function mergeOfficial(items: Competition[]) {
  return items.map((item) => ({ ...withOfficialRegistration(item), monitorHistory: item.monitorHistory ?? [] }))
}

export function useCatalog() {
  const [competitions, setCompetitions] = useState<Competition[]>(staticCompetitions)
  const [job, setJob] = useState<MonitorJob>(emptyJob)
  const [serviceOnline, setServiceOnline] = useState<boolean | null>(null)
  const [loading, setLoading] = useState(true)
  const inFlight = useRef(false)

  const refresh = useCallback(async () => {
    if (inFlight.current) return
    inFlight.current = true
    try {
      const response = await fetch('/api/competitions', { signal: AbortSignal.timeout(8000) })
      if (!response.ok) throw new Error('目录服务不可用')
      const data = await response.json() as CatalogResponse
      setCompetitions(mergeOfficial(data.competitions))
      setJob({ ...emptyJob, ...data.job, currentIds: data.job.currentIds ?? [] })
      setServiceOnline(true)
    } catch {
      setServiceOnline(false)
      setCompetitions((current) => current.length ? current : staticCompetitions)
    } finally {
      inFlight.current = false
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const interval = window.setInterval(() => void refresh(), job.running ? 1200 : 60_000)
    return () => window.clearInterval(interval)
  }, [refresh, job.running])

  const startRefresh = useCallback(async (ids?: string[]) => {
    const response = await fetch('/api/monitor/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(ids ? { ids } : {}),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || '无法开始检查')
    setJob({ ...emptyJob, ...data.job, currentIds: data.job.currentIds ?? [] })
    setServiceOnline(true)
    void refresh()
    return data.job as MonitorJob
  }, [refresh])

  const checkOne = useCallback(async (id: string) => {
    setCompetitions((current) => current.map((item) => item.id === id ? { ...item, monitorStatus: 'checking', monitorError: null } : item))
    try {
      const response = await fetch('/api/monitor/check', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || '检查失败')
      const updated = { ...withOfficialRegistration(data.competition), monitorHistory: data.competition.monitorHistory ?? [] } as Competition
      setCompetitions((current) => current.map((item) => item.id === id ? updated : item))
      setServiceOnline(true)
      return updated
    } catch (error) {
      setCompetitions((current) => current.map((item) => item.id === id ? { ...item, monitorStatus: 'unreachable', monitorError: error instanceof Error ? error.message : '检查失败' } : item))
      throw error
    }
  }, [])

  return { competitions, job, serviceOnline, loading, refresh, startRefresh, checkOne }
}
