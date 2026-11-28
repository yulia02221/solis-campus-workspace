import { useRef, useState, type FormEvent } from 'react'
import { Download, ExternalLink, File, FileSpreadsheet, FileText, GitCompareArrows, History, Link2, Pin, Plus, Upload, X } from 'lucide-react'
import { useSolis } from '../../store/SolisContext'
import { fileUrl, isTextVersion } from '../../lib/solis'
import { SolisDialog } from './SolisDialog'

function FileIcon({ name }: { name: string }) {
  if (/\.xlsx$/i.test(name)) return <FileSpreadsheet size={18} />
  if (/\.docx$/i.test(name)) return <FileText size={18} />
  return <File size={18} />
}

function formatTime(value: number) {
  return new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(value * 1000))
}

export function ArtifactPanel({ onExport, onPin, pinned, canPin, canExport }: { onExport: () => void; onPin: () => void; pinned: boolean; canPin: boolean; canExport: boolean }) {
  const {
    panel, panelTab, setPanelTab, showVersion, versionDetail, closeVersion, showSource, sourceDetail, closeSource,
    versionHistory, historyLoading, historyError, selectedHistoryId, loadVersionHistory, selectHistoryVersion, closeVersionHistory,
    targetProjectId, addMaterial, addSource,
  } = useSolis()
  const [sourceOpen, setSourceOpen] = useState(false)
  const [sourceUrl, setSourceUrl] = useState('')
  const [sourceTitle, setSourceTitle] = useState('')
  const [sourceNote, setSourceNote] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [historyVersionId, setHistoryVersionId] = useState<number | null>(null)
  const [diffVersionId, setDiffVersionId] = useState<number | null>(null)
  const sourceTitleInputRef = useRef<HTMLInputElement>(null)
  const historyOpen = historyLoading || versionHistory !== null || Boolean(historyError)
  const selectedHistoryVersion = versionHistory?.find((version) => version.id === selectedHistoryId) || versionHistory?.[0] || null
  const historyDiffVisible = Boolean(selectedHistoryVersion?.previous && diffVersionId === selectedHistoryVersion.id)

  const openHistory = (id: number) => {
    setHistoryVersionId(id)
    setDiffVersionId(null)
    void loadVersionHistory(id)
  }
  const closeHistory = () => {
    setHistoryVersionId(null)
    setDiffVersionId(null)
    closeVersionHistory()
  }

  const submitSource = async (event: FormEvent) => {
    event.preventDefault()
    setError(''); setSaving(true)
    try {
      await addSource(sourceUrl, sourceTitle, sourceNote)
      setSourceOpen(false); setSourceUrl(''); setSourceTitle(''); setSourceNote('')
    } catch (reason) { setError(reason instanceof Error ? reason.message : '来源保存失败。') }
    finally { setSaving(false) }
  }

  return <aside className="solis-artifact-panel" aria-label="会话产物与来源">
    <div className="solis-artifact-panel__dock">
      <div className="solis-artifact-panel__head"><div><h2>本次会话</h2><p>{panel?.chat.title || '尚未选择聊天'}</p></div><div className="solis-artifact-panel__tools"><button type="button" onClick={onPin} disabled={!canPin} className={pinned ? 'is-pinned' : ''} aria-label={pinned ? '取消置顶' : '置顶会话'} title={pinned ? '取消置顶' : '置顶会话'}><Pin size={14} /></button><button type="button" onClick={onExport} disabled={!canExport} aria-label="导出会话" title="导出会话"><Download size={14} /></button></div></div>
      <div className="solis-segmented" role="tablist" aria-label="产物面板分类">
        <button role="tab" aria-selected={panelTab === 'files'} className={panelTab === 'files' ? 'is-active' : ''} onClick={() => setPanelTab('files')}>产物 <span>{panel?.versions.length || 0}</span></button>
        <button role="tab" aria-selected={panelTab === 'sources'} className={panelTab === 'sources' ? 'is-active' : ''} onClick={() => setPanelTab('sources')}>来源 <span>{panel?.sources.length || 0}</span></button>
      </div>

      <div className="solis-artifact-panel__body">
        {panelTab === 'files' ? <>
          <div className="solis-panel-summary"><strong>{panel?.versions.length || 0}</strong><span>个可下载文件</span><small>同名文件保留每次修订</small></div>
          {panel?.versions.length ? <div className="solis-file-list">{panel.versions.map((version) => <article className="solis-file-row" key={version.id}>
            <span className="solis-file-row__icon"><FileIcon name={version.name} /></span>
            <div><strong>{version.name}</strong><small>{formatTime(version.created)}{version.baseline ? ' · 首版' : ' · 已修订'}</small></div>
            <div className="solis-file-row__actions">
              <button onClick={() => openHistory(version.id)} aria-label={`查看${version.name}历史`} title="历史"><History size={15} /></button>
              {version.previous && <button onClick={() => void showVersion(version.id)} aria-label={`查看${version.name}变更`} title="查看变更"><GitCompareArrows size={15} /></button>}
              <a href={fileUrl(version.id)} aria-label={`下载${version.name}`} title="下载"><Download size={15} /></a>
            </div>
            {targetProjectId && <button className="solis-file-row__project" onClick={() => void addMaterial(targetProjectId, version.id).catch((reason: Error) => setError(reason.message))}>加入项目资料</button>}
          </article>)}</div> : <div className="solis-panel-empty"><FileSpreadsheet size={24} /><strong>还没有产物</strong><p>让序光整理 CSV、生成 Excel 或撰写文档，文件会出现在这里。</p></div>}
        </> : <>
          <button className="solis-button is-secondary is-full" onClick={() => setSourceOpen(true)} disabled={!panel}><Plus size={15} />添加来源与摘录</button>
          {panel?.sources.length ? <div className="solis-source-list">{panel.sources.map((source) => <button className="solis-source-row" key={source.id} onClick={() => void showSource(source.id)}>
            <span>{source.kind === 'upload' ? <Upload size={16} /> : <Link2 size={16} />}</span>
            <div><strong>{source.name}</strong><p>{source.excerpt}</p><small>{source.consulted ? `本次会话已读取 ${source.consulted} 次` : '已保存，尚未读取'}</small></div>
          </button>)}</div> : <div className="solis-panel-empty"><Link2 size={24} /><strong>把依据留在会话里</strong><p>添加官方链接、公告摘录或上传文本，回答时可追溯到来源。</p></div>}
        </>}
        {error && <p className="solis-error" role="alert">{error}</p>}
      </div>
    </div>

    {sourceOpen && <SolisDialog titleId="source-title" onClose={() => setSourceOpen(false)} initialFocusRef={sourceTitleInputRef}>
      <form onSubmit={submitSource}>
        <div className="solis-dialog__header"><div><h2 id="source-title">添加来源</h2><p>相同网址只能保留同一份摘录，避免依据被静默改写。</p></div><button type="button" className="solis-icon-button" onClick={() => setSourceOpen(false)} aria-label="关闭"><X size={17} /></button></div>
        <label className="solis-field"><span>来源名称</span><input ref={sourceTitleInputRef} value={sourceTitle} onChange={(event) => setSourceTitle(event.target.value)} placeholder="例如：赛事官方通知" maxLength={120} /></label>
        <label className="solis-field"><span>HTTP(S) 链接</span><input type="url" required value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} placeholder="https://…" /></label>
        <label className="solis-field"><span>摘录或核实说明</span><textarea value={sourceNote} onChange={(event) => setSourceNote(event.target.value)} placeholder="记录与本次问题有关的日期、条件或原文…" maxLength={20000} /></label>
        {error && <p className="solis-error" role="alert">{error}</p>}
        <div className="solis-dialog__actions"><button type="button" className="solis-button is-ghost" onClick={() => setSourceOpen(false)}>取消</button><button className="solis-button is-primary" disabled={saving}>{saving ? '保存中…' : '保存来源'}</button></div>
      </form>
    </SolisDialog>}

    {versionDetail && <SolisDialog titleId="version-title" className="solis-version-dialog" onClose={closeVersion}>
      <div className="solis-dialog__header"><div><h2 id="version-title">{versionDetail.name}</h2><p>{versionDetail.previous ? '与上一版逐行比较' : '这是该文件的第一版'}</p></div><button type="button" className="solis-icon-button" onClick={closeVersion} aria-label="关闭"><X size={17} /></button></div>
      <div className="solis-version-actions"><a className="solis-button is-primary" href={fileUrl(versionDetail.id)}><Download size={15} />下载此版本</a></div>
      {versionDetail.previous ? <pre className="solis-diff">{versionDetail.diff || '此版本为二进制文件，请分别下载后比较。'}</pre> : <div className="solis-panel-empty"><FileText size={22} /><strong>基线版本</strong><p>后续同名产物会以这一版为比较起点。</p></div>}
    </SolisDialog>}

    {historyOpen && <SolisDialog titleId="history-title" className="solis-version-dialog" onClose={closeHistory}>
      <div className="solis-dialog__header"><div><h2 id="history-title">{versionHistory?.[0]?.name || '文件'}版本历史</h2><p>{historyLoading ? '正在沿修订链读取版本…' : '选择任一历史版本预览内容、比较差异或下载。'}</p></div><button type="button" className="solis-icon-button" onClick={closeHistory} aria-label="关闭"><X size={17} /></button></div>
      {historyLoading && <div className="solis-panel-empty"><FileText size={22} /><strong>正在加载版本历史…</strong><p>正在读取当前版本及所有 previous 记录。</p></div>}
      {historyError && <><p className="solis-error" role="alert">{historyError}</p><div className="solis-dialog__actions"><button type="button" className="solis-button is-secondary" disabled={!historyVersionId} onClick={() => historyVersionId && openHistory(historyVersionId)}>重试</button></div></>}
      {versionHistory && selectedHistoryVersion && <>
        <div className="solis-source-list" aria-label="版本时间线">
          {versionHistory.map((version) => {
            const selected = version.id === selectedHistoryVersion.id
            return <button type="button" key={version.id} className={`solis-source-row${selected ? ' is-active' : ''}`} aria-pressed={selected} onClick={() => selectHistoryVersion(version.id)} style={selected ? { borderColor: '#4f8c66', background: '#e6efe5' } : undefined}>
              <span><FileText size={16} /></span>
              <div><strong>{formatTime(version.created)}{version.id === versionHistory[0].id ? ' · 当前版本' : ''}</strong><p>{version.baseline ? '首版' : '历史版本'}</p><small>版本 #{version.id} · {selected ? '正在预览' : '点击预览'}</small></div>
            </button>
          })}
        </div>
        <div className="solis-version-actions" style={{ gap: 8, flexWrap: 'wrap' }}>
          <a className="solis-button is-primary" href={fileUrl(selectedHistoryVersion.id)} aria-label={`下载${selectedHistoryVersion.name}所选版本`}><Download size={15} />下载此版本</a>
          <button type="button" className="solis-button is-secondary" disabled={!selectedHistoryVersion.previous || !isTextVersion(selectedHistoryVersion)} aria-expanded={historyDiffVisible} aria-controls={historyDiffVisible ? 'history-diff' : undefined} title={!selectedHistoryVersion.previous ? '首版没有上一版' : !isTextVersion(selectedHistoryVersion) ? '二进制文件不支持逐行比较' : '比较所选版本与上一版'} onClick={() => setDiffVersionId(historyDiffVisible ? null : selectedHistoryVersion.id)}><GitCompareArrows size={15} />与上一版比较</button>
          {targetProjectId && <button type="button" className="solis-button is-secondary" disabled={saving} onClick={async () => {
            setError(''); setSaving(true)
            try { await addMaterial(targetProjectId, selectedHistoryVersion.id) } catch (reason) { setError(reason instanceof Error ? reason.message : '项目资料保存失败。') } finally { setSaving(false) }
          }}><Link2 size={15} />{saving ? '保存中…' : '保存此版本为项目资料'}</button>}
        </div>
        <h3>内容预览</h3>
        {selectedHistoryVersion.content ? <pre className="solis-diff" role="region" aria-label={`${selectedHistoryVersion.name}所选版本内容`} tabIndex={0}>{selectedHistoryVersion.content}</pre> : <div className="solis-panel-empty"><FileText size={22} /><strong>没有可预览的文本</strong><p>下载此版本查看原始文件内容。</p></div>}
        {historyDiffVisible && <><h3>与上一版差异</h3><pre id="history-diff" className="solis-diff" role="region" aria-label="所选版本与上一版差异" tabIndex={0}>{selectedHistoryVersion.diff || '未检测到文本差异。'}</pre></>}
      </>}
    </SolisDialog>}

    {sourceDetail && <SolisDialog titleId="source-detail-title" onClose={closeSource}>
      <div className="solis-dialog__header"><div><h2 id="source-detail-title">{sourceDetail.name}</h2><p>{sourceDetail.kind === 'upload' ? '本地上传文本' : '已保存的外部来源'}</p></div><button type="button" className="solis-icon-button" onClick={closeSource} aria-label="关闭"><X size={17} /></button></div>
      {sourceDetail.url && <a className="solis-source-url" href={sourceDetail.url} target="_blank" rel="noreferrer">打开原链接 <ExternalLink size={13} /></a>}
      <blockquote className="solis-source-excerpt">{sourceDetail.excerpt || '这份来源没有文字摘录。'}</blockquote>
      <h3>读取记录</h3>
      {sourceDetail.reads.length ? sourceDetail.reads.map((read) => <div className="solis-read-record" key={read.id}><span>{formatTime(read.created)}</span><p>{read.prompt}</p></div>) : <p className="solis-muted">还没有运行读取这份来源。</p>}
    </SolisDialog>}
  </aside>
}
