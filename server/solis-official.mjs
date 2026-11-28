import { createHash } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { nowSeconds } from './solis-store.mjs'
import { extractAttachment } from './solis-attachments.mjs'

const CONFIRM_WINDOW_MS = 24 * 60 * 60 * 1000
const MAX_SOURCE_BYTES = 2 * 1024 * 1024
const CHECK_TIMEOUT_MS = 15_000
const GROUP_RULES = [
  { key: 'graduate', label: '研究生', pattern: /(硕士研究生|博士研究生|研究生|硕士生|博士生)/g },
  { key: 'international', label: '在华留学生', pattern: /(在华留学生|海外留学生|留学生)/g },
  { key: 'college', label: '本科', pattern: /(本科生|本科)/g },
  { key: 'vocational', label: '专科', pattern: /(高职高专|专科生|高职|专科)/g },
]

function text(value) { return String(value || '') }

function plainText(value) {
  return text(value)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<\/(p|div|section|article|li|h[1-6]|tr|table|blockquote)>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/\r\n?/g, '\n').replace(/[\t\f\v ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

function validDay(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function editionParts(value) {
  const source = text(value)
  return { year: source.match(/20\d{2}/)?.[0] || '', number: source.match(/第\s*(\d+)\s*届/)?.[1] || '' }
}

function editionMatches(observed, expected) {
  if (!expected) return true
  const left = editionParts(observed)
  const right = editionParts(expected)
  if (left.year && right.year && left.year !== right.year) return false
  if (left.number && right.number && left.number !== right.number) return false
  return Boolean(left.year || left.number)
}

function detectEdition(title, hint, body) {
  const source = `${text(title)} ${text(hint)}`
  const year = source.match(/20\d{2}/)?.[0] || text(body).match(/20\d{2}/)?.[0] || ''
  const number = source.match(/第\s*(\d+)\s*届/)?.[1] || ''
  return year && number ? `${year}年第${number}届` : year ? `${year}年` : number ? `第${number}届` : ''
}

function dateValues(raw, contextYear) {
  const iso = raw.match(/^(20\d{2})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s]+(\d{1,2})[:：](\d{2}))?/)
  const chinese = raw.match(/^(?:(20\d{2})\s*年)?(\d{1,2})\s*月\s*(\d{1,2})\s*日?(?:[T\s]*(\d{1,2})[:：](\d{2})(?:\s*(UTC|GMT|北京时间))?)?/)
  const match = iso || chinese
  if (!match) return null
  const year = Number(match[1] || contextYear)
  const month = Number(match[2])
  const day = Number(match[3])
  if (!year || !validDay(year, month, day)) return null
  const hour = match[4] == null ? null : Number(match[4])
  const minute = match[5] == null ? null : Number(match[5])
  if (hour != null && (hour > 23 || minute > 59)) return null
  const zone = /UTC|GMT/i.test(raw) ? '+00:00' : '+08:00'
  return {
    day: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    instant: hour == null ? null : `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00${zone}`,
  }
}

function extractDates(value, contextYear) {
  const pattern = /20\d{2}[-/]\d{1,2}[-/]\d{1,2}(?:[T\s]+\d{1,2}[:：]\d{2})?|(?:20\d{2}\s*年)?\d{1,2}\s*月\s*\d{1,2}\s*日?(?:[T\s]*\d{1,2}[:：]\d{2}(?:\s*(?:UTC|GMT|北京时间))?)?/g
  return [...value.matchAll(pattern)].map((match) => ({ raw: match[0], index: match.index, ...dateValues(match[0], contextYear) })).filter((entry) => entry.day)
}

function groupsIn(value) {
  const groups = []
  for (const rule of GROUP_RULES) {
    rule.pattern.lastIndex = 0
    if (rule.pattern.test(value)) groups.push({ key: rule.key, label: rule.label })
  }
  return groups
}

function splitGroupSegments(value, contextYear) {
  const pattern = /(?:硕士研究生|博士研究生|研究生|硕士生|博士生|在华留学生|海外留学生|留学生|本科生|本科|高职高专|专科生|高职|专科)(?:\s*组)?/g
  const markers = [...value.matchAll(pattern)].filter((match, index, all) => !index || match.index >= all[index - 1].index + all[index - 1][0].length)
  const dates = extractDates(value, contextYear).length
  const deadlines = value.match(/截止|截至/g)?.length || 0
  if (markers.length < 2 || dates < markers.length || deadlines < markers.length) return [value]
  return markers.map((match, index) => value.slice(match.index, markers[index + 1]?.index).trim()).filter(Boolean)
}

function groupPhrase(value) {
  const patterns = [
    /(?:硕士研究生|博士研究生|研究生|硕士生|博士生)(?:\s*(?:及|和|与)\s*(?:在华|海外)?留学生)?(?:\s*组)?/,
    /(?:在华|海外)?留学生(?:\s*组)?/,
    /(?:本科生|本科)(?:\s*(?:及|和|与)\s*(?:高职高专|专科生|高职|专科))?(?:\s*组)?/,
    /(?:高职高专|专科生|高职|专科)(?:\s*组)?/,
  ]
  return value.match(patterns.find((pattern) => pattern.test(value)) || /$^/)?.[0] || ''
}

function deadlineKind(value) {
  if (/(?:提交|作品|材料)/.test(value) && /(?:截止|截至|结束|至|到|—|~)/.test(value)) return 'delivery'
  if (/(?:报名|注册)/.test(value) && /(?:截止|截至|结束|至|到|—|~|报名时间|报名期|报名日期)/.test(value)) return 'registration'
  return ''
}

function scopeFor(value, track) {
  if (/多赛区|各赛区.*分别/.test(value) && !groupsIn(value).length) return 'ambiguous'
  if (/校内|校赛|校级/.test(value)) return 'school'
  if (track) return 'track'
  return 'national'
}

function parseGeneric(input, parser = 'generic') {
  const body = plainText(input.body || input.text || input.officialRegistration?.body || input.item?.officialRegistration?.body || '')
  const title = plainText(input.title || input.item?.title || '')
  if (!body) return []
  const expectedEdition = text(input.currentEdition || input.item?.edition || input.item?.officialRegistration?.edition || '')
  const edition = detectEdition(title, input.edition, body)
  if (!editionMatches(edition, expectedEdition)) return []
  const contextYear = editionParts(edition).year
  const track = text(input.track || input.item?.track || '')
  const observations = []
  const generic = new Map()
  let heading = ''
  let trackHeading = ''
  let activeTrack = ''
  const lines = body.split(/\n+/).flatMap((line) => line.split(/(?<=[。；;])/).map((part) => part.trim()).filter(Boolean))
    .flatMap((line) => splitGroupSegments(line, contextYear))
  for (const line of lines) {
    const lineGroups = groupsIn(line)
    const hasDate = extractDates(line, contextYear).length > 0
    if (lineGroups.length && !hasDate && !deadlineKind(line) && line.length < 80) heading = line
    if (track && !hasDate && !deadlineKind(line) && line.length < 80 && (/[:：]$/.test(line) || /(?:赛|组|类)$/.test(line))) {
      activeTrack = line.replace(/[:：]\s*$/, '')
      trackHeading = line
    }
    if (track && activeTrack && !activeTrack.includes(track) && !line.includes(track)) continue
    let segment = line
    if (!lineGroups.length && heading) segment = `${heading.replace(/[:：]?\s*$/, '：')} ${line}`
    if (track && trackHeading && !segment.includes(track)) segment = `${trackHeading.replace(/[:：]?\s*$/, '：')} ${segment}`
    if (track && !segment.includes(track)) continue
    const kind = deadlineKind(segment)
    if (!kind) continue
    const scope = scopeFor(segment, track)
    if (scope === 'ambiguous' || scope === 'school') continue
    const dates = extractDates(segment, contextYear)
    if (!dates.length) continue
    const between = dates.length > 1 ? segment.slice(dates[0].index + dates[0].raw.length, dates[1].index) : ''
    const range = dates.length > 1 && /^(?:\s*(?:至|到|—|~|-)\s*)/.test(between)
    const end = range ? dates[1] : dates.find((entry) => entry.index > Math.max(segment.indexOf('截止'), segment.indexOf('截至'))) || dates[dates.length - 1]
    const open = range ? dates[0] : null
    const groups = groupsIn(segment)
    const phrase = groupPhrase(segment)
    const candidates = groups.length
      ? groups.map((group) => ({ ...group, label: track ? `${track}${phrase ? ` · ${phrase}` : ''}` : phrase || group.label }))
      : [{ key: '', label: track || '全部', phrase: '' }]
    for (const group of candidates) {
      const item = {
        event: text(input.event || input.item?.id || input.id || ''),
        kind: group.key ? `${kind}-${group.key}` : kind,
        edition,
        label: group.label,
        scope,
        day: end.day,
        instant: end.instant,
        open: open?.day || null,
        openInstant: open?.instant || null,
        url: text(input.url || input.officialRegistration?.url || input.officialRegistration?.source?.url || input.officialUrl || input.item?.officialRegistration?.url || input.item?.officialRegistration?.source?.url || input.item?.officialUrl || ''),
        evidence: segment.slice(0, 500),
        confirmed: true,
        verified: input.checkedAt || new Date().toISOString(),
        parser,
      }
      if (!group.key) {
        const previous = generic.get(kind)
        if (previous && previous.day !== item.day) { generic.set(kind, null); continue }
        generic.set(kind, item)
      }
      observations.push(item)
    }
  }
  return observations.filter((item, index, all) => all.findIndex((candidate) => candidate.kind === item.kind && candidate.label === item.label && candidate.day === item.day) === index)
    .filter((item) => {
      const base = kindBase(item.kind)
      if (!generic.has(base)) return true
      const genericFact = generic.get(base)
      if (item.kind !== base) return genericFact !== null
      return genericFact === item
    })
}

function kindBase(kind) { return kind.split('-')[0] }

export function parseInnovationNotice(input) {
  return parseGeneric(input, 'innovation')
}

export function parseMarketSurveyNotice(input) {
  return parseGeneric(input, 'market-survey')
}

export function parseLanqiaoNotice(input) {
  return parseGeneric(input, 'lanqiao')
}

export function parseOfficialAnnouncement(input) {
  const title = `${text(input.title)} ${text(input.item?.title)}`
  if (/蓝桥杯/.test(title)) return parseLanqiaoNotice(input)
  if (/市场调查|市调/.test(title)) return parseMarketSurveyNotice(input)
  if (/创新大赛|互联网\+/.test(title)) return parseInnovationNotice(input)
  return parseGeneric(input)
}

function publicObservation(row, now = Date.now()) {
  if (!row) return null
  const recent = row.source_status === 'online' && row.last_success && now - new Date(row.last_success).getTime() <= CONFIRM_WINDOW_MS
  const confirmed = Boolean(row.confirmed && recent)
  return {
    id: row.id,
    event: row.event,
    kind: row.kind,
    edition: row.edition,
    label: row.label,
    scope: row.scope,
    day: row.day,
    instant: row.instant,
    open: row.open_day,
    openInstant: row.open_instant,
    url: row.url,
    evidence: row.evidence,
    confirmed,
    status: confirmed ? 'confirmed' : 'stale',
    verified: row.verified,
    previous: row.previous_id || null,
    sourceHealth: row.source_status || 'unknown',
  }
}

export function deadlinesForEvent(store, eventId, now = Date.now()) {
  const rows = store.all(`SELECT o.*,s.status AS source_status,s.last_success FROM official_observation o
    LEFT JOIN official_source s ON s.url=o.url WHERE o.event=? AND o.current=1 ORDER BY o.kind,o.label`, eventId)
  return rows.map((row) => publicObservation(row, now)).filter(Boolean)
}

export function eventDeadline(store, eventId, now = Date.now()) {
  const current = deadlinesForEvent(store, eventId, now)
  const previous = current.length ? store.all(`SELECT o.*,s.status AS source_status,s.last_success FROM official_observation o
    LEFT JOIN official_source s ON s.url=o.url WHERE o.event=? AND o.id IN (SELECT previous_id FROM official_observation WHERE event=? AND current=1 AND previous_id IS NOT NULL)
    ORDER BY o.id DESC`, eventId, eventId).map((row) => publicObservation(row, now)) : []
  return { current, previous, verified: current.some((item) => item.confirmed) }
}

export function competitionEventView(store, item, now = Date.now()) {
  const deadline = eventDeadline(store, item.id, now)
  const registration = deadline.current.filter((entry) => kindBase(entry.kind) === 'registration' && entry.confirmed)
  const delivery = deadline.current.filter((entry) => kindBase(entry.kind) === 'delivery' && entry.confirmed)
  const genericRegistration = registration.find((entry) => entry.kind === 'registration')
  const genericDelivery = delivery.find((entry) => entry.kind === 'delivery')
  return {
    id: item.id,
    name: item.shortTitle || item.title,
    title: item.title,
    category: item.category,
    group: item.level || item.group || '',
    url: item.officialUrl,
    registrationStart: genericRegistration?.open || item.registrationStart || null,
    registrationEnd: genericRegistration?.day || item.registrationEnd || null,
    submissionEnd: genericDelivery?.day || item.submissionEnd || null,
    verified: deadline.verified,
    source: genericRegistration?.url || genericDelivery?.url || item.officialRegistration?.source?.url || item.officialUrl || null,
    deadlines: deadline.current,
    previousDeadlines: deadline.previous,
  }
}

function isPrivateAddress(address) {
  const value = address.toLowerCase().replace(/^\[|\]$/g, '')
  if (value === '::1' || value === '::') return true
  if (value.includes(':')) {
    if (/^(?:fc|fd|fe[89ab])/.test(value) || /^ff/.test(value)) return true
    const mapped = value.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/)
    return mapped ? isPrivateAddress(mapped[1]) : false
  }
  const parts = value.split('.').map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true
  return parts[0] === 0 || parts[0] === 10 || parts[0] === 127 || parts[0] >= 224
    || (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127)
    || (parts[0] === 169 && parts[1] === 254)
    || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
    || (parts[0] === 192 && (parts[1] === 168 || parts[1] === 0 || parts[1] === 0 && parts[2] === 0))
    || (parts[0] === 198 && (parts[1] === 18 || parts[1] === 19))
}

async function publicUrl(value, lookupImpl = lookup) {
  const url = new URL(text(value))
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('官方来源必须是无凭据的 HTTP(S) 地址。')
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal')) throw new Error('官方来源不能指向本机或内网地址。')
  if (url.port && !((url.protocol === 'http:' && url.port === '80') || (url.protocol === 'https:' && url.port === '443'))) throw new Error('官方来源不能包含非标准端口。')
  if ((/^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname) || hostname.includes(':')) && isPrivateAddress(hostname)) throw new Error('官方来源不能指向本机或内网地址。')
  if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname) && !hostname.includes(':')) {
    const addresses = await lookupImpl(hostname, { all: true })
    if (!addresses.length || addresses.some((entry) => isPrivateAddress(entry.address))) throw new Error('官方来源解析到了内网地址。')
  }
  url.hash = ''
  return url
}

function robotsRules(value) {
  const groups = []
  let current = null
  for (const raw of text(value).split(/\n+/)) {
    const line = raw.replace(/#.*$/, '').trim()
    const match = line.match(/^(User-agent|Allow|Disallow)\s*:\s*(.*)$/i)
    if (!match) continue
    const key = match[1].toLowerCase()
    if (key === 'user-agent') {
      if (current && current.agents.some((agent) => agent === '*')) groups.push(current)
      current ||= { agents: [], rules: [] }
      current.agents.push(match[2].trim().toLowerCase())
    } else if (current && match[2]) current.rules.push({ allow: key === 'allow', path: match[2] })
  }
  if (current?.agents.includes('*')) groups.push(current)
  return groups.find((group) => group.agents.includes('*'))?.rules || []
}

function robotsAllowed(pathname, rules) {
  const matched = rules.filter((rule) => pathname.startsWith(rule.path)).sort((left, right) => right.path.length - left.path.length)
  return matched[0]?.allow !== false
}

async function readLimited(response, limit) {
  const length = Number(response.headers.get('content-length') || 0)
  if (length > limit) throw new Error(`官方来源超过 ${limit / 1024} KiB 限制。`)
  const reader = response.body?.getReader()
  if (!reader) return Buffer.alloc(0)
  const chunks = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > limit) throw new Error(`官方来源超过 ${limit / 1024} KiB 限制。`)
    chunks.push(Buffer.from(value))
  }
  return Buffer.concat(chunks)
}

export class SolisOfficialService {
  constructor(store, { catalog = [], fetchImpl = fetch, now = () => new Date(), lookupImpl = lookup } = {}) {
    this.store = store
    this.catalog = new Map(catalog.map((item) => [item.id, item]))
    this.fetchImpl = fetchImpl
    this.now = now
    this.lookupImpl = lookupImpl
    this.robotsCache = new Map()
  }

  seed() {
    for (const item of this.catalog.values()) {
      const record = item.officialRegistration
      if (!record || typeof record !== 'object' || !record.body || !(record.url || record.source?.url || item.officialUrl)) continue
      try { this.recordAnnouncement(item, record) } catch (error) { console.error('[official] 目录公告导入失败', item.id, error) }
    }
  }

  recordSource(url, values) {
    this.store.run(`INSERT INTO official_source(url,title,status,http_status,final_url,etag,last_modified,content_hash,body,last_checked,last_success,error,updated)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(url) DO UPDATE SET title=excluded.title,status=excluded.status,http_status=excluded.http_status,final_url=excluded.final_url,
      etag=excluded.etag,last_modified=excluded.last_modified,content_hash=excluded.content_hash,body=excluded.body,last_checked=excluded.last_checked,
      last_success=excluded.last_success,error=excluded.error,updated=excluded.updated`,
    url, values.title || '', values.status, values.httpStatus ?? null, values.finalUrl || url, values.etag || null,
    values.lastModified || null, values.contentHash || null, values.body || '', values.lastChecked, values.lastSuccess || null,
    values.error || null, nowSeconds())
  }

  recordAnnouncement(item, input) {
    const url = text(input.url || input.source?.url || item.officialUrl)
    if (!url) throw new Error('赛事没有可核验的官方公告地址。')
    const checkedAt = text(input.checkedAt || this.now().toISOString())
    const body = plainText(input.body || input.text || '')
    if (!body) throw new Error('官方公告没有可读取正文。')
    const observations = parseOfficialAnnouncement({ ...input, item, event: item.id, url, checkedAt })
    const contentHash = createHash('sha256').update(body).digest('hex')
    this.recordSource(url, { title: input.title || item.title, status: 'online', httpStatus: input.httpStatus ?? 200, finalUrl: input.finalUrl || url, etag: input.etag, lastModified: input.lastModified, contentHash, body, lastChecked: checkedAt, lastSuccess: checkedAt })
    if (!observations.length) {
      const current = this.store.all('SELECT * FROM official_observation WHERE event=? AND current=1', item.id)
      const deadlineNotice = /(?:报名|注册|提交)/.test(body) && /(?:截止|截至|日期|时间)/.test(body)
      if (current.length && deadlineNotice) {
        this.store.run('UPDATE official_observation SET current=0,previous_id=NULL,updated=? WHERE event=? AND current=1', nowSeconds(), item.id)
      }
      return { observations: [], source: this.store.get('SELECT * FROM official_source WHERE url=?', url) }
    }
    this.store.transaction(() => {
      let current = this.store.all('SELECT * FROM official_observation WHERE event=? AND current=1', item.id)
      const editions = new Set(current.map((row) => row.edition).filter(Boolean))
      if (editions.size && [...editions].some((edition) => !editionMatches(observations[0].edition, edition))) {
        this.store.run('UPDATE official_observation SET current=0,previous_id=NULL,updated=? WHERE event=? AND current=1', nowSeconds(), item.id)
        current = []
      }
      const retained = new Set()
      for (const observation of observations) {
        const previous = current.find((row) => row.kind === observation.kind && row.label === observation.label && row.scope === observation.scope)
        if (previous && previous.day === observation.day && previous.instant === observation.instant && previous.open_day === (observation.open || null) && previous.url === observation.url) {
          this.store.run('UPDATE official_observation SET evidence=?,confirmed=1,verified=?,updated=? WHERE id=?', observation.evidence, checkedAt, nowSeconds(), previous.id)
          retained.add(previous.id)
          continue
        }
        if (previous) this.store.run('UPDATE official_observation SET current=0,updated=? WHERE id=?', nowSeconds(), previous.id)
        const inserted = this.store.run(`INSERT INTO official_observation(event,kind,edition,label,scope,day,instant,open_day,open_instant,url,evidence,confirmed,verified,previous_id,current,created,updated)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`,
        observation.event, observation.kind, observation.edition, observation.label, observation.scope, observation.day, observation.instant,
        observation.open || null, observation.openInstant || null, observation.url, observation.evidence, 1, checkedAt,
        previous?.id || null, nowSeconds(), nowSeconds())
        const id = Number(inserted.lastInsertRowid)
        retained.add(id)
      }
      for (const row of current) if (!retained.has(row.id)) this.store.run('UPDATE official_observation SET current=0,updated=? WHERE id=?', nowSeconds(), row.id)
    })
    return { observations, source: this.store.get('SELECT * FROM official_source WHERE url=?', url) }
  }

  recordFailure(item, url, error) {
    const checkedAt = this.now().toISOString()
    const previous = this.store.get('SELECT * FROM official_source WHERE url=?', url)
    this.recordSource(url, { title: previous?.title || item.title, status: 'unreachable', lastChecked: checkedAt, body: previous?.body || '', contentHash: previous?.contentHash || null, finalUrl: previous?.finalUrl || url, error: String(error?.message || error) })
  }

  async verify(eventId) {
    const item = this.catalog.get(eventId)
    if (!item) throw new Error('赛事不存在。')
    const registration = item.officialRegistration || {}
    const initial = text(registration.source?.url || registration.url || item.officialUrl)
    if (!initial) throw new Error('目录没有提供可核验的官方来源。')
    let url = await publicUrl(initial, this.lookupImpl)
    const source = this.store.get('SELECT * FROM official_source WHERE url=?', initial)
    try {
      for (let redirects = 0; redirects <= 4; redirects++) {
        const origin = url.origin
        let rules = this.robotsCache.get(origin)
        if (!rules) {
          rules = []
          try {
            const response = await this.fetchImpl(new URL('/robots.txt', origin), { redirect: 'error', signal: AbortSignal.timeout(5000) })
            if (response.ok) rules = robotsRules((await readLimited(response, 100_000)).toString('utf8'))
          } catch { rules = [] }
          this.robotsCache.set(origin, rules)
        }
        if (!robotsAllowed(url.pathname, rules)) throw new Error('官方站点的 robots.txt 不允许采集此路径。')
        const response = await this.fetchImpl(url, {
          redirect: 'manual', signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
          headers: { 'user-agent': 'SOLIS-Official-Verifier/1.0', accept: 'text/html,application/pdf,application/xhtml+xml', ...(source?.etag ? { 'if-none-match': source.etag } : {}), ...(source?.last_modified ? { 'if-modified-since': source.last_modified } : {}) },
        })
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          if (redirects === 4) throw new Error('官方来源跳转次数过多。')
          url = await publicUrl(new URL(response.headers.get('location') || '', url), this.lookupImpl)
          continue
        }
        if (response.status === 304 && source?.body) {
          const checkedAt = this.now().toISOString()
          this.recordSource(initial, { title: source.title, status: 'online', httpStatus: 200, finalUrl: url.href, etag: response.headers.get('etag') || source.etag, lastModified: response.headers.get('last-modified') || source.last_modified, contentHash: source.content_hash, body: Buffer.from(source.body), lastChecked: checkedAt, lastSuccess: checkedAt })
          this.store.run('UPDATE official_observation SET verified=? WHERE event=? AND current=1', checkedAt, item.id)
          return { event: item.id, observations: deadlinesForEvent(this.store, item.id), unchanged: true }
        }
        if (!response.ok) throw new Error(`官方来源返回 HTTP ${response.status}。`)
        const bytes = await readLimited(response, MAX_SOURCE_BYTES)
        const contentType = response.headers.get('content-type') || ''
        let body
        let title = item.title
        if (contentType.includes('pdf') || /\.pdf$/i.test(url.pathname)) {
          const name = /\.pdf$/i.test(url.pathname) ? url.pathname.split('/').pop() : 'official.pdf'
          body = (await extractAttachment({ name, base64: bytes.toString('base64') })).text
        } else {
          const html = bytes.toString('utf8')
          title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || item.title
          body = plainText(html)
        }
        const result = this.recordAnnouncement(item, { title, body, url: initial, finalUrl: url.href, httpStatus: response.status, etag: response.headers.get('etag') || undefined, lastModified: response.headers.get('last-modified') || undefined, checkedAt: this.now().toISOString() })
        return { event: item.id, observations: result.observations, unchanged: false }
      }
      throw new Error('官方来源跳转次数过多。')
    } catch (error) {
      this.recordFailure(item, initial, error)
      throw error
    }
  }
}

function contentSegments(value) {
  return text(value).replace(/\r/g, '').split(/\n+|(?<=[。；;])/).map((segment) => segment.trim()).filter(Boolean)
}

function formatExpected(observation) {
  if (!observation.instant) return observation.day.replace(/-/g, '年').replace(/年(\d{2})$/, '月$1') + '日'
  const match = observation.instant.match(/T(\d{2}:\d{2})/)
  return `${observation.day.replace(/-/g, '年').replace(/年(\d{2})$/, '月$1')}日${match?.[1] || ''}`
}

function groupMatches(segment, observation) {
  const key = observation.kind.split('-')[1]
  const rule = GROUP_RULES.find((candidate) => candidate.key === key)
  if (!rule) return false
  rule.pattern.lastIndex = 0
  return rule.pattern.test(segment) || segment.includes(observation.label)
}

function findDeadlineConflicts(value, facts) {
  const conflicts = []
  for (const segment of contentSegments(value)) {
    if (/上一届|上届|去年|历史|此前/.test(segment)) continue
    for (const fact of facts) {
      if (!fact.confirmed || !groupMatches(segment, fact)) continue
      const dates = extractDates(segment, fact.day.slice(0, 4))
      const stated = dates[dates.length - 1]
      if (!stated || stated.day === fact.day) continue
      const swapped = facts.some((other) => other.event === fact.event && kindBase(other.kind) === kindBase(fact.kind) && other.label !== fact.label && other.day === stated.day)
      if (kindBase(fact.kind) !== deadlineKind(segment) && !/(?:截止|截至)/.test(segment) && !swapped) continue
      conflicts.push({ fact, segment, wrong: stated })
    }
  }
  return conflicts
}

export function freezeDeadlineFacts(runtime, run, events) {
  const frozen = []
  for (const event of events) {
    const facts = (event.deadlines || []).filter((entry) => entry.confirmed)
    if (!facts.length) continue
    const url = facts[0].url || event.url
    const excerpt = facts.map((fact) => `${fact.label}：${fact.day}${fact.instant ? ` ${fact.instant}` : ''}\n${fact.evidence}`).join('\n\n').slice(0, 12000)
    const locator = `official:${event.id}:${url}`
    const existing = runtime.store.get('SELECT * FROM source WHERE owner=? AND chat=? AND kind=? AND locator=?', run.owner, run.chat, 'official', locator)
    let sourceId = existing?.id
    if (!sourceId) {
      const inserted = runtime.store.run('INSERT INTO source(owner,chat,kind,name,url,excerpt,locator,created) VALUES (?,?,?,?,?,?,?,?)', run.owner, run.chat, 'official', `${event.name} 官方日期`, url, excerpt, locator, nowSeconds())
      sourceId = Number(inserted.lastInsertRowid)
    } else runtime.store.run('UPDATE source SET excerpt=?,url=? WHERE id=?', excerpt, url, sourceId)
    runtime.store.run('INSERT OR IGNORE INTO source_read(run,source,created) VALUES (?,?,?)', run.id, sourceId, nowSeconds())
    for (const fact of facts) {
      runtime.store.run(`INSERT INTO deadline_fact(run,observation,event,kind,label,payload,source,created) VALUES (?,?,?,?,?,?,?,?)
        ON CONFLICT(run,observation) DO UPDATE SET payload=excluded.payload,source=excluded.source`,
      run.id, fact.id, event.id, fact.kind, fact.label, JSON.stringify({ ...fact, eventName: event.name }), sourceId, nowSeconds())
      frozen.push(fact)
    }
  }
  return frozen
}

export function deadlineFactsForRun(store, runId) {
  return store.all('SELECT payload FROM deadline_fact WHERE run=? ORDER BY id', runId).map((row) => JSON.parse(row.payload))
}

export function validateDeadlineContent(store, runId, content) {
  const conflicts = findDeadlineConflicts(content, deadlineFactsForRun(store, runId))
  if (!conflicts.length) return
  const first = conflicts[0]
  throw new Error(`官方日期冲突：${first.fact.label}应为 ${first.fact.day}${first.fact.instant ? ` ${first.fact.instant}` : ''}。已拒绝写入，请按官方分组事实重写。来源：${first.fact.url}`)
}

export function correctDeadlineReply(store, runId, reply) {
  const facts = deadlineFactsForRun(store, runId)
  let corrected = text(reply)
  const changes = []
  for (let pass = 0; pass < 2; pass++) {
    const conflicts = findDeadlineConflicts(corrected, facts)
    if (!conflicts.length) break
    for (const conflict of conflicts) {
      corrected = corrected.replace(conflict.segment, conflict.segment.replace(conflict.wrong.raw, formatExpected(conflict.fact)))
      changes.push({ label: conflict.fact.label, from: conflict.wrong.day, to: conflict.fact.day })
    }
  }
  return { reply: corrected, changes }
}
