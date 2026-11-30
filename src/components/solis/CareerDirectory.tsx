import { ArrowRight, ChevronDown, Grid2X2, List, Search } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import type { ReactNode } from 'react'
import guides from '../../../data/career-guides.json'
import { Button, SegmentedControl } from '../ui'

interface Entry {
  id: string
  name: string
  mark: string
  group: string
  detail: string
  caption: string
  action: string
  tone: number
  tip?: string
}

const directions: Entry[] = guides.map((guide) => ({
  ...guide, detail: guide.work, caption: guide.skills.join(' · '), action: '作品练习 · ' + guide.exercise,
}))

const channels: Entry[] = [
  { id: 'ncss', name: '国家大学生就业服务平台', mark: '24365', group: '公共平台', detail: '高校毕业生岗位与双选会', caption: '专场招聘', tone: 0,
    tip: '参加双选会前，列出想聊的单位、展位和岗位。会后记下对方要求补交的材料和跟进日期。' },
  { id: 'guopin', name: '国聘', mark: '国聘', group: '公共平台', detail: '央企国企招聘与实习岗位', caption: '央企 · 国企', tone: 2,
    tip: '按公告记下用人单位全称、专业要求和报名截止日。同一集团的不同子公司分开记录，方便跟进。' },
  { id: 'tencent', name: '腾讯校招', mark: 'Tencent', group: '企业官网', detail: '校园招聘与实习生招聘', caption: '项目经历', tone: 1,
    tip: '从目标岗位选一项要求，找一个你亲手做过的项目。准备好演示，并写清你负责的部分和可以核对的结果。' },
  { id: 'huawei', name: '华为招聘', mark: 'HUAWEI', group: '企业官网', detail: '应届生与实习生岗位', caption: '技术面试', tone: 4,
    tip: '准备技术岗位面试时，选一次调试经历，按问题现象、定位过程、修改和验证结果整理笔记。' },
  { id: 'jd-campus', name: '京东校招', mark: 'JD', group: '企业官网', detail: '校园招聘与实习项目', caption: '实习排期', tone: 3,
    tip: '投实习岗前，先用课表算出每周能到岗的天数，再核对工作地点、最早到岗日和实习周期。' },
  { id: 'baidu', name: '百度校园招聘', mark: 'Baidu', group: '企业官网', detail: '技术、产品、销售及管培生岗位', caption: '岗位对照', tone: 5,
    tip: '对比两个感兴趣的岗位，各挑一项核心职责，给它配上一段相关经历。把尚需了解的职责留作面试提问。' },
].map((channel) => ({ ...channel, action: '投递前准备' }))

function DirectoryEntry({ entry, search, className, children }: { entry: Entry; search: URLSearchParams; className: string; children: ReactNode }) {
  if (entry.tip) return <details className="career-channel-advice">
    <summary className={className}>{children}</summary>
    <p>{entry.tip}</p>
  </details>
  const detail = new URLSearchParams(search)
  detail.set('role', entry.id)
  return <Link className={className} to={{ search: detail.toString() }}>{children}</Link>
}

export function CareerDirectory() {
  const [search, setSearch] = useSearchParams()
  const source = search.get('source') === 'channels' ? 'channels' : 'guides'
  const isGuide = source === 'guides'
  const entries = isGuide ? directions : channels
  const groups = [...new Set(entries.map((entry) => entry.group))]
  const group = search.get('group') || ''
  const layout = search.get('layout') === 'list' ? 'list' : 'cards'
  const query = search.get('q') || ''
  const term = query.trim().toLowerCase()
  const visible = entries.filter((entry) => (!group || entry.group === group) &&
    [entry.name, entry.mark, entry.detail, entry.caption, entry.action].join(' ').toLowerCase().includes(term))

  function update(values: Record<string, string>) {
    const next = new URLSearchParams(search)
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    setSearch(next, { replace: true, preventScrollReset: true })
  }

  return <section className="directory career-directory" aria-labelledby="career-directory-title">
    <div className="directory__header">
      <h2 id="career-directory-title">岗位探索</h2>
      <SegmentedControl label="探索内容" value={source} onChange={(value) => update({ source: value, group: '', q: '' })}
        options={[{ value: 'guides', label: '岗位手册' }, { value: 'channels', label: '招聘渠道' }]} />
    </div>
    <div className="directory-toolbar">
      <label className="directory-search"><Search size={18} aria-hidden="true" /><input type="search" value={query} onChange={(event) => update({ q: event.target.value })}
        placeholder={isGuide ? '搜索岗位、技能或作品练习' : '搜索企业、平台或招聘方向'} aria-label={isGuide ? '搜索岗位手册' : '搜索招聘渠道'} /></label>
      <SegmentedControl label="展示方式" value={layout} onChange={(value) => update({ layout: value })}
        options={[{ value: 'list', label: '列表', icon: <List size={14} /> }, { value: 'cards', label: '卡片', icon: <Grid2X2 size={14} /> }]} />
    </div>
    <div className="category-chips" role="group" aria-label={isGuide ? '岗位分类' : '招聘来源'}>
      {['', ...groups].map((key) => <button key={key} className={group === key ? 'is-active' : undefined} aria-pressed={group === key} onClick={() => update({ group: key })}>
        {key || '全部'}<span>{key ? entries.filter((entry) => entry.group === key).length : entries.length}</span>
      </button>)}
    </div>
    <div className="results-meta" aria-live="polite"><span>找到 <strong>{visible.length}</strong> 个{isGuide ? '岗位方向' : '招聘渠道'}</span></div>
    {!visible.length && <div className="registration-empty"><div><strong>没有匹配的{isGuide ? '岗位方向' : '招聘渠道'}</strong>
      <Button size="small" variant="ghost" onClick={() => update({ group: '', q: '' })}>清除筛选</Button></div></div>}
    {layout === 'cards' ? <div className="competition-grid">{visible.map((entry) => <article className="competition-card" key={entry.id}>
      <DirectoryEntry entry={entry} search={search} className="competition-card__main">
        <span className={'competition-card__poster competition-card__poster--' + entry.tone}>
          <span className="competition-card__poster-meta"><span>{entry.group}</span></span>
          <span className="competition-card__poster-index" aria-hidden="true">{entry.mark}</span>
          <span className="competition-card__poster-orbit" aria-hidden="true"><i /><i /><i /></span>
          <span className="competition-card__poster-footer">{entry.caption}</span>
        </span>
        <span className="competition-card__content"><span className="competition-card__title">{entry.name}</span>
          <span className="competition-card__description">{entry.detail}</span>
          <span className="competition-card__deadline"><small>{entry.action}</small>{entry.tip ? <ChevronDown size={16} /> : <ArrowRight size={16} />}</span>
        </span>
      </DirectoryEntry>
    </article>)}</div> : <div className="competition-list">{visible.map((entry) =>
      <DirectoryEntry key={entry.id} entry={entry} search={search} className="competition-row career-channel-row">
        <span className="competition-row__copy"><span className="competition-row__meta">{entry.group}</span><strong>{entry.name}</strong><small>{entry.detail}</small></span>
        {entry.tip ? <ChevronDown size={17} /> : <ArrowRight size={17} />}
      </DirectoryEntry>)}</div>}
  </section>
}
