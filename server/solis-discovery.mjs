/**
 * Dependency-free SOLIS discovery ingestion.
 *
 * All decision helpers are synchronous and deterministic. Only fetchDiscoveryFeed,
 * collectDiscoveryPages and scanDiscoveryChannel perform I/O, and each accepts an
 * injected transport/sleeper so callers and tests never need a real network.
 */

export const DISCOVERY_PLATFORMS = Object.freeze(['wechat', 'x', 'douyin', 'school', 'rss'])
export const DISCOVERY_CATEGORIES = Object.freeze([
  '黑客松',
  '数学与建模',
  '计算机与人工智能',
  '创新创业',
  '艺术与设计',
  '工程与科技',
  '商业与社会科学',
  '自然科学',
  '综合竞赛',
])

const PLATFORM_ALIASES = Object.freeze({
  wechat: 'wechat', weixin: 'wechat', 'campus-wechat': 'wechat',
  x: 'x', twitter: 'x',
  douyin: 'douyin',
  school: 'school', campus: 'school', organizer: 'school', official: 'school',
  rss: 'rss', index: 'rss',
})
const TRACKING_PARAMS = new Set(['spm', 'from', 'share', 'from_singlemessage', 'isappinstalled'])
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
const DEFAULT_RETRY_DELAY_MS = 1000
const DEFAULT_MAX_RETRY_DELAY_MS = Number.POSITIVE_INFINITY

const CATEGORY_RULES = [
  ['黑客松', 0, ['黑客松', 'hackathon', 'hack day', '编程马拉松', '创客马拉松']],
  ['数学与建模', 0, ['数学建模', '数模', '数学', '建模', '运筹', '优化', '图论', '代数', '几何', '概率', '统计', '微分方程']],
  ['计算机与人工智能', 0, ['人工智能', '计算机', '机器学习', '深度学习', '神经网络', '自然语言处理', '数据科学', '大数据', '算法', '程序设计', '编程', '软件', '网络安全', '生成式ai', '大模型', 'llm']],
  ['工程与科技', 0, ['嵌入式芯片', '嵌入式', '芯片', '工程', '机械', '电子', '电路', '自动化', '土木', '材料', '化工', '通信', '智能制造', '车辆', '航空航天', '光电', '仪器', '物联网']],
  ['商业与社会科学', 0, ['能源经济', '经济', '商业', '金融', '会计', '营销', '贸易', '工商管理', '管理', '法律', '社会学', '心理学', '公共管理', '新闻传播', '人力资源', '电子商务', '物流', '旅游管理']],
  ['自然科学', 0, ['生命科学', '生物', '医学', '化学', '物理', '地球科学', '天文', '环境科学', '生态', '海洋', '地质', '农学', '食品科学']],
  ['艺术与设计', 0, ['艺术', '设计', '美术', '音乐', '摄影', '舞蹈', '动画', '影视', '广告', '视觉传达', '工业设计', '服装', '建筑设计']],
  ['创新创业', 1, ['创新创业', '创业', '创新', '创意', '众创', '创客', '商业计划', '挑战杯']],
]

const TOPIC_PATTERN = /(?:比赛|竞赛|大赛|赛事|挑战赛|杯赛|联赛|评选|选拔赛|征集|创意赛|hackathon|contest|competition|challenge|awards?)/i
const INTENT_PATTERN = /(?:报名|登记|注册|参赛|招募|征集|选拔|申请|register|registration|apply|application|call\s+for\s+(?:entries|applications)|open\s+(?:for|to))/i
const REGISTRATION_PATTERN = /(?:报名|注册|申请|registration|application|register|apply)/i
const ENDED_PATTERN = /(?:报名(?:通道|工作)?(?:已经|已|现已|正式|提前)?(?:结束|截止(?!\s*(?:\d|时间|日期|于|为|至|到|通知|：|:))|关闭|停止)|(?:参赛|比赛|赛事)(?:已经|已|现已|正式)?(?:结束|收官)|圆满落幕|获奖名单|获奖公示|比赛结果公示|赛事结果公示)/i

/** @param {unknown} value */
function text(value) {
  return value == null ? '' : String(value)
}

/** @param {unknown} value */
function optionalText(value) {
  const result = text(value).trim()
  return result || null
}

/** @param {Date|string|number|(() => Date|string|number)} [input] */
function resolveNow(input) {
  const value = typeof input === 'function' ? input() : input ?? new Date()
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) throw new TypeError('now 必须是有效日期')
  return date
}

/** @param {Date} date */
function iso(date) {
  return date.toISOString()
}

function decodeEntities(value) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…' }
  return text(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(x[\da-f]+|\d+);/gi, (_, code) => {
      const number = code[0].toLowerCase() === 'x' ? Number.parseInt(code.slice(1), 16) : Number.parseInt(code, 10)
      return number >= 0 && number <= 0x10ffff ? String.fromCodePoint(number) : ''
    })
    .replace(/&([a-z]+);/gi, (whole, name) => named[name.toLowerCase()] ?? whole)
}

/** Keeps paragraph/table order while removing markup. */
function plainText(value) {
  return decodeEntities(text(value))
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<\/(p|div|section|article|li|h[1-6]|tr|table|blockquote)>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/[\t\f\v ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/(?:\s*\|\s*){2,}/g, ' | ')
    .trim()
}

/** @param {string} value */
function normalizedPlatform(value) {
  const key = text(value).trim().toLowerCase()
  const platform = PLATFORM_ALIASES[key]
  if (!platform) throw new TypeError(`不支持的发现平台: ${value || '(empty)'}`)
  return platform
}

/** @param {string} hostname */
function hostMatches(hostname, domain) {
  return hostname === domain || hostname.endsWith(`.${domain}`)
}

function isPublicHostname(hostname) {
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal')) return false
  if (hostname.includes(':')) return false
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname)) return false
  return true
}

/**
 * @param {string} rawUrl
 * @param {string} platform
 * @param {{ trustedHosts?: string[] }} [options]
 */
function validateDiscoveryUrl(rawUrl, platform, options = {}) {
  let url
  try { url = new URL(text(rawUrl).trim()) } catch { throw new TypeError('发现链接必须是完整 URL') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new TypeError('发现链接必须是无凭据的 HTTP(S) URL')
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!isPublicHostname(hostname)) throw new TypeError('发现链接不能指向本机或内网地址')
  url.hostname = hostname
  if (url.port && !((url.protocol === 'http:' && url.port === '80') || (url.protocol === 'https:' && url.port === '443'))) {
    throw new TypeError('发现链接不能包含非标准端口')
  }

  const path = decodeURIComponent(url.pathname)
  const trustedHosts = (options.trustedHosts || []).map((host) => text(host).trim().toLowerCase()).filter(Boolean)
  if (platform === 'wechat') {
    if (!hostMatches(hostname, 'mp.weixin.qq.com')) throw new TypeError('微信链接必须来自 mp.weixin.qq.com')
    if (!(/^\/s\/[^/?#]{2,}\/?$/i.test(path) || /^\/s\/?$/i.test(path) && url.searchParams.has('__biz'))) {
      throw new TypeError('微信链接必须是文章 /s/ 路径')
    }
  } else if (platform === 'x') {
    if (!hostMatches(hostname, 'x.com') && !hostMatches(hostname, 'twitter.com')) throw new TypeError('X 链接必须来自 x.com 或 twitter.com')
    if (!/^\/(?:i\/|[^/]+\/)?status\/\d{5,32}\/?$/i.test(path)) throw new TypeError('X 链接必须是合法 status 路径')
  } else if (platform === 'douyin') {
    if (!hostMatches(hostname, 'douyin.com') && !hostMatches(hostname, 'iesdouyin.com')) throw new TypeError('抖音链接必须来自 douyin.com 或 iesdouyin.com')
    if (!(/^\/(?:video|share\/video)\/\d{5,32}\/?$/i.test(path) || /^\/[A-Za-z0-9_-]{5,32}\/?$/i.test(path) && hostname === 'v.douyin.com')) {
      throw new TypeError('抖音链接必须是视频页路径')
    }
  } else if (platform === 'school') {
    const trusted = trustedHosts.some((domain) => hostMatches(hostname, domain))
    if (!trusted && !hostMatches(hostname, 'edu.cn') && !hostMatches(hostname, 'edu')) throw new TypeError('高校链接必须来自可信 .edu/.edu.cn 主机')
    const articlePath = /(?:^|\/)(?:info|news|articles?|notices?|announcements?|tzgg|tongzhi|xwzx|jstz|read|show|detail|content)(?:[._/-]|$)/i.test(path)
      || /\/\d{2,}(?:\/|\.(?:html?|shtml)|$)/i.test(path)
      || /\.(?:html?|shtml|pdf)$/i.test(path) && path.split('/').length >= 3
    if (!articlePath || /^\/(?:login|user|account|admin|api)(?:\/|$)/i.test(path)) throw new TypeError('高校链接必须是公开通知/文章路径')
  } else if (platform === 'rss') {
    if (!url.pathname || url.pathname === '/') throw new TypeError('RSS 线索必须包含文章或订阅路径')
  }

  for (const key of [...url.searchParams.keys()]) {
    if (/^utm_/i.test(key) || TRACKING_PARAMS.has(key.toLowerCase())) url.searchParams.delete(key)
  }
  const entries = [...url.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b))
  url.search = ''
  for (const [key, value] of entries) url.searchParams.append(key, value)
  url.hash = ''
  return url.href
}

/**
 * @param {{ title: unknown, body: unknown, url: unknown, publishedAt?: unknown, platform: unknown, source?: unknown, sourceId?: unknown, schoolScope?: unknown, discoveredAt?: unknown }} input
 */
export function normalizeDiscoveryItem(input) {
  if (!input || typeof input !== 'object') throw new TypeError('发现条目必须是对象')
  const title = plainText(input.title)
  if (!title) throw new TypeError('发现条目缺少标题')
  const platform = normalizedPlatform(input.platform)
  const url = validateDiscoveryUrl(text(input.url), platform)
  let publishedAt = null
  if (input.publishedAt != null && text(input.publishedAt).trim()) {
    const date = new Date(input.publishedAt)
    if (Number.isNaN(date.getTime())) throw new TypeError('发布时间格式无效')
    publishedAt = iso(date)
  }
  let discoveredAt = null
  if (input.discoveredAt != null && text(input.discoveredAt).trim()) {
    const date = new Date(input.discoveredAt)
    if (Number.isNaN(date.getTime())) throw new TypeError('发现时间格式无效')
    discoveredAt = iso(date)
  }
  return {
    title,
    body: plainText(input.body),
    url,
    publishedAt,
    platform,
    ...(optionalText(input.source) ? { source: text(input.source).trim() } : {}),
    ...(optionalText(input.sourceId) ? { sourceId: text(input.sourceId).trim() } : {}),
    ...(optionalText(input.schoolScope) ? { schoolScope: text(input.schoolScope).trim() } : {}),
    ...(discoveredAt ? { discoveredAt } : {}),
  }
}

/** @param {string} rawUrl @param {string} platform */
export function normalizeDiscoveryUrl(rawUrl, platform) {
  return validateDiscoveryUrl(rawUrl, normalizedPlatform(platform))
}

/** Specific title terms outrank body terms; weak innovation words are last. */
function scoreTerms(value, weight) {
  const normalized = text(value).toLowerCase().replace(/[_/]+/g, ' ')
  const scores = new Map(DISCOVERY_CATEGORIES.map((category) => [category, 0]))
  for (const [category, weak, terms] of CATEGORY_RULES) {
    for (const term of terms) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const expression = /^[a-z ]+$/.test(term)
        ? new RegExp(`(?<![a-z])${escaped}(?![a-z])`, 'g')
        : new RegExp(escaped, 'g')
      const matches = normalized.match(expression)
      if (matches) scores.set(category, (scores.get(category) || 0) + matches.length * (weight + term.length / 100) + (weak ? 0 : 2))
    }
  }
  return scores
}

/** @param {string} title @param {string} [body] */
export function classifyDiscoveryCategory(title, body = '') {
  const scores = scoreTerms(title, 12)
  const bodyScores = scoreTerms(body, 2)
  for (const [category, score] of bodyScores) scores.set(category, (scores.get(category) || 0) + score)
  let best = '综合竞赛'
  let bestScore = 0
  for (const category of DISCOVERY_CATEGORIES) {
    if ((scores.get(category) || 0) > bestScore) {
      best = category
      bestScore = scores.get(category) || 0
    }
  }
  return best
}

/** @param {string} value */
function sentences(value) {
  const lines = plainText(value).split(/\n+/).map((line) => line.trim()).filter(Boolean)
  const result = []
  for (const line of lines) {
    const parts = line.split(/(?<=[。！？!?；;])/).map((part) => part.trim()).filter(Boolean)
    if (parts.length > 1 || line.length > 40) result.push(...parts)
    else result.push(line)
  }
  for (let index = 0; index < result.length - 1; index++) {
    if (/^(?:参赛对象|报名对象|参赛资格|报名条件|面向对象|资格要求)[：:]?$/.test(result[index]) && result[index + 1].length < 300) {
      result[index] = `${result[index]}${result[index + 1]}`
      result[index + 1] = ''
    }
  }
  return result.filter(Boolean)
}

const STUDENT_PATTERNS = [
  [12, /全日制(?:普通)?高校(?:在校)?(?:本科生|硕士研究生|研究生|博士研究生|专科生|学生)/],
  [11, /(?:在校本科生|在校硕士|在读本科生|在读研究生)/],
  [10, /(?:本科生|研究生|硕士生|博士生|专科生|大学生|高校学生).{0,8}(?:均可|可|允许|须|限|应当).{0,5}(?:报名|参赛|申请)/],
  [10, /(?:面向|限|邀请|招募)(?:全国|全省|全市|各|全)?(?:普通)?(?:高校)?(?:全日制)?(?:在校)?(?:大学生|本科生|研究生|硕士生|博士生|专科生)/],
  [9, /(?:各|全国|全省|全市)?高校(?:全日制)?在校(?:生|学生|大学生)/],
  [8, /(?:大学|院校|高校).{0,6}(?:全日制)?在校学籍/],
  [9, /(?:大学生|本科生|研究生|高校学生).{0,8}学籍/],
  [5, /(?:学籍|仍有学籍|保留学籍)/],
  [7, /(?:college|university)\s+(?:students?|undergraduates?|graduates?)/i],
  [7, /(?:currently\s+)?enrolled\s+(?:college\s+|university\s+)?students?/i],
]

function studentScore(value) {
  let score = 0
  for (const [weight, pattern] of STUDENT_PATTERNS) if (pattern.test(value)) score = Math.max(score, weight)
  if (/(?:本校|我校|校内|年级|本科生|研究生|全日制)/.test(value)) score += 2
  return score
}

function nonStudentReason(value) {
  const patterns = [
    /(?:仅限|只限|仅面向|只面向|只招收|仅招收)(?:中|小)学(?:生)?/,
    /(?:仅限|只限|仅面向|只面向)(?:初中|高中|青少年)(?:生)?/,
    /(?:年龄|年纪).{0,6}(?:未满|不满|不超过|以下)18\s*(?:周岁|岁)/,
    /(?:不|非|未)(?:接受|面向|允许|招收).{0,8}(?:大学生|本科生|研究生|高校学生|在校生)/,
    /(?:大学生|本科生|研究生|高校学生|在校生).{0,8}(?:不得|不可|不能|不予).{0,4}(?:报名|参赛|申请)/,
    /仅限社会人士|不面向学生|专业人士专属/,
  ]
  return patterns.some((pattern) => pattern.test(value)) ? '明确排除大学生或仅限低龄/非学生人群' : null
}

/**
 * @param {string|{ title?: string, body?: string }} titleOrItem
 * @param {string} [body]
 * @returns {{ sentence: string|null, score: number, restriction: string|null, scope: 'school'|'national'|'general', reason: string|null }}
 */
export function extractEligibility(titleOrItem, body) {
  const title = typeof titleOrItem === 'string' ? titleOrItem : text(titleOrItem?.title)
  const content = typeof titleOrItem === 'string' ? (body ?? '') : text(titleOrItem?.body)
  const all = plainText(`${title}\n${content}`)
  const rejection = nonStudentReason(all)
  if (rejection) return { sentence: null, score: 0, restriction: null, scope: 'general', reason: rejection }

  let strongest = null
  let bestScore = 0
  for (const sentence of sentences(content)) {
    const score = studentScore(sentence)
    if (score > bestScore) {
      bestScore = score
      strongest = sentence
    }
  }
  // A generic "students" statement alone is deliberately not college evidence.
  if (!strongest || bestScore < 7) {
    return { sentence: null, score: bestScore, restriction: null, scope: 'general', reason: '缺少明确的大学生/高校在校生资格依据' }
  }
  const restriction = sentences(content).find((sentence) => sentence !== strongest && /(?:学籍|毕业前|暑期前|年级|本科生.{0,5}研究生|研究生.{0,5}本科)/.test(sentence)) || null
  return {
    sentence: strongest,
    score: bestScore,
    restriction,
    scope: /(?:校内|本校|我校|校赛|学院.{0,4}选拔)/.test(strongest) ? 'school' : 'national',
    reason: null,
  }
}

const CN_NUMBERS = { 零: 0, 〇: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
function chineseNumber(value) {
  if (/^\d+$/.test(value)) return Number.parseInt(value, 10)
  if (value === '十') return 10
  const [tens, ones] = value.split('十')
  if (!tens) return 10 + (CN_NUMBERS[ones] || 0)
  return (CN_NUMBERS[tens] || 0) * 10 + (CN_NUMBERS[ones] || 0)
}

/** @param {string} title */
export function normalizeDiscoveryTitle(title) {
  let value = plainText(title)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/^(?:关于|有关)\s*(?:举办|开展|举行)?\s*/i, '')
    .replace(/[\s:：]*(?:报名通知|报名开启|报名开始|报名启动|参赛通知|赛事通知|竞赛通知|比赛通知|招募令|通知|公告|启事)$/i, '')
    .replace(/第([零〇一二三四五六七八九十百\d]+)届/g, (_, number) => `第${chineseNumber(number)}届`)
    .replace(/[\s\p{P}\p{S}]+/gu, '')
  return value || plainText(title).normalize('NFKC').toLowerCase().replace(/\s+/g, '')
}

function displayCompetitionTitle(title) {
  return plainText(title)
    .replace(/^(?:关于|有关)\s*(?:举办|开展|举行)?\s*/i, '')
    .replace(/[\s:：]*(?:报名通知|报名开启|报名开始|报名启动|参赛通知|赛事通知|竞赛通知|比赛通知|招募令|通知|公告|启事)$/i, '')
    .trim()
}

/** @param {string} title */
function editionOf(title) {
  const normalized = plainText(title).normalize('NFKC')
  return normalized.match(/第[零〇一二三四五六七八九十百\d]+届|20\d{2}(?:\s*[-—~至]\s*20\d{2})?\s*(?:年|学年|届|赛季)/)?.[0]?.replace(/\s+/g, '') || null
}

/** @param {{ title?: string, body?: string, url?: string, platform?: string, schoolScope?: string }} item */
function schoolScopeOf(item) {
  if (optionalText(item.schoolScope)) return text(item.schoolScope).trim()
  const title = plainText(item.title)
  const body = plainText(item.body).slice(0, 700)
  const named = `${title}\n${body}`.match(/[\u4e00-\u9fa5A-Za-z0-9（）()·-]{2,30}(?:大学(?!生)|学院|学校|职业技术学院)/)?.[0]
  if (named && !/^(?:大学|学院|学校|高校|本次比赛|参赛选手)/.test(named)) return named.replace(/^(?:关于|我校|本校)/, '')
  if (/(?:校内|校赛|学院.{0,4}选拔)/.test(`${title}\n${body}`)) return '校内'
  try {
    const hostname = new URL(text(item.url)).hostname.replace(/^www\./, '')
    if (item.platform === 'school' && hostname.endsWith('.edu.cn')) return hostname.split('.')[0]
  } catch { /* URL validation reports this elsewhere. */ }
  return '全国'
}

const MONTHS = Object.freeze({ jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12 })
const MONTH_PATTERN = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?'
const DATE_PATTERN = new RegExp([
  '(?<year>\\d{4})\\s*(?:年|[./-])\\s*(?<month>\\d{1,2})\\s*(?:月|[./-])\\s*(?<day>\\d{1,2})\\s*日?',
  '(?<monthOnly>\\d{1,2})\\s*(?:月|[./-])\\s*(?<dayOnly>\\d{1,2})\\s*日?',
  `(?<monthName>${MONTH_PATTERN})\\s+(?<dayName>\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(?<yearName>\\d{4}))?`,
  '(?<dayFirstName>\\d{1,2})(?:st|nd|rd|th)?\\s+(?<monthFirstName>' + MONTH_PATTERN + ')(?:,?\\s+(?<yearFirst>\\d{4}))?',
].join('|'), 'gi')

function validParts(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > 31) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function scanDateTokens(value) {
  const tokens = []
  for (const match of value.matchAll(DATE_PATTERN)) {
    const groups = match.groups || {}
    const year = Number(groups.year || groups.yearName || groups.yearFirst) || null
    const month = Number(groups.month || groups.monthOnly || MONTHS[text(groups.monthName || groups.monthFirstName).toLowerCase()]) || null
    const day = Number(groups.day || groups.dayOnly || groups.dayName || groups.dayFirstName) || null
    if (!validParts(year || 2000, month, day)) continue
    const tail = value.slice(match.index + match[0].length)
    const timeMatch = tail.match(/^\s*(?:的)?(?:上午\s*)?(\d{1,2})[:：](\d{2})(?:[:：](\d{2}))?|^\s*(?:的)?(上午|下午)\s*(\d{1,2})[:：](\d{2})|^\s*(?:的)?(\d{1,2})[时点](\d{1,2})分?/)
    let hour = null
    let minute = 0
    let second = 0
    if (timeMatch) {
      if (timeMatch[1]) {
        hour = Number(timeMatch[1]); minute = Number(timeMatch[2]); second = Number(timeMatch[3] || 0)
      } else if (timeMatch[4]) {
        hour = Number(timeMatch[5]); minute = Number(timeMatch[6])
        if (timeMatch[4] === '下午' && hour < 12) hour += 12
        if (timeMatch[4] === '上午' && hour === 12) hour = 0
      } else {
        hour = Number(timeMatch[7]); minute = Number(timeMatch[8])
      }
      if (hour > 23 || minute > 59 || second > 59) { hour = null; minute = 0; second = 0 }
    }
    tokens.push({ index: match.index, end: match.index + match[0].length, raw: match[0], year, month, day, hour, minute, second })
  }
  return tokens
}

/** Shanghai calendar parts keep date-only deadlines stable on any host timezone. */
function shanghaiParts(date) {
  const shifted = new Date(date.getTime() + SHANGHAI_OFFSET_MS)
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() }
}

function compareParts(a, b) {
  return Date.UTC(a.year, a.month - 1, a.day) - Date.UTC(b.year, b.month - 1, b.day)
}

function resolvedParts(token, anchor, start = null) {
  let year = token.year
  if (!year) {
    year = start ? start.year : anchor.year
    if (start && compareParts({ year, month: token.month, day: token.day }, start) < 0) year = start.year + 1
    if (!start && compareParts({ year, month: token.month, day: token.day }, anchor) < -180 * DAY_MS) year += 1
  }
  return { year, month: token.month, day: token.day }
}

function dateString(parts) {
  return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`
}

function dateAt(parts, hour, minute, second, millisecond = 0) {
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day, hour - 8, minute, second, millisecond))
}

function isRangeSeparator(value) {
  return /^\s*(?:—|–|~|～|至|到|through|to)\s*/i.test(value)
}

function registrationScope(clause, title) {
  if (/(?:校内|校赛|校内选拔|学院赛|学校报名|我校报名|本校报名)/.test(clause)) return 'school'
  if (/(?:国赛|全国赛|全国总决赛|全国决赛|总决赛|national\s+(?:final|round))/i.test(clause)) return 'national'
  if (/(?:校内|校赛)/.test(title)) return 'school'
  return 'general'
}

function dateRole(clause, token) {
  const prefix = clause.slice(Math.max(0, token.index - 70), token.index)
  const suffix = clause.slice(token.end, token.end + 35)
  const excluded = /(?:作品提交|提交截止|投稿截止|决赛|总决赛|比赛时间|比赛日期|赛事时间|赛事日期|活动时间|活动日期|会议时间|开幕式|闭幕式|赛程|颁奖|获奖|submission|finals?|ceremony|awards?)/gi
  const registration = /(?:报名|注册|申请|registration|application|register|apply)/gi
  let lastExcluded = -1
  let lastRegistration = -1
  for (const match of prefix.matchAll(excluded)) lastExcluded = match.index
  for (const match of prefix.matchAll(registration)) lastRegistration = match.index
  if (lastExcluded > lastRegistration && !/(?:前|以前|之前).{0,5}(?:报名|注册|申请)|(?:报名|注册|申请).{0,4}(?:截止|截至)/.test(suffix)) return null

  const nearPrefix = prefix.slice(-45)
  if (/(?:报名|注册|申请).{0,14}(?:截止|截至|结束)|(?:截止|截至).{0,8}(?:报名|注册|申请)|(?:registration|application)\s+(?:deadline|closes|due)|(?:register|apply)\s+(?:by|before)/i.test(nearPrefix)) return 'deadline'
  if (/(?:前|以前|之前).{0,5}(?:完成)?(?:报名|注册|申请)|(?:报名|注册|申请).{0,5}(?:截止|截至|结束)|(?:registration|application)\s+(?:deadline|closes|due)/i.test(suffix)) return 'deadline'
  if (/(?:报名|注册|申请).{0,12}(?:开始|启动|opens?|starts?)|(?:registration|application)\s+(?:opens?|starts?)/i.test(nearPrefix)) return 'start'
  if (/(?:报名|注册|申请)(?:时间|日期|周期|期限|起止)/i.test(nearPrefix)) return 'start'
  return null
}

function unknownRegistration() {
  return { start: null, deadline: null, startAt: null, deadlineAt: null, scope: 'general', evidence: null, timeExplicit: false, crossYearExpanded: false }
}

function candidateFromRange(clause, first, second, title, anchor) {
  const startParts = resolvedParts(first, anchor)
  const endParts = resolvedParts(second, anchor, startParts)
  const startAt = dateAt(startParts, first.hour ?? 0, first.minute ?? 0, first.second ?? 0)
  const deadlineAt = second.hour == null
    ? dateAt(endParts, 23, 59, 59, 999)
    : dateAt(endParts, second.hour, second.minute, second.second)
  return {
    start: dateString(startParts), deadline: dateString(endParts), startAt: iso(startAt), deadlineAt: iso(deadlineAt),
    scope: registrationScope(clause, title), evidence: clause.trim(), timeExplicit: first.hour != null || second.hour != null,
    crossYearExpanded: second.year == null && endParts.year > startParts.year,
  }
}

/**
 * Extracts only explicit registration ranges/deadlines. Submission, final and
 * ceremony dates never become a registration deadline.
 *
 * @param {string|{ title?: string, body?: string, publishedAt?: string|Date }} itemOrText
 * @param {{ now?: Date|string|number|(() => Date|string|number) }} [options]
 */
export function extractRegistrationWindow(itemOrText, options = {}) {
  const isObject = itemOrText && typeof itemOrText === 'object'
  const title = isObject ? text(itemOrText.title) : ''
  const raw = isObject ? text(itemOrText.body) : text(itemOrText)
  const now = resolveNow(options.now)
  const published = isObject && itemOrText.publishedAt ? new Date(itemOrText.publishedAt) : null
  const anchor = published && !Number.isNaN(published.getTime()) ? shanghaiParts(published) : shanghaiParts(now)
  const content = plainText(raw).replace(/((?:报名|注册|申请)(?:时间|日期|周期|期限|起止|截止|截至)[：:]?)\s*\n+/g, '$1 ')
  const candidates = []

  for (const clause of sentences(content)) {
    if (!REGISTRATION_PATTERN.test(clause)) continue
    const tokens = scanDateTokens(clause)
    const consumed = new Set()
    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index]
      if (consumed.has(token.index)) continue
      const next = tokens[index + 1]
      if (next && isRangeSeparator(clause.slice(token.end, next.index)) && dateRole(clause, token)) {
        candidates.push(candidateFromRange(clause, token, next, title, anchor))
        consumed.add(next.index)
        continue
      }
      const role = dateRole(clause, token)
      if (!role) continue
      const parts = resolvedParts(token, anchor)
      const startAt = role === 'start' ? dateAt(parts, token.hour ?? 0, token.minute ?? 0, token.second ?? 0) : null
      const deadlineAt = role === 'deadline'
        ? token.hour == null ? dateAt(parts, 23, 59, 59, 999) : dateAt(parts, token.hour, token.minute, token.second)
        : null
      candidates.push({
        start: role === 'start' ? dateString(parts) : null,
        deadline: role === 'deadline' ? dateString(parts) : null,
        startAt: startAt ? iso(startAt) : null,
        deadlineAt: deadlineAt ? iso(deadlineAt) : null,
        scope: registrationScope(clause, title), evidence: clause.trim(), timeExplicit: token.hour != null,
        crossYearExpanded: token.year == null && parts.year > anchor.year,
      })
    }
  }
  if (!candidates.length) return unknownRegistration()

  const school = candidates.filter((candidate) => candidate.scope === 'school')
  const pool = school.length ? school : candidates
  const known = pool.filter((candidate) => candidate.deadlineAt)
  const selected = known.sort((a, b) => a.deadlineAt.localeCompare(b.deadlineAt))[0]
    || pool.sort((a, b) => (a.startAt || '9999').localeCompare(b.startAt || '9999'))[0]
  return { ...selected }
}

function isPastDeadline(item, now) {
  const deadlineAt = item?.deadlineAt || item?.registrationDeadlineAt || item?.registration?.deadlineAt
  const deadline = item?.deadline || item?.registrationDeadline || item?.registration?.deadline
  let end
  if (deadlineAt) {
    end = new Date(deadlineAt)
  } else if (deadline) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text(deadline))
    if (!match) return false
    end = dateAt({ year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) }, 23, 59, 59, 999)
  } else return false
  return !Number.isNaN(end.getTime()) && now.getTime() > end.getTime()
}

/**
 * @param {Parameters<typeof normalizeDiscoveryItem>[0]} input
 * @param {{ now?: Date|string|number|(() => Date|string|number), trustedHosts?: string[] }} [options]
 */
export function evaluateDiscoveryItem(input, options = {}) {
  const now = resolveNow(options.now)
  let normalized
  try {
    normalized = normalizeDiscoveryItem(input)
    if (options.trustedHosts?.length) normalized.url = validateDiscoveryUrl(input.url, normalized.platform, options)
  } catch (error) {
    return {
      normalized: null, category: '综合竞赛', eligibility: extractEligibility(input), registration: unknownRegistration(),
      matched: false, ended: false, expired: false, active: false, titleKey: normalizeDiscoveryTitle(text(input?.title)),
      edition: editionOf(text(input?.title)), schoolScope: schoolScopeOf(input || {}), reason: error instanceof Error ? error.message : '无效发现条目',
    }
  }
  const all = `${normalized.title}\n${normalized.body}`
  const category = classifyDiscoveryCategory(normalized.title, normalized.body)
  const eligibility = extractEligibility(normalized)
  const registration = extractRegistrationWindow(normalized, { now })
  const ended = ENDED_PATTERN.test(all)
  const hasTopic = TOPIC_PATTERN.test(all)
  const hasIntent = INTENT_PATTERN.test(all)
  const expired = isPastDeadline(registration, now)
  const matched = hasTopic && hasIntent && Boolean(eligibility.sentence) && !ended && !nonStudentReason(all)
  let reason = null
  if (ended) reason = '获奖/收官/明确停止报名'
  else if (!hasTopic) reason = '缺少竞赛主题'
  else if (!hasIntent) reason = '缺少招募或报名意图'
  else if (!eligibility.sentence) reason = eligibility.reason
  return {
    normalized, category, eligibility, registration, matched, ended, expired,
    active: matched && !expired,
    titleKey: normalizeDiscoveryTitle(normalized.title),
    edition: editionOf(normalized.title),
    schoolScope: schoolScopeOf(normalized),
    reason,
  }
}

function sourceView(assessment) {
  return {
    ...assessment.normalized,
    category: assessment.category,
    eligibilitySentence: assessment.eligibility.sentence,
    eligibilityRestriction: assessment.eligibility.restriction,
    registrationStart: assessment.registration.start,
    registrationDeadline: assessment.registration.deadline,
    registrationStartAt: assessment.registration.startAt,
    registrationDeadlineAt: assessment.registration.deadlineAt,
    registrationScope: assessment.registration.scope,
    registrationEvidence: assessment.registration.evidence,
    schoolScope: assessment.schoolScope,
    edition: assessment.edition,
    expired: assessment.expired,
    active: assessment.active,
  }
}

function latestByUrl(items) {
  const latest = new Map()
  for (const item of items) {
    const url = item?.url || item?.normalized?.url
    if (url) latest.set(url, item)
  }
  return [...latest.values()]
}

/**
 * Groups matched assessments by normalized competition title. The edition stays
 * in the key; school scopes and every distinct original post remain available.
 *
 * @param {Array<ReturnType<typeof evaluateDiscoveryItem>|Parameters<typeof normalizeDiscoveryItem>[0]>} items
 * @param {{ now?: Date|string|number|(() => Date|string|number) }} [options]
 */
export function dedupeDiscoveryItems(items, options = {}) {
  const now = resolveNow(options.now)
  const assessments = latestByUrl(items.map((item) => item?.normalized && typeof item.matched === 'boolean' ? item : evaluateDiscoveryItem(item, options))).filter((item) => item.matched)
  const groups = new Map()
  for (const assessment of assessments) {
    const key = assessment.titleKey
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        title: displayCompetitionTitle(assessment.normalized.title),
        category: assessment.category,
        edition: assessment.edition,
        schoolScope: [],
        sources: [],
        discoveredAt: assessment.normalized.discoveredAt || null,
        publishedAt: assessment.normalized.publishedAt,
      })
    }
    const group = groups.get(key)
    group.sources.push(sourceView(assessment))
    if (!group.schoolScope.includes(assessment.schoolScope)) group.schoolScope.push(assessment.schoolScope)
    if (!group.edition && assessment.edition) group.edition = assessment.edition
    if (assessment.normalized.discoveredAt && (!group.discoveredAt || assessment.normalized.discoveredAt < group.discoveredAt)) group.discoveredAt = assessment.normalized.discoveredAt
    if (assessment.normalized.publishedAt && (!group.publishedAt || assessment.normalized.publishedAt > group.publishedAt)) group.publishedAt = assessment.normalized.publishedAt
  }

  for (const group of groups.values()) {
    for (const source of group.sources) {
      source.expired = isPastDeadline(source, now)
      source.active = !source.expired
    }
    const activeSources = group.sources.filter((source) => source.active)
    const schoolSources = (activeSources.length ? activeSources : group.sources).filter((source) => source.registrationScope === 'school')
    const registrationSources = schoolSources.length ? schoolSources : activeSources.length ? activeSources : group.sources
    const known = registrationSources.filter((source) => source.registrationDeadlineAt).sort((a, b) => a.registrationDeadlineAt.localeCompare(b.registrationDeadlineAt))
    const primary = known[0] || registrationSources.find((source) => source.registrationStartAt) || registrationSources[0]
    group.registrationStart = primary?.registrationStart || null
    group.registrationDeadline = primary?.registrationDeadline || null
    group.registrationStartAt = primary?.registrationStartAt || null
    group.registrationDeadlineAt = primary?.registrationDeadlineAt || null
    group.registrationScope = primary?.registrationScope || 'general'
    group.registrationEvidence = primary?.registrationEvidence || null
    group.eligibilitySentence = [...group.sources].sort((a, b) => studentScore(b.eligibilitySentence || '') - studentScore(a.eligibilitySentence || ''))[0]?.eligibilitySentence || null
    group.expired = !group.sources.some((source) => source.active)
    group.active = !group.expired
  }
  return [...groups.values()]
}

/** @param {Array<{ deadlineAt?: string, deadline?: string, registrationDeadlineAt?: string, registrationDeadline?: string, expired?: boolean }>} items @param {{ now?: Date|string|number|(() => Date|string|number) }} [options] */
export function expireDiscoveryItems(items, options = {}) {
  const now = resolveNow(options.now)
  const active = []
  const expired = []
  for (const item of items) (isPastDeadline(item, now) ? expired : active).push(item)
  return { active, expired }
}

/**
 * One-call ingestion pipeline. A later occurrence of the same URL replaces an
 * earlier correction/retraction within the batch. Expired matches stay counted.
 *
 * @param {Array<Parameters<typeof normalizeDiscoveryItem>[0]>} inputs
 * @param {{ now?: Date|string|number|(() => Date|string|number), trustedHosts?: string[] }} [options]
 */
export function ingestDiscoveryItems(inputs, options = {}) {
  const latest = new Map()
  const rejected = []
  for (const input of inputs) {
    try {
      const normalized = normalizeDiscoveryItem(input)
      latest.set(normalized.url, input)
    } catch (error) {
      rejected.push({ input, reason: error instanceof Error ? error.message : '无效发现条目' })
    }
  }
  const evaluated = [...latest.values()].map((input) => evaluateDiscoveryItem(input, options))
  rejected.push(...evaluated.filter((item) => !item.matched).map((item) => ({ input: item.normalized || item, reason: item.reason })))
  const matched = evaluated.filter((item) => item.matched)
  const groups = dedupeDiscoveryItems(matched, options)
  const { active, expired } = expireDiscoveryItems(groups, options)
  return { scanned: inputs.length, matched: matched.length, rejected, groups, active, expired }
}

/** @param {{ id?: string, sourceId?: string, name?: string, platform: string, url?: string, cursor?: string|number }} source */
export function createDiscoveryChannelState(source) {
  return {
    sourceId: text(source.sourceId || source.id || source.name || source.url || 'source'),
    name: text(source.name || source.sourceId || source.id || source.url || '发现源'),
    platform: normalizedPlatform(source.platform),
    url: text(source.url),
    scanned: 0,
    matched: 0,
    cursor: text(source.cursor),
    lastCheck: null,
    lastSuccess: null,
    nextRetry: null,
    status: 'idle',
    retryCount: 0,
    error: null,
  }
}

/** @param {string|null|undefined} value @param {Date} now @param {number} [maxDelayMs] */
export function discoveryRetryAt(value, now, maxDelayMs = DEFAULT_MAX_RETRY_DELAY_MS) {
  if (!value) return null
  const raw = text(value).trim()
  const seconds = /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : null
  const timestamp = seconds == null ? Date.parse(raw) : now.getTime() + seconds * 1000
  if (!Number.isFinite(timestamp)) return null
  return iso(new Date(Math.min(timestamp, now.getTime() + Math.max(0, maxDelayMs))))
}

/** @param {number} attempt @param {Date|string|number|(() => Date|string|number)} [nowInput] @param {string|null} [retryAfter] @param {{ baseDelayMs?: number, maxDelayMs?: number }} [options] */
export function discoveryBackoffAt(attempt, nowInput, retryAfter = null, options = {}) {
  const now = resolveNow(nowInput)
  const upstream = discoveryRetryAt(retryAfter, now, options.maxDelayMs)
  if (upstream) return upstream
  const delay = Math.min((options.baseDelayMs ?? DEFAULT_RETRY_DELAY_MS) * 2 ** Math.max(0, attempt - 1), options.maxDelayMs ?? 5 * 60 * 1000)
  return iso(new Date(now.getTime() + Math.max(0, delay)))
}

/** @param {ReturnType<typeof createDiscoveryChannelState>} state @param {Date|string|number|(() => Date|string|number)} [nowInput] */
export function isDiscoveryChannelDue(state, nowInput) {
  if (state.status === 'running') return false
  const now = resolveNow(nowInput)
  return !state.nextRetry || now.getTime() >= new Date(state.nextRetry).getTime()
}

/**
 * Commits a batch transactionally. Failed/partial/rate-limited batches retain
 * the previous cursor, counters and lastSuccess timestamp.
 *
 * @param {ReturnType<typeof createDiscoveryChannelState>} state
 * @param {{ items?: unknown[], cursor?: string|number|null, nextCursor?: string|number|null, scanned?: number, matched?: number, status?: 'success'|'error'|'partial'|'rate_limited'|'unauthorized', error?: unknown, retryAfter?: string|null, hasMore?: boolean }} batch
 * @param {{ now?: Date|string|number|(() => Date|string|number), maxRetries?: number, baseDelayMs?: number, maxDelayMs?: number }} [options]
 */
export function updateDiscoveryChannelState(state, batch, options = {}) {
  const now = resolveNow(options.now)
  const status = batch.status || 'success'
  if (status !== 'success') {
    const unauthorized = status === 'unauthorized'
    const retryCount = state.retryCount + 1
    const exhausted = retryCount > (options.maxRetries ?? 2) && status === 'error'
    return {
      ...state,
      lastCheck: iso(now),
      status: exhausted ? 'error' : status,
      retryCount,
      error: optionalText(batch.error instanceof Error ? batch.error.message : batch.error),
      nextRetry: discoveryBackoffAt(retryCount, now, batch.retryAfter || null, {
        ...options,
        baseDelayMs: unauthorized ? Math.max(options.baseDelayMs ?? DEFAULT_RETRY_DELAY_MS, 15 * 60 * 1000) : options.baseDelayMs,
      }),
    }
  }
  const nextCursor = text(batch.nextCursor ?? batch.cursor ?? state.cursor)
  if (batch.hasMore && nextCursor === text(state.cursor)) {
    return updateDiscoveryChannelState(state, { status: 'error', error: '分页游标未变化，已停止以避免重复翻页' }, options)
  }
  const scanned = Math.max(0, Number(batch.scanned ?? batch.items?.length ?? 0))
  const matched = Math.max(0, Number(batch.matched ?? 0))
  return {
    ...state,
    scanned: state.scanned + scanned,
    matched: state.matched + matched,
    cursor: nextCursor,
    lastCheck: iso(now),
    lastSuccess: iso(now),
    nextRetry: null,
    status: batch.items?.length || matched ? 'ok' : 'empty',
    retryCount: 0,
    error: null,
  }
}

/** An upstream failure with status/Retry-After retained for channel policy. */
export class DiscoveryFetchError extends Error {
  /** @param {string} message @param {{ status?: number, retryAfter?: string|null, cause?: unknown }} [options] */
  constructor(message, options = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'DiscoveryFetchError'
    this.status = options.status || 0
    this.retryAfter = options.retryAfter || null
  }
}

/** A partial multi-page batch is never committed by scanDiscoveryChannel. */
export class DiscoveryBatchError extends Error {
  /** @param {string} message @param {{ cursor?: string, partialItems?: unknown[], cause?: unknown }} [options] */
  constructor(message, options = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'DiscoveryBatchError'
    this.cursor = options.cursor || ''
    this.partialItems = options.partialItems || []
  }
}

function attributes(source) {
  const result = {}
  for (const match of text(source).matchAll(/([:\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) result[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? '')
  return result
}

function element(source, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = text(source).match(new RegExp(`<(?:[\\w.-]+:)?${escaped}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?${escaped}\\s*>`, 'i'))
  return match ? plainText(match[1]) : ''
}

function entryUrl(entry, baseUrl) {
  const links = [...text(entry).matchAll(/<(?:[\w.-]+:)?link\b([^>]*)\/?\s*>/gi)].map((match) => attributes(match[1]))
  const alternate = links.filter((link) => text(link.rel).toLowerCase() === 'alternate' || !link.rel)
  const href = (alternate.find((link) => !link.type || /html|xhtml/i.test(link.type)) || alternate[0])?.href
  let result = text(href).trim()
  if (!result) {
    const guid = text(entry).match(/<(?:[\w.-]+:)?guid\b([^>]*)>([\s\S]*?)<\/(?:[\w.-]+:)?guid\s*>/i)
    if (guid && attributes(guid[1]).ispermalink !== 'false') result = plainText(guid[2])
  }
  if (!result) {
    const link = text(entry).match(/<(?:[\w.-]+:)?link\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?link\s*>/i)
    if (link) result = plainText(link[1])
  }
  if (result && baseUrl) {
    try { return new URL(result, baseUrl).href } catch { return result }
  }
  return result
}

/** @param {string|null|undefined} value */
function normalizePublished(value) {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : iso(date)
}

/**
 * Parses common RSS 2.0/RDF and Atom feeds, including namespaced content,
 * alternate links and relative URLs. No XML dependency is required.
 *
 * @param {string} xml
 * @param {{ baseUrl?: string, platform?: string }} [options]
 */
export function parseFeed(xml, options = {}) {
  const source = text(xml).replace(/^\uFEFF/, '').replace(/<!--[\s\S]*?-->/g, '')
  const blocks = []
  const entryPattern = /<(?:[\w.-]+:)?entry\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?entry\s*>/gi
  const itemPattern = /<(?:[\w.-]+:)?item\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?item\s*>/gi
  for (const match of source.matchAll(entryPattern)) blocks.push(match[0])
  for (const match of source.matchAll(itemPattern)) blocks.push(match[0])
  const entries = []
  for (const block of blocks) {
    const title = element(block, 'title')
    const url = entryUrl(block, options.baseUrl)
    if (!title || !url) continue
    const encoded = element(block, 'encoded')
    const body = encoded || element(block, 'content') || element(block, 'description') || element(block, 'summary')
    const published = normalizePublished(element(block, 'pubDate') || element(block, 'published') || element(block, 'updated') || element(block, 'date'))
    entries.push({ title, body, url, publishedAt: published, platform: normalizedPlatform(options.platform || 'rss') })
  }
  return entries
}

/** @param {string} raw */
export function normalizeFeedUrl(raw) {
  const url = new URL(text(raw).trim())
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !isPublicHostname(url.hostname.toLowerCase())) throw new TypeError('订阅 URL 必须是公开 HTTP(S) 地址')
  return url
}

function responseRetryAfter(response) {
  return response.headers?.get?.('retry-after') || response.retryAfter || null
}

/**
 * Optional network adapter. Pass fetchImpl to keep tests offline or to add
 * authentication/caching. Redirects are disabled so a feed cannot bypass host
 * validation; callers may explicitly proxy/configure trusted redirecting feeds.
 *
 * @param {{ url: string, platform?: string, headers?: Record<string,string> }} source
 * @param {{ fetchImpl?: typeof fetch, now?: Date|string|number|(() => Date|string|number), signal?: AbortSignal, timeoutMs?: number, maxBytes?: number }} [options]
 */
export async function fetchDiscoveryFeed(source, options = {}) {
  const url = normalizeFeedUrl(source.url)
  const fetchImpl = options.fetchImpl || globalThis.fetch
  if (typeof fetchImpl !== 'function') throw new DiscoveryFetchError('当前 Node 环境不支持 fetch')
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 15000)
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal
  try {
    const response = await fetchImpl(url.href, { headers: options.headers, signal, redirect: 'error' })
    if (!response.ok) {
      throw new DiscoveryFetchError(`订阅读取失败 (HTTP ${response.status})`, { status: response.status, retryAfter: responseRetryAfter(response) })
    }
    const length = Number(response.headers?.get?.('content-length') || 0)
    if (length > (options.maxBytes ?? 5 * 1024 * 1024)) throw new DiscoveryFetchError('订阅响应超过大小限制')
    const xml = await response.text()
    if (new TextEncoder().encode(xml).length > (options.maxBytes ?? 5 * 1024 * 1024)) throw new DiscoveryFetchError('订阅响应超过大小限制')
    const entries = parseFeed(xml, { baseUrl: response.url || url.href, platform: source.platform || 'rss' })
    return { items: entries, cursor: null, scanned: entries.length, complete: true, lastSuccess: iso(resolveNow(options.now)) }
  } catch (error) {
    if (error instanceof DiscoveryFetchError) throw error
    throw new DiscoveryFetchError(error instanceof Error && error.name === 'AbortError' ? '订阅读取超时或已取消' : '订阅网络读取失败', { cause: error })
  } finally {
    clearTimeout(timeout)
  }
}

/**
 * Collects pages in a local cursor transaction. A late failure or repeated
 * cursor throws with partialItems; callers must not commit that cursor.
 *
 * @param {(input: { cursor: string, now: Date, signal?: AbortSignal }) => Promise<{ items: unknown[], nextCursor?: string|number|null, cursor?: string|number|null, scanned?: number, hasMore?: boolean }>} fetchPage
 * @param {{ cursor?: string|number, now?: Date|string|number|(() => Date|string|number), signal?: AbortSignal, maxPages?: number }} [options]
 */
export async function collectDiscoveryPages(fetchPage, options = {}) {
  let cursor = text(options.cursor)
  const seen = new Set([cursor])
  const items = []
  let scanned = 0
  for (let page = 0; page < (options.maxPages ?? 20); page++) {
    const result = await fetchPage({ cursor, now: resolveNow(options.now), signal: options.signal })
    if (!result || !Array.isArray(result.items)) throw new DiscoveryBatchError('分页响应缺少 items 数组', { cursor })
    items.push(...result.items)
    scanned += Math.max(0, Number(result.scanned ?? result.items.length))
    const nextCursor = text(result.nextCursor ?? result.cursor ?? '')
    const hasMore = result.hasMore ?? Boolean(nextCursor && nextCursor !== cursor)
    if (!hasMore) return { items, cursor: nextCursor || cursor, scanned, complete: true, pages: page + 1 }
    if (!nextCursor || nextCursor === cursor || seen.has(nextCursor)) {
      throw new DiscoveryBatchError('分页游标重复或为空，已停止翻页', { cursor, partialItems: items })
    }
    seen.add(nextCursor)
    cursor = nextCursor
  }
  throw new DiscoveryBatchError('分页超过最大页数，已停止翻页', { cursor, partialItems: items })
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'))
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')) }, { once: true })
  })
}

/**
 * Scans one channel with bounded transient retries. 429 always waits for
 * Retry-After; a second-page failure cannot consume the next cursor.
 *
 * @param {{ sourceId?: string, id?: string, name?: string, platform: string, url?: string, cursor?: string|number }} source
 * @param {{ state?: ReturnType<typeof createDiscoveryChannelState>, fetchPage?: Parameters<typeof collectDiscoveryPages>[0], now?: Date|string|number|(() => Date|string|number), maxRetries?: number, baseDelayMs?: number, maxDelayMs?: number, maxPages?: number, signal?: AbortSignal, sleepImpl?: (ms: number, signal?: AbortSignal) => Promise<void>, trustedHosts?: string[] }} [options]
 */
export async function scanDiscoveryChannel(source, options = {}) {
  const initial = options.state ? { ...options.state } : createDiscoveryChannelState(source)
  if (!isDiscoveryChannelDue(initial, options.now)) {
    return { state: initial, deferred: true, attempts: 0, scanned: 0, matched: 0, groups: [], active: [], expired: [], rejected: [], error: null }
  }
  const fetchPage = options.fetchPage || ((input) => fetchDiscoveryFeed(source, { signal: input.signal, now: input.now }))
  const sleeper = options.sleepImpl || sleep
  const maxRetries = Math.max(0, options.maxRetries ?? 2)
  let state = initial
  let attempts = 0
  while (attempts <= maxRetries && state.retryCount <= maxRetries) {
    attempts++
    try {
      const batch = await collectDiscoveryPages(fetchPage, { cursor: state.cursor, now: options.now, signal: options.signal, maxPages: options.maxPages })
      const ingestion = ingestDiscoveryItems(batch.items, { now: options.now, trustedHosts: options.trustedHosts })
      const next = updateDiscoveryChannelState(state, { ...batch, matched: ingestion.matched }, options)
      return { state: next, deferred: false, attempts, ...ingestion, error: null }
    } catch (error) {
      const status = Number(error?.status || error?.cause?.status || 0)
      const retryAfter = error?.retryAfter || error?.cause?.retryAfter || null
      const transient = status === 408 || status === 429 || status >= 500 || status === 0
      const canRetry = transient && status !== 429 && attempts <= maxRetries && state.retryCount < maxRetries && !options.signal?.aborted
      if (canRetry) {
        state = { ...state, retryCount: state.retryCount + 1 }
        const delay = Math.max(0, new Date(discoveryBackoffAt(state.retryCount, options.now, retryAfter, options)).getTime() - resolveNow(options.now).getTime())
        let sleepFailed = false
        try { await sleeper(delay, options.signal) } catch (sleepError) { error = sleepError; sleepFailed = true }
        if (!sleepFailed) continue
      }
      const failureStatus = status === 429 ? 'rate_limited' : status === 401 || status === 403 ? 'unauthorized' : 'error'
      const next = updateDiscoveryChannelState(state, { status: failureStatus, error, retryAfter }, options)
      return { state: next, deferred: false, attempts, scanned: 0, matched: 0, groups: [], active: [], expired: [], rejected: [], error }
    }
  }
  const next = updateDiscoveryChannelState(state, { status: 'error', error: '已达到有界重试上限' }, options)
  return { state: next, deferred: false, attempts, scanned: 0, matched: 0, groups: [], active: [], expired: [], rejected: [], error: new Error('已达到有界重试上限') }
}
