import { useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { Bot, Check, Database, EyeOff, KeyRound, Laptop, LockKeyhole, Save, ShieldCheck, Trash2, UserRound } from 'lucide-react'
import { useSolis } from '../../store/SolisContext'
import type { ModelConfig, SolisProfile } from '../../lib/solis'
import { SolisHeader } from './SolisHeader'

export function SolisProfile({ onMenu, onSearch }: { onMenu: () => void; onSearch: () => void }) {
  const { workspace, agent, saveProfile, saveModel, forgetMemory, setMemoryEnabled } = useSolis()
  const [params] = useSearchParams()
  const section = params.get('section') || 'profile'
  const [profile, setProfile] = useState<SolisProfile>(workspace?.profile || {})
  const [provider, setProvider] = useState<'local' | 'compatible'>(workspace?.model.provider || 'local')
  const [endpoint, setEndpoint] = useState('')
  const [model, setModel] = useState('')
  const [key, setKey] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => { setProfile(workspace?.profile || {}) }, [workspace?.profile])
  useEffect(() => {
    if (!['profile', 'model', 'memory'].includes(section)) return
    document.getElementById(`solis-${section}`)?.scrollIntoView({ block: 'start' })
  }, [section])
  useEffect(() => {
    setProvider(workspace?.model.provider || 'local')
    setEndpoint(workspace?.model.endpoint || '')
    setModel(workspace?.model.model || '')
  }, [workspace?.model])

  const submitProfile = async (event: FormEvent) => {
    event.preventDefault(); setError(''); setStatus(''); setSaving(true)
    try { await saveProfile(profile); setStatus('个人资料已保存。') }
    catch (reason) { setError(reason instanceof Error ? reason.message : '保存失败。') }
    finally { setSaving(false) }
  }

  const submitModel = async (event: FormEvent) => {
    event.preventDefault(); setError(''); setStatus(''); setSaving(true)
    try {
      const config: ModelConfig = await saveModel(provider === 'local' ? { provider: 'local' } : { provider, endpoint, model, key: key || undefined })
      setKey('')
      setStatus(provider === 'local' ? '已切换到本地执行器。' : `已保存 ${config.model || '兼容模型'} 配置。`)
    } catch (reason) { setError(reason instanceof Error ? reason.message : '模型配置保存失败。') }
    finally { setSaving(false) }
  }

  return <>
    <SolisHeader onMenu={onMenu} onSearch={onSearch} />
    <main className="solis-scroll-page solis-profile-page">
      <header className="solis-page-heading"><div><span className="solis-profile-avatar">{profile.name?.slice(0, 1) || <UserRound size={25} />}</span><div><h1>我的</h1><p>序光只使用你明确提供的资料。修改即时生效，随时可以撤回。</p></div></div></header>

      <div className="solis-settings-grid">
        <div className="solis-settings-main">
          <section className="solis-settings-section" id="solis-profile">
            <header><span><UserRound size={18} /></span><div><h2>个人资料</h2><p>用于让任务理解你的专业、年级和目标，不会发送硬件信息。</p></div></header>
            <form className="solis-profile-form" onSubmit={submitProfile}>
              <label className="solis-field"><span>昵称</span><input value={profile.name || ''} onChange={(event) => setProfile({ ...profile, name: event.target.value })} placeholder="怎样称呼你" maxLength={24} /></label>
              <label className="solis-field"><span>专业</span><input value={profile.major || ''} onChange={(event) => setProfile({ ...profile, major: event.target.value })} placeholder="例如：信息与计算科学" maxLength={60} /></label>
              <label className="solis-field"><span>年级</span><input value={profile.grade || ''} onChange={(event) => setProfile({ ...profile, grade: event.target.value })} placeholder="例如：大二" maxLength={24} /></label>
              <label className="solis-field is-wide"><span>当前目标</span><textarea value={profile.goal || ''} onChange={(event) => setProfile({ ...profile, goal: event.target.value })} placeholder="例如：准备数学建模竞赛，并保持每周复习节奏" maxLength={200} /></label>
              <div className="solis-form-footer"><span><ShieldCheck size={14} />资料仅用于本机工作区</span><button className="solis-button is-primary" disabled={saving}><Save size={15} />{saving ? '保存中…' : '保存资料'}</button></div>
            </form>
          </section>

          <section className="solis-settings-section" id="solis-model">
            <header><span><Bot size={18} /></span><div><h2>模型设置</h2><p>本地执行器处理文件与待办；自由问答可接入兼容 Chat Completions 接口。</p></div></header>
            <div className="solis-model-choice">
              <button className={provider === 'local' ? 'is-active' : ''} onClick={() => setProvider('local')}><Laptop size={20} /><strong>本地执行器</strong><span>无需联网 · 文件与待办可用</span>{provider === 'local' && <Check size={15} />}</button>
              <button className={provider === 'compatible' ? 'is-active' : ''} onClick={() => setProvider('compatible')}><KeyRound size={20} /><strong>兼容模型</strong><span>OpenAI Chat Completions</span>{provider === 'compatible' && <Check size={15} />}</button>
            </div>
            <form onSubmit={submitModel}>
              {provider === 'compatible' ? <div className="solis-model-form">
                <label className="solis-field"><span>接口地址</span><input type="url" required value={endpoint} onChange={(event) => setEndpoint(event.target.value)} placeholder="https://api.example.com/v1" /></label>
                <label className="solis-field"><span>模型 ID</span><input required value={model} onChange={(event) => setModel(event.target.value)} placeholder="填写服务端模型名称" maxLength={160} /></label>
                <label className="solis-field is-wide"><span>API 密钥</span><input type="password" value={key} onChange={(event) => setKey(event.target.value)} placeholder={workspace?.model.hasKey ? '已保存；留空则保持不变' : '远程接口必填；本机回环可留空'} autoComplete="off" /></label>
                <p className="solis-inline-note"><LockKeyhole size={13} />密钥只保存在当前 Node 进程内，服务重启后远程接口需要重新填写。</p>
              </div> : <div className="solis-local-model"><span><i /><i /><i /></span><div><strong>{agent?.engine || '序光本地执行器'}</strong><p>CSV 汇总、Excel、Word、Markdown、待办和赛事目录可离线执行。普通问答需要配置兼容模型。</p></div></div>}
              <div className="solis-form-footer"><span>当前：{workspace?.model.provider === 'local' ? '本地执行器' : workspace?.model.model || '兼容模型'}</span><button className="solis-button is-primary" disabled={saving}><Save size={15} />保存模型设置</button></div>
            </form>
          </section>
        </div>

        <aside className="solis-settings-aside">
          <section className="solis-settings-section" id="solis-memory">
            <header><span><Database size={18} /></span><div><h2>记忆</h2><p>只保存你明确说“记住”的内容。</p></div></header>
            <label className="solis-toggle-row"><span><strong>允许长期记忆</strong><small>关闭后新任务不再携带已有记忆</small></span><input type="checkbox" checked={workspace?.memoryEnabled ?? true} onChange={(event) => void setMemoryEnabled(event.target.checked)} /><i /></label>
            <div className="solis-memory-list">{workspace?.memories.length ? workspace.memories.map((memory) => <div key={memory.id}><p>{memory.text}</p><button onClick={() => void forgetMemory(memory.id)} aria-label={`忘记：${memory.text}`} title="忘记"><Trash2 size={14} /></button></div>) : <div className="solis-small-empty"><EyeOff size={20} /><p>还没有长期记忆</p></div>}</div>
          </section>
          <section className="solis-privacy-card"><ShieldCheck size={22} /><h3>本地优先</h3><p>项目、聊天和设置保存在本机 SQLite。不会上传文件正文，也不会自动执行报名或确认奖项。</p></section>
        </aside>
      </div>
      {(status || error) && <div className={`solis-toast${error ? ' is-error' : ''}`} role={error ? 'alert' : 'status'}>{status || error}</div>}
    </main>
  </>
}
