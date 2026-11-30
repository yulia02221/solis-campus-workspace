import { useRef, useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { downloadText } from '../../lib/calendar'
import { api, type CareerRecords } from '../../lib/solis'
import { SolisDialog } from './SolisDialog'

interface ImportSummary {
  added: number
  enriched: number
  skipped: number
  sample: { company: string; position: string; action: string }[]
}

const header = '公司,岗位,岗位链接,岗位说明'

export function CareerCsvImport({ onClose, onImported }: { onClose: () => void; onImported: (records: CareerRecords, message: string) => void }) {
  const [csv, setCsv] = useState('')
  const [summary, setSummary] = useState<ImportSummary | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const close = () => { if (!busy) onClose() }

  function replaceCsv(value: string) {
    setCsv(value)
    setSummary(null)
    setError('')
  }

  async function readFile(file: File) {
    setError('')
    if (file.size > 2 * 1024 * 1024) { setError('CSV 文件限 2 MB。'); return }
    setBusy(true)
    try {
      const bytes = await file.arrayBuffer()
      let value: string
      try { value = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
      catch { value = new TextDecoder('gb18030', { fatal: true }).decode(bytes) }
      replaceCsv(value)
    } catch { setError('无法读取这个 CSV，可以另存为 UTF-8 后再导入。') }
    finally { setBusy(false) }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || !csv.trim()) return
    setError('')
    setBusy(true)
    try {
      const options = {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csv, preview: !summary }),
      }
      const path = '/api/career/applications/import'
      if (summary) {
        const result = await api<CareerRecords & { summary: ImportSummary }>(path, options)
        const { added, enriched, skipped } = result.summary
        onImported({ applications: result.applications, interviews: result.interviews }, `已新增 ${added} 个岗位，补全 ${enriched} 份原文，跳过 ${skipped} 条重复记录。`)
      } else {
        const result = await api<{ summary: ImportSummary }>(path, options)
        setSummary(result.summary)
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : '导入失败。') }
    finally { setBusy(false) }
  }

  return <SolisDialog titleId="career-import-title" className="career-dialog career-csv" onClose={close} initialFocusRef={inputRef}>
    <div className="solis-dialog__header"><h2 id="career-import-title">导入岗位 CSV</h2>
      <button type="button" className="solis-icon-button" aria-label="关闭" disabled={busy} onClick={close}><X size={18} /></button>
    </div>
    <form onSubmit={submit}>
      <fieldset disabled={busy}>
        <div className="career-upload-line">
          <label className="career-file-control">选择 CSV 文件<input type="file" accept=".csv,text/csv" onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) void readFile(file)
            event.target.value = ''
          }} /></label>
          <button type="button" className="text-button" onClick={() => downloadText('岗位导入模板.csv', header + '\r\n', 'text/csv;charset=utf-8')}>下载模板</button>
        </div>
        <label className="solis-field"><span>CSV 内容</span><textarea rows={5} ref={inputRef} value={csv} placeholder={header} onChange={(event) => replaceCsv(event.target.value)} /></label>
        <p className="career-format-note">公司和岗位必填。相同链接会合并，已有岗位只补空白原文。没有链接时，公司、岗位和原文都相同才合并。</p>
      </fieldset>
      {summary && <div className="career-import-preview" role="status">
        <strong>新增 {summary.added} · 补全 {summary.enriched} · 重复 {summary.skipped}</strong>
        <table aria-label="岗位导入预览，最多五条"><thead><tr><th>公司</th><th>岗位</th><th>处理</th></tr></thead>
          <tbody>{summary.sample.map((row, index) => <tr key={index}><td>{row.company}</td><td>{row.position}</td><td>{row.action}</td></tr>)}</tbody>
        </table>
      </div>}
      {error && <p className="solis-error" role="alert">{error}</p>}
      <div className="solis-dialog__actions"><button type="button" className="solis-button is-ghost" disabled={busy} onClick={close}>取消</button>
        <button type="submit" className="solis-button is-primary" disabled={busy || !csv.trim()}>{busy ? '处理中…' : summary ? '确认导入' : '预览导入'}</button>
      </div>
    </form>
  </SolisDialog>
}
