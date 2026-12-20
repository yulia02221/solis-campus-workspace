import { createHash } from 'node:crypto'
import { parseCsv, safeFilename } from './solis-documents.mjs'
import { extractAttachment } from './solis-attachments.mjs'

const fieldLimits = { description: 24000, resume_version: 120, resume_text: 24000, questions: 4000 }

export function fillJobDescription(store, owner, id, description) {
  if (!description) return
  store.run(`INSERT INTO career_preparation (owner, application_id, description) VALUES (?, ?, ?)
    ON CONFLICT(owner, application_id) DO UPDATE SET description=excluded.description WHERE career_preparation.description=''`, owner, id, description)
}

export function readPreparation(store, owner, id) {
  const row = store.get('SELECT description, reviews, resume_version, resume_text, questions FROM career_preparation WHERE owner=? AND application_id=?', owner, id)
  return row ? { ...row, reviews: JSON.parse(row.reviews) } : { description: '', reviews: [], resume_version: '', resume_text: '', questions: '' }
}

export async function readResumeUpload(input) {
  if (input == null) return input
  if (typeof input.name !== 'string' || input.name.length > 120) throw new Error('简历文件名限 120 字。')
  const file = await extractAttachment(input, { allowEmptyText: true })
  return { name: safeFilename(file.name), mime: file.mime, text: file.text, bytes: Buffer.from(input.base64, 'base64') }
}

export function resumeInfo(store, owner, id) {
  return store.get('SELECT name, text FROM career_resume_file WHERE owner=? AND application_id=?', owner, id) ?? null
}

export function savePreparation(store, owner, id, body, file) {
  const { fields = {}, reviews = [] } = body
  if (!fields || Array.isArray(fields) || typeof fields !== 'object' || !Array.isArray(reviews)) throw new Error('准备稿格式无效。')
  for (const [name, value] of Object.entries(fields)) {
    if (!Object.hasOwn(fieldLimits, name) || typeof value !== 'string' || value.length > fieldLimits[name]) throw new Error('准备稿字段无效或文字过长。')
  }
  for (const row of reviews) {
    if (!row || typeof row.requirement !== 'string' || !row.requirement.trim() || row.requirement.length > 24000 ||
      !['pending', 'confirmed', 'gap'].includes(row.status) || typeof row.evidence !== 'string' || row.evidence.length > 4000 ||
      typeof row.source !== 'string' || row.source.length > 24000) throw new Error('要求对照格式无效，单条经历限 4000 字。')
    if (row.status === 'confirmed' && !row.evidence.trim()) throw new Error('请为已确认的要求填写依据。')
  }

  return store.transaction(() => {
    const current = readPreparation(store, owner, id)
    const byRequirement = new Map(current.reviews.map((row) => [row.requirement, row]))
    for (const { requirement, status, evidence, source } of reviews) {
      if (status === 'pending' && !evidence.trim()) byRequirement.delete(requirement)
      else byRequirement.set(requirement, { requirement, status, evidence, source })
    }
    const draft = { ...current, ...fields, reviews: [...byRequirement.values()] }
    store.run(`INSERT INTO career_preparation (owner, application_id, description, reviews, resume_version, resume_text, questions)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(owner, application_id) DO UPDATE SET description=excluded.description, reviews=excluded.reviews,
        resume_version=excluded.resume_version, resume_text=excluded.resume_text, questions=excluded.questions`,
    owner, id, draft.description, JSON.stringify(draft.reviews), draft.resume_version, draft.resume_text, draft.questions)
    if (file === null) store.run('DELETE FROM career_resume_file WHERE owner=? AND application_id=?', owner, id)
    else if (file) store.run(`INSERT INTO career_resume_file (owner, application_id, name, mime, text, body) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(owner, application_id) DO UPDATE SET name=excluded.name, mime=excluded.mime, text=excluded.text, body=excluded.body`,
    owner, id, file.name, file.mime, file.text, file.bytes)
    return draft
  })
}

const csvHeaders = {
  company: ['公司', '公司名称', '公司名', '企业名称', 'company', 'brandname'],
  position: ['岗位', '岗位名称', '职位', '职位名称', 'position', 'jobname', 'title'],
  url: ['岗位链接', '职位链接', '链接', 'url', 'link'],
  description: ['岗位说明', '岗位描述', '职位描述', '岗位要求和职责', '岗位要求', 'jd', 'description'],
}

function importKey(job) {
  return job.url ? new URL(job.url).href : JSON.stringify([job.company, job.position, job.description])
}

function readCsvJobs(csv) {
  if (typeof csv !== 'string' || Buffer.byteLength(csv) > 2 * 1024 * 1024) throw new Error('请导入 2 MB 以内的 CSV。')
  const [header, ...rows] = parseCsv(csv, { strict: true })
  if (!header || !rows.length) throw new Error('CSV 需要表头和至少一条岗位。')
  const labels = header.map((label) => label.trim().toLowerCase())
  const columns = Object.fromEntries(Object.entries(csvHeaders).map(([key, names]) => [key, labels.findIndex((label) => names.includes(label))]))
  if (columns.company < 0 || columns.position < 0) throw new Error('表头需要包含“公司”和“岗位”两列。')
  const jobs = new Map()
  rows.forEach((row, index) => {
    if (row.length > header.length) throw new Error(`第 ${index + 1} 条岗位的列数超过表头，含逗号或换行的正文请用双引号包住。`)
    const cell = (name) => (row[columns[name]] ?? '').trim()
    const job = { company: cell('company'), position: cell('position'), url: cell('url'), description: cell('description') }
    if (!job.company || !job.position || job.company.length > 100 || job.position.length > 100) throw new Error(`第 ${index + 1} 条需要公司和岗位名称，各限 100 字。`)
    if (job.url && (job.url.length > 2048 || !/^https?:\/\//i.test(job.url) || !URL.canParse(job.url))) throw new Error(`第 ${index + 1} 条岗位链接无效。`)
    if (job.description.length > fieldLimits.description) throw new Error(`第 ${index + 1} 条岗位说明超过 24000 字。`)
    const key = importKey(job)
    const previous = jobs.get(key)
    if (!previous || previous.description.length < job.description.length) jobs.set(key, job)
  })
  return { jobs, total: rows.length }
}

export function importCareerJobs(store, owner, body, initialStage) {
  if (typeof body.preview !== 'boolean') throw new Error('请指定预览或导入。')
  const { jobs, total } = readCsvJobs(body.csv)
  return store.transaction(() => {
    const existing = store.all(`SELECT a.id, a.company, a.position, a.url, COALESCE(p.description, '') AS description
      FROM career_application a LEFT JOIN career_preparation p ON a.owner=p.owner AND a.id=p.application_id
      WHERE a.owner=? ORDER BY a.updated DESC`, owner)
    const byKey = new Map()
    const byId = new Map(existing.map((job) => [job.id, job]))
    for (const job of existing) {
      const key = importKey(job)
      if (!byKey.has(key) || job.description.length > byKey.get(key).description.length) byKey.set(key, job)
    }
    const sample = []
    let added = 0
    let enriched = 0
    for (const [key, job] of jobs) {
      const id = 'csv-' + createHash('sha256').update(key).digest('hex')
      const previous = byKey.get(key) ?? byId.get(id)
      let action = '已有'
      if (!previous) {
        action = '新增'
        added++
        if (!body.preview) {
          store.run(`INSERT INTO career_application (owner, id, company, position, stage, follow_up, url, updated)
            VALUES (?, ?, ?, ?, ?, '', ?, ?)`, owner, id, job.company, job.position, initialStage, job.url, Date.now())
          fillJobDescription(store, owner, id, job.description)
        }
      } else if (!previous.description && job.description) {
        action = '补全原文'
        enriched++
        if (!body.preview) fillJobDescription(store, owner, previous.id, job.description)
      }
      if (sample.length < 5) sample.push({ company: job.company, position: job.position, action })
    }
    return { added, enriched, skipped: total - added - enriched, sample }
  })
}
