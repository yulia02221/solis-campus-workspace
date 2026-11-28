import type { OfficialRegistration, RegistrationWindow } from './types'
import { beijingEpoch, registrationEndMillis, registrationStartMillis } from './dates'

export const officialRegistrations: Partial<Record<string, OfficialRegistration>> = {
  innovation: {
    edition: '2026 届',
    source: { label: '教育部举办通知', url: 'https://www.moe.gov.cn/srcsite/A08/s5672/202607/t20260731_1445670.html' },
    windows: [{ id: 'mainland', label: '全国报名系统', start: '2026-08-10', end: '2026-09-25T12:00' }],
    note: '校内选拔按学校安排执行，国际参赛项目使用单独报名渠道。',
  },
  'competition-002': {
    edition: '2027 · 第二十届',
    source: { label: '合肥工业大学校赛公告', url: 'https://tuanwei.hfut.edu.cn/2026/1104/c736a324298/page.htm' },
    status: '按学校通知',
    note: '各校分别组织选拔。例如，合肥工业大学要求各学院于 2026 年 12 月 28 日前向校团委报送材料。参赛同学请查看本校团委通知。',
  },
  'competition-003': {
    edition: '2026 · 第十五届',
    source: { label: '中国工程院终审决赛公告', url: 'https://www.cae.cn/cae/html/main/col125/2026-11/05/20261105111721432426011_1.html' },
    status: '本届已结束',
    note: '本届终审决赛于 2026 年 10 月 30 日至 11 月 2 日举行。新一届报名安排待发布。',
  },
  'competition-004': {
    edition: '2026–2027 赛季',
    source: { label: 'ICPC 北京总部各赛站公告', url: 'https://icpc.pku.edu.cn/tzgg/' },
    status: '按赛区通知',
    note: '各赛站分别发布邀请函、队伍注册期限和参赛名额，由学校教练协调报名。请按拟参加的赛站查看对应公告。',
  },
  mcm: {
    edition: '2026 届',
    source: { label: '全国组委会报名和参赛须知', url: 'https://www.mcm.edu.cn/upload_cn/node/779/D3txF20S95f4041e22b41b4a1f9e0e22ac8a1389.pdf' },
    windows: [{ id: 'national', label: '向全国组委会报送', end: '2026-09-07T20:00' }],
    competitionStart: '2026-09-10T18:00',
    submissionEnd: '2026-09-14T14:00',
    note: '该日期适用于向全国组委会报名。学生通过本校教务部门报名，校内截止日期由学校安排。',
  },
  'competition-012': {
    edition: '2026–2027 · 第十七届',
    source: { label: '三创赛官网报名时间', url: 'https://www.3chuang.net/?lan=cn' },
    windows: [{ id: 'team', label: '团队注册报名', start: '2026-11-01', end: '2027-01-20' }],
  },
  'competition-020': {
    edition: '2026–2027 · 第十七届',
    source: { label: '大赛报名通知及组委会文件', url: 'https://news.gufe.edu.cn/info/1016/19351.htm' },
    windows: [
      { id: 'undergraduate', label: '本科组', end: '2026-10-31' },
      { id: 'graduate', label: '研究生组、在华留学生组', end: '2026-11-15' },
    ],
    note: '组委会报名期限与各校组织时间可能不同，请查看本校通知。',
  },
  lanqiao: {
    edition: '2026–2027 · 第十八届',
    source: { label: '蓝桥杯组委会通知（第 48 号）', url: 'https://www.cqie.edu.cn/uploads/98044313534702081/file/2026/10/20261028135716223_j02ilae6gr4t.pdf' },
    windows: [
      { id: 'main', label: '软件、电子、人工智能及鸿蒙专项', start: '2026-10-08T10:00', end: '2026-12-18T14:00' },
      { id: 'design', label: '视觉艺术设计、数字科技创新', start: '2026-10-08T10:00', end: '2027-04-26T14:00' },
      { id: 'visual', label: '主视觉与赛事 IP 文创专项', start: '2026-09-08T14:00', end: '2026-11-30T14:00' },
    ],
    note: '报名时间因赛项而异，部分高校的内部报名或审核时间较早。',
  },
}

export type RegistrationState = '未开始' | '报名中' | '已截止' | '截止日期已公布'

export function withOfficialRegistration<T extends { id: string; officialRegistration?: OfficialRegistration }>(item: T) {
  return { ...item, officialRegistration: officialRegistrations[item.id] }
}

export function getRegistrationState(window: RegistrationWindow, now = Date.now()): RegistrationState {
  const end = registrationEndMillis(window.end, now)
  if (!Number.isFinite(end)) return '截止日期已公布'
  if (end <= now) return '已截止'
  if (!window.start) return '截止日期已公布'
  const start = registrationStartMillis(window.start)
  return start > now ? '未开始' : '报名中'
}

export function getDisplayWindow(registration: OfficialRegistration | undefined, now = Date.now()) {
  const windows = registration?.windows
  if (!windows?.length) return undefined
  const ordered = windows
    .map((window, index) => ({ window, index, dueAt: registrationEndMillis(window.end, now) }))
    .sort((a, b) => a.dueAt - b.dueAt || a.index - b.index)
  return ordered.find(({ window }) => getRegistrationState(window, now) === '报名中')?.window
    ?? ordered.find(({ window }) => getRegistrationState(window, now) !== '已截止')?.window
    ?? ordered.at(-1)?.window
}

export function nextOfficialDeadline(competitions: { id: string; officialRegistration?: OfficialRegistration }[], now = Date.now()) {
  return competitions.flatMap((competition) => (competition.officialRegistration?.windows ?? []).map((window) => ({
    competitionId: competition.id,
    window,
    dueAt: registrationEndMillis(window.end, now),
  }))).filter(({ dueAt }) => Number.isFinite(dueAt) && dueAt > now).sort((a, b) => a.dueAt - b.dueAt)[0]
}

export function startOfBeijingDay(value: string) {
  return beijingEpoch(value)
}
