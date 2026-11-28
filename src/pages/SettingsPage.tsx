import { useEffect, useRef, useState } from 'react'
import { Bot, Check, Database, Download, FileJson, FileUp, HardDrive, Info, Laptop, LockKeyhole, Monitor, Moon, ShieldCheck, Sun, Upload, Wifi } from 'lucide-react'
import { useWorkspace } from '../store/WorkspaceContext'
import { downloadText } from '../lib/calendar'
import { prepareWorkspaceBackup } from '../lib/storage'
import type { WorkspaceExport } from '../lib/types'
import { Button, DialogShell, SegmentedControl, StatusDot, Toggle } from '../components/ui'
import '../styles/settings.css'

export default function SettingsPage() {
  const { settings, updateSettings, exportData, importData, notify, projects, awards, follows, registered, serviceOnline, catalogJob } = useWorkspace()
  const [modelStatus, setModelStatus] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading')
  const [modelName, setModelName] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const [pendingImport, setPendingImport] = useState<{ name: string; text: string; counts: string } | null>(null)
  const [importError, setImportError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 180_000)
    import('../lib/localAgent').then(({ getAgentStatus }) => getAgentStatus(controller.signal)).then((status) => { setModelName(status.model ?? ''); setModelStatus(status.available ? 'ready' : 'missing') }).catch(() => { if (!controller.signal.aborted) setModelStatus('error') }).finally(() => window.clearTimeout(timeout))
    return () => { window.clearTimeout(timeout); controller.abort() }
  }, [])

  const exportBackup = () => {
    downloadText(`SOLIS-工作台备份-${new Date().toISOString().slice(0, 10)}.json`, exportData(), 'application/json;charset=utf-8')
    notify('完整工作台备份已导出。')
  }

  const chooseImport = async (file: File | undefined) => {
    setImportError('')
    if (!file) return
    try {
      const text = await file.text()
      const current = JSON.parse(exportData()) as WorkspaceExport
      const backup = prepareWorkspaceBackup(text, current)
      setPendingImport({ name: file.name, text: JSON.stringify(backup.data), counts: `${backup.format} · ${backup.projectCount} 个项目 · ${backup.awardCount} 条复盘` })
    } catch (error) { setImportError(error instanceof Error ? error.message : '文件无法读取。') }
    if (fileRef.current) fileRef.current.value = ''
  }

  const confirmImport = () => {
    if (!pendingImport) return
    try { importData(pendingImport.text); setPendingImport(null) }
    catch (error) { setImportError(error instanceof Error ? error.message : '恢复失败。') }
  }

  return <div className="page settings-page">
    <header className="page-header"><div className="page-header__copy"><h1 className="page-title">设置与数据</h1><p className="page-description">项目数据优先留在本机。只有明确授权后，Agent 才能读取竞赛上下文。</p></div><StatusDot tone={serviceOnline === false ? 'warning' : serviceOnline ? 'success' : 'neutral'}>{serviceOnline === false ? '静态服务模式' : serviceOnline ? '本地服务已连接' : '正在检测服务'}</StatusDot></header>
    <div className="settings-layout"><div className="settings-main">
      <section className="settings-section"><header><span className="settings-section__icon"><ShieldCheck size={19} /></span><div><h2>隐私与项目 Agent</h2><p>授权范围小、默认关闭、随时撤回。</p></div></header><Toggle checked={settings.competitionContext} onCheckedChange={(competitionContext) => { updateSettings({ competitionContext }); notify(competitionContext ? '已授权项目上下文；仅在本机推理时发送。' : '已撤回授权，后续对话不再发送项目上下文。') }} label="允许项目 Agent 使用竞赛上下文" description="包括项目档案、推进节点、资料索引、个人核实赛程和官方赛事来源。" /><div className="privacy-detail"><Info size={15} /><p>不会上传文件正文、仓库代码或硬件信息。历史对话只取最近 5 条、每条最多 600 字符；文件只传名称和索引。</p></div><div className="model-status-row"><span className="model-status-row__icon"><Bot size={18} /></span><div><strong>本机 GGUF 模型</strong><small>{modelStatus === 'loading' ? '正在探测模型服务…' : modelStatus === 'ready' ? modelName : modelStatus === 'missing' ? '未找到权重，聊天将保持不可用' : '本地服务未连接'}</small></div><StatusDot tone={modelStatus === 'ready' ? 'success' : modelStatus === 'missing' || modelStatus === 'error' ? 'warning' : 'neutral'}>{modelStatus === 'ready' ? '可用' : modelStatus === 'loading' ? '检测中' : '不可用'}</StatusDot></div><p className="settings-footnote">模型目录：data/models/ · 支持 Qwen3 0.6B / 1.7B 的 Q4_K_M 与 Q8_0</p></section>

      <section className="settings-section"><header><span className="settings-section__icon"><Monitor size={19} /></span><div><h2>外观与动效</h2><p>主题保存在浏览器，跟随系统或由你固定。</p></div></header><div className="theme-label"><span>界面主题</span><span>{settings.theme === 'system' ? '跟随系统' : settings.theme === 'dark' ? '深色' : '浅色'}</span></div><SegmentedControl label="界面主题" value={settings.theme} onChange={(theme) => updateSettings({ theme })} options={[{ value: 'light', label: '浅色', icon: <Sun size={15} /> }, { value: 'dark', label: '深色', icon: <Moon size={15} /> }, { value: 'system', label: '跟随系统', icon: <Laptop size={15} /> }]} /><div className="settings-divider" /><Toggle checked={settings.reduceMotion} onCheckedChange={(reduceMotion) => updateSettings({ reduceMotion })} label="减少动态效果" description="减少界面过渡和流式区域的平滑滚动。系统减少动效偏好仍会生效。" /></section>

      <section className="settings-section" id="data-backup"><header><span className="settings-section__icon"><Database size={19} /></span><div><h2>数据备份与恢复</h2><p>导出包含关注、报名、赛程、项目、复盘和设置。</p></div></header><div className="data-summary"><div><strong>{follows.length}</strong><span>关注赛事</span></div><div><strong>{registered.length}</strong><span>报名记录</span></div><div><strong>{projects.length}</strong><span>项目档案</span></div><div><strong>{awards.length}</strong><span>参赛复盘</span></div></div><div className="data-actions"><div><span className="data-action__icon"><Download size={20} /></span><div><h3>导出完整备份</h3><p>生成一个 UTF-8 JSON 文件，可迁移到另一台设备。</p></div><Button variant="primary" icon={<FileJson size={15} />} onClick={exportBackup}>导出 JSON</Button></div><div><span className="data-action__icon"><Upload size={20} /></span><div><h3>从备份恢复</h3><p>恢复前会展示文件内容并请求确认；备份包含的数据会替换当前数据，旧版缺项时保留现有报名等记录。</p></div><input ref={fileRef} className="sr-only" type="file" accept=".json,application/json" onChange={(event) => void chooseImport(event.target.files?.[0])} /><Button variant="secondary" icon={<FileUp size={15} />} onClick={() => fileRef.current?.click()}>选择文件</Button></div></div>{importError && <p className="form-error" role="alert">{importError}</p>}<p className="settings-footnote"><HardDrive size={12} />数据使用 localStorage 保存在当前浏览器，不是云同步。清除浏览器站点数据前请先备份。</p></section>

      <section className="settings-section"><header><span className="settings-section__icon"><Wifi size={19} /></span><div><h2>官网监控</h2><p>只读取可信赛事目录中的 HTTP(S) 地址。</p></div></header><div className="monitor-setting-info"><StatusDot tone={catalogJob.running ? 'info' : serviceOnline ? 'success' : 'warning'}>{catalogJob.running ? `检查中 ${catalogJob.completed}/${catalogJob.total}` : serviceOnline ? '本地服务可用' : '当前使用静态目录'}</StatusDot><p>每次最多检查 3 个站点，请求超时 15 秒；检测到正文变化会写入本地状态，不会自动修改你的赛程。</p></div>{serviceOnline === false && <div className="privacy-detail"><Info size={15} /><p>静态部署无法运行 Node 监控与模型服务。赛事浏览、关注、项目、复盘、日历和备份仍可使用。</p></div>}</section>
    </div><aside className="settings-aside"><div className="settings-about"><span className="settings-about__mark">序</span><h2>竞赛工作台</h2><p>让报名有依据，让项目有上下文，让每次参赛都留下下一步。</p><dl><div><dt>界面</dt><dd>暖纸 × 鼠尾草绿</dd></div><div><dt>存储</dt><dd>Local first</dd></div><div><dt>数据来源</dt><dd>官方公告 / 个人核实</dd></div><div><dt>Agent</dt><dd>浏览器本地推理</dd></div></dl><div className="settings-about__rule"><LockKeyhole size={15} /><span>所有状态操作都是建议与记录，不能替你报名或确认奖项。</span></div></div><div className="settings-help"><Check size={16} /><p>设置修改即时生效。报名与项目状态相互独立，撤回报名不会删除项目。</p></div></aside></div>
    {pendingImport && <DialogShell open onOpenChange={(open) => { if (!open) setPendingImport(null) }} title="确认恢复工作台备份？" description="备份包含的关注、报名、赛程、项目、复盘和设置会替换当前数据；旧版备份缺失的报名等字段会保留。"><div className="import-confirm"><span className="import-confirm__icon"><FileJson size={24} /></span><h3>{pendingImport.name}</h3><p>{pendingImport.counts}</p><div className="import-warning"><Info size={15} /><span>建议先导出现有数据。恢复后无法通过撤销按钮回到导入前状态。</span></div>{importError && <p className="form-error" role="alert">{importError}</p>}<div className="dialog__actions"><Button variant="ghost" onClick={() => setPendingImport(null)}>取消</Button><Button variant="primary" onClick={confirmImport}>确认替换并恢复</Button></div></div></DialogShell>}
  </div>
}
