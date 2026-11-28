import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowUpRight, CalendarClock, Check, Globe2, LoaderCircle, Plus, Radar, RefreshCw, ShieldAlert } from 'lucide-react'
import { api } from '../../lib/solis'

interface DiscoverySource {
  url: string
  platform: string
  source?: string
  title?: string
  registrationDeadline: string | null
  registrationDeadlineAt: string | null
  registrationScope: string
  eligibilitySentence: string | null
  registrationEvidence: string | null
  schoolScope: string
}

interface DiscoveryItem {
  key: string
  title: string
  category: string
  edition: string | null
  schoolScope: string[]
  sources: DiscoverySource[]
  registrationDeadline: string | null
  registrationDeadlineAt: string | null
  registrationScope: string
  eligibilitySentence: string | null
  active: boolean
  expired: boolean
  discoveredAt: string | null
}

interface DiscoveryChannel {
  id: string
  name: string
  platform: string
  url: string
  enabled: boolean
  status: string
  scanned: number
  matched: number
  lastCheck: string | null
  nextRetry: string | null
  error: string
}

interface DiscoveryData {
  items: DiscoveryItem[]
  channels: DiscoveryChannel[]
  scanned: number
  matched: number
  active: number
  expired: number
}

const statusLabel: Record<string, string> = {
  idle: '待采集',
  ok: '正常',
  empty: '暂无新条目',
  error: '读取失败',
  rate_limited: '限流等待',
  unauthorized: '需要授权',
  running: '采集中',
}

function formatDate(value: string | null) {
  if (!value) return '日期待核实'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date)
}

export function DiscoveryPanel({ onRequireAuth }: { onRequireAuth: () => void }) {
  const [data, setData] = useState<DiscoveryData | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [name, setName] = useState('')
  const [platform, setPlatform] = useState('rss')
  const [url, setUrl] = useState('')
  const requestRef = useRef(0)

  const load = useCallback(async () => {
    const request = ++requestRef.current
    setLoading(true)
    try {
      const result = await api<DiscoveryData>('/api/fieldwork/discoveries')
      if (request === requestRef.current) { setData(result); setError('') }
    } catch (reason) {
      if (request === requestRef.current) {
        if (reason instanceof Error && 'status' in reason && reason.status === 401) onRequireAuth()
        else setError(reason instanceof Error ? reason.message : '发现流加载失败。')
      }
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }, [onRequireAuth])

  useEffect(() => { void load() }, [load])

  const addChannel = async (event: FormEvent) => {
    event.preventDefault()
    setBusy('add'); setError('')
    try {
      await api('/api/fieldwork/discoveries/channels', { method: 'POST', body: JSON.stringify({ name, platform, url }) })
      setFormOpen(false); setName(''); setUrl('')
      await load()
    } catch (reason) { setError(reason instanceof Error ? reason.message : '来源保存失败。') }
    finally { setBusy('') }
  }

  const scan = async (id?: string) => {
    setBusy(id || 'all'); setError('')
    try {
      const result = await api<DiscoveryData & { results: unknown[] }>('/api/fieldwork/discoveries/scan', { method: 'POST', body: JSON.stringify(id ? { id } : {}) })
      setData(result)
      const failure = result.results.find((item) => (item as { error?: string }).error) as { error?: string } | undefined
      if (failure?.error) setError(failure.error)
    } catch (reason) { setError(reason instanceof Error ? reason.message : '采集失败，请稍后重试。') }
    finally { setBusy('') }
  }

  return <section className="solis-discovery-panel" aria-label="赛事发现流">
    <header className="solis-discovery-head"><div><Radar size={20} /><div><h2>公开信息采集</h2><p>只展示有原帖、学生资格和报名线索的条目；日期仍须回到来源核实。</p></div></div><button className="solis-button is-secondary is-small" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? 'spin' : ''} />刷新状态</button></header>
    <div className="solis-discovery-stats"><span><strong>{data?.active || 0}</strong>进行中</span><span><strong>{data?.expired || 0}</strong>已过期</span><span><strong>{data?.scanned || 0}</strong>已扫描</span><span><strong>{data?.matched || 0}</strong>有效线索</span></div>
    {error && <p className="solis-error" role="alert">{error}</p>}

    <div className="solis-discovery-sources">
      <div className="solis-discovery-section-head"><div><h3>采集来源</h3><p>支持可控 RSS/Atom 订阅；失败、限流和游标会保留。</p></div><button className="solis-button is-secondary is-small" onClick={() => setFormOpen(!formOpen)}><Plus size={14} />添加来源</button></div>
      {formOpen && <form className="solis-discovery-form" onSubmit={addChannel}>
        <label className="solis-field"><span>来源名称</span><input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required placeholder="例如：学院竞赛公告" /></label>
        <label className="solis-field"><span>内容平台</span><select value={platform} onChange={(event) => setPlatform(event.target.value)}><option value="rss">RSS / Atom</option><option value="school">高校公告</option><option value="wechat">微信公众号</option><option value="x">X</option><option value="douyin">抖音</option></select></label>
        <label className="solis-field"><span>订阅地址</span><input type="url" value={url} onChange={(event) => setUrl(event.target.value)} required placeholder="https://…" /></label>
        <div className="solis-dialog__actions"><button type="button" className="solis-button is-ghost" onClick={() => setFormOpen(false)}>取消</button><button className="solis-button is-primary" disabled={busy === 'add'}>{busy === 'add' ? '保存中…' : '保存来源'}</button></div>
      </form>}
      {data?.channels.length ? <div className="solis-channel-list">{data.channels.map((channel) => <div key={channel.id}><span className={`solis-channel-dot is-${channel.status}`} /><div><strong>{channel.name}</strong><p>{channel.error || channel.url}</p><small>扫描 {channel.scanned} · 有效 {channel.matched}{channel.nextRetry ? ` · ${formatDate(channel.nextRetry)} 后可重试` : ''}</small></div><small>{statusLabel[channel.status] || channel.status}</small><button className="solis-text-button" disabled={Boolean(busy) || !channel.enabled} onClick={() => void scan(channel.id)}>{busy === channel.id ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}采集</button></div>)}</div> : !loading && <div className="solis-space-empty"><Globe2 size={24} /><h3>连接第一个公开订阅</h3><p>添加学校公告或可信 RSS 来源，系统会保留资格依据、届次和报名日期。</p></div>}
      {Boolean(data?.channels.length) && <button className="solis-button is-secondary is-small" disabled={Boolean(busy)} onClick={() => void scan()}><RefreshCw size={14} className={busy === 'all' ? 'spin' : ''} />采集全部到期来源</button>}
    </div>

    <div className="solis-discovery-results">
      <div className="solis-discovery-section-head"><div><h3>有效赛事线索</h3><p>同一届次的多来源记录会合并，过期记录保留但不再作为当前报名依据。</p></div></div>
      {loading && !data ? <div className="solis-directory-loading"><span /><span /><span /></div> : data?.items.length ? <div className="solis-discovery-items">{data.items.map((item) => <article key={item.key} className={item.expired ? 'is-expired' : ''}>
        <div className="solis-discovery-item__head"><span>{item.category}</span><small>{item.expired ? <ShieldAlert size={13} /> : <Check size={13} />}{item.expired ? '报名已过期' : '有有效报名线索'}</small></div>
        <h3>{item.title}</h3>
        <p className="solis-discovery-item__scope">{item.schoolScope.filter(Boolean).join(' · ') || '适用范围待核实'}{item.edition ? ` · ${item.edition}` : ''}</p>
        <dl><div><dt>报名截止</dt><dd>{formatDate(item.registrationDeadlineAt || item.registrationDeadline)}</dd></div><div><dt>日期范围</dt><dd>{item.registrationScope === 'school' ? '校内节点优先' : item.registrationScope === 'national' ? '全国节点' : '待核实'}</dd></div></dl>
        {item.eligibilitySentence && <blockquote>{item.eligibilitySentence}</blockquote>}
        <footer>{item.sources.slice(0, 4).map((source) => <a key={source.url} href={source.url} target="_blank" rel="noreferrer">{source.source || source.title || source.platform}<ArrowUpRight size={12} /></a>)}</footer>
      </article>)}</div> : !loading && <div className="solis-space-empty"><CalendarClock size={24} /><h3>还没有可展示的赛事线索</h3><p>采集后，这里会显示原帖、资格依据与截止日期；无依据的帖子不会进入目录。</p></div>}
    </div>
  </section>
}
