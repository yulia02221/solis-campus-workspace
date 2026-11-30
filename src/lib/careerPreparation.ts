import guides from '../../data/career-guides.json'

export type ReviewStatus = 'pending' | 'confirmed' | 'gap'
export const reviewLabels: Record<ReviewStatus, string> = { pending: '待确认', confirmed: '已有依据', gap: '还需补充' }
export interface RequirementReview { requirement: string; status: ReviewStatus; evidence: string; source: string }
export interface Preparation {
  description: string
  reviews: RequirementReview[]
  resume_version: string
  resume_text: string
  questions: string
}
export interface ResumeFile { name: string; text: string }
export interface Material { id: string; title: string; text: string }

const requirementHeadings = ['任职要求', '任职资格', '任职条件', '职位要求', '岗位要求', '岗位要求和职责', '招聘要求', '应聘条件', '申请条件', '加分项', '优先条件', 'requirements', 'qualifications', 'preferred qualifications']
const otherHeadings = ['岗位职责', '工作职责', '岗位描述', '职位描述', '工作内容', '公司介绍', '薪资待遇', '福利待遇', '工作地点', '联系方式', 'responsibilities', 'benefits', 'about us']
const sectionHeading = new RegExp('(?:【|\\[)?(' + [...requirementHeadings, ...otherHeadings].sort((a, b) => b.length - a.length).join('|') + ')(?:】|\\]|\\s*[:：])', 'gi')
const bullet = /^\s*(?:[-*•●·]|\d{1,2}[、)）]|\d{1,2}[.．](?!\d)|[（(]\d+[）)])\s*/u

export function extractRequirements(description: string): string[] {
  const lines = description.replace(sectionHeading, '\n$1\n').split(/\r?\n/).map((line) => line.replace(bullet, '').trim())
  const hasRequirements = lines.some((line) => requirementHeadings.includes(line.toLowerCase()))
  let include = !hasRequirements
  const result = new Set<string>()
  for (const line of lines) {
    const heading = line.toLowerCase()
    if (requirementHeadings.includes(heading)) { include = true; continue }
    if (otherHeadings.includes(heading)) {
      include = !hasRequirements && ['岗位职责', '工作职责', '岗位描述', '职位描述', '工作内容', 'responsibilities'].includes(heading)
      continue
    }
    if (!include) continue
    const parts = line.split(/[。；;]|\s+(?=\d{1,2}[、)）]|\d{1,2}[.．](?!\d))|[，,](?=\s*(?:每周|至少|能够|能到岗|实习期|连续|熟悉|掌握|具备|本科|硕士|毕业))/u)
    for (const part of parts) {
      const text = part.replace(bullet, '').trim()
      if (text) result.add(text)
    }
  }
  return [...result]
}

export function blankReview(requirement: string): RequirementReview {
  return { requirement, status: 'pending', evidence: '', source: '' }
}

const chineseTerms = [...new Set([...guides.flatMap((guide) => guide.skills), '数据清洗', '数据可视化', '用户调研', '需求分析', '财务报表', '成本核算', '活动策划', '平面设计', '接口测试', '视频剪辑', '文案撰写'])]
  .filter((term) => /\p{Script=Han}/u.test(term))
const stopWords = new Set('and or the with for in of as on is a an to we you skills skill required experience work years year days week internship will be have knowledge ability familiar strong preferred'.split(' '))
const manualCriteria = /每周|到岗|出勤|实习时长|连续.{0,5}[月周天]|学历|本科|硕士|博士|大专|毕业时间|届毕业|毕业生|资格证|年以上|days per week|bachelor|master.s degree/i

function terms(text: string) {
  const words = text.match(/[a-z][a-z0-9]*(?:\.[a-z0-9]+)*(?:\+\+|#)?/gi) ?? []
  const result = new Map<string, string>()
  for (const term of [...words, ...chineseTerms.filter((item) => text.includes(item))]) {
    const key = term.toLowerCase()
    if (!stopWords.has(key)) result.set(key, term)
  }
  return result
}

export function relatedMaterials(requirement: string, materials: Material[]) {
  if (manualCriteria.test(requirement)) return []
  const keywords = terms(requirement)
  return materials.map((material) => {
    const present = terms(material.text)
    const shared: string[] = []
    const unmentioned: string[] = []
    for (const [key, label] of keywords) {
      if (present.has(key)) shared.push(label)
      else unmentioned.push(label)
    }
    return { material, terms: shared, unmentioned }
  }).filter((match) => match.terms.length).sort((a, b) => b.terms.length - a.terms.length)
}

export function resumeMaterials(file: ResumeFile | null): Material[] {
  if (!file?.text) return []
  const pieces = [...new Set(file.text.split(/\n+|(?<=[。！？])\s*/u).map((line) => line.trim()).filter(Boolean))]
  return pieces.flatMap((line) => line.match(/[\s\S]{1,4000}/g) ?? []).map((text, index) => ({
    id: 'resume:' + index, title: file.name, text,
  }))
}

export function preparationChanges(saved: Preparation, draft: Preparation) {
  const fields: Partial<Omit<Preparation, 'reviews'>> = {}
  for (const key of ['description', 'resume_version', 'resume_text', 'questions'] as const) {
    if (saved[key] !== draft[key]) fields[key] = draft[key]
  }
  const before = new Map(saved.reviews.map((row) => [row.requirement, row]))
  const after = new Map(draft.reviews.map((row) => [row.requirement, row]))
  const reviews: RequirementReview[] = []
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const old = before.get(key) ?? blankReview(key)
    const row = after.get(key) ?? blankReview(key)
    if (old.status !== row.status || old.evidence !== row.evidence || old.source !== row.source) reviews.push(row)
  }
  return { fields, reviews }
}
