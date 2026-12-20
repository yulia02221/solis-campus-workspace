import ExcelJS from 'exceljs'
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx'

export function safeFilename(name, fallback = '序光产物') {
  const cleaned = String(name || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim().replace(/[. ]+$/, '')
  return cleaned.slice(0, 120) || fallback
}

export function parseCsv(input, { strict = false } = {}) {
  const text = String(input || '').replace(/^\uFEFF/, '')
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { field += '"'; index += 1 }
      else if (char === '"') quoted = false
      else field += char
    } else if (char === '"') quoted = true
    else if (char === ',') { row.push(field); field = '' }
    else if (char === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = '' }
    else field += char
  }
  if (strict && quoted) throw new Error('CSV 中有未闭合的双引号。')
  if (field.length || row.length) { row.push(field.replace(/\r$/, '')); rows.push(row) }
  const filtered = rows.filter((entry) => entry.some((cell) => cell.trim() !== ''))
  if (filtered.length > 5001) throw new Error('CSV 最多支持 5000 行数据和一行表头。')
  if (filtered.some((row) => row.length > 100)) throw new Error('CSV 最多支持 100 列。')
  return filtered
}

function numeric(value) {
  const normalized = String(value ?? '').trim().replace(/,/g, '')
  if (!normalized || !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(normalized)) return null
  const number = Number(normalized)
  return Number.isFinite(number) ? number : null
}

function decimal(value) {
  const number = numeric(value)
  if (number === null) return null
  return Number(number.toFixed(8)).toString()
}

export function summarizeCsv(input, valueColumn = '', groupColumn = '') {
  const rows = parseCsv(input)
  if (rows.length < 2) throw new Error('CSV 至少需要表头和一行数据。')
  const first = rows[0]
  const hasHeader = first.some((cell) => numeric(cell) === null) && rows[1].some((cell) => numeric(cell) !== null)
  const headers = hasHeader ? first.map((cell) => cell.trim()) : []
  const body = hasHeader ? rows.slice(1) : rows
  const width = Math.max(...rows.map((row) => row.length))
  const available = headers.length ? headers : Array.from({ length: width }, (_, index) => `第${index + 1}列`)
  const valueIndex = valueColumn ? available.indexOf(valueColumn) : (hasHeader ? available.findIndex((_, index) => body.some((row) => numeric(row[index]) !== null)) : 1)
  const groupIndex = groupColumn ? available.indexOf(groupColumn) : (hasHeader ? 0 : 0)
  if (valueIndex < 0 || groupIndex < 0) {
    throw new Error(`列名不存在。可用列：${available.join('、')}`)
  }
  const groups = new Map()
  let skipped = 0
  for (const row of body) {
    const value = numeric(row[valueIndex])
    if (value === null) { skipped += 1; continue }
    const key = String(row[groupIndex] ?? '').trim() || '未分组'
    const entry = groups.get(key) || { count: 0, sum: 0, min: value, max: value }
    entry.count += 1
    entry.sum += value
    entry.min = Math.min(entry.min, value)
    entry.max = Math.max(entry.max, value)
    groups.set(key, entry)
  }
  if (!groups.size) throw new Error('没有可汇总的数值，请检查数值列。')
  const result = Object.fromEntries([...groups].map(([key, entry]) => [key, {
    count: entry.count,
    sum: decimal(entry.sum),
    min: decimal(entry.min),
    max: decimal(entry.max),
    mean: decimal(entry.sum / entry.count),
  }]))
  return { columns: available, valueColumn: available[valueIndex], groupColumn: available[groupIndex], groups: result, skipped_non_numeric: skipped, rows: body.length }
}

export async function createXlsx(rows, summary, valueColumn = '分钟') {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = '序光 SOLIS'
  workbook.created = new Date()
  const sheet = workbook.addWorksheet('学习统计')
  const headers = rows[0]?.length ? rows[0].map((cell) => String(cell).trim()) : ['分组', valueColumn]
  sheet.addRow(headers)
  for (const row of rows.slice(1)) {
    sheet.addRow(row.map((cell, index) => {
      const value = numeric(cell)
      return headers[index] === valueColumn && value !== null ? value : String(cell ?? '')
    }))
  }
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F302B' } }
  sheet.getRow(1).alignment = { vertical: 'middle' }
  sheet.getRow(1).height = 24
  sheet.views = [{ state: 'frozen', ySplit: 1 }]
  if (sheet.rowCount > 1) sheet.autoFilter = { from: 'A1', to: { row: sheet.rowCount, column: Math.max(1, headers.length) } }
  sheet.columns.forEach((column, index) => { column.width = Math.min(42, Math.max(14, ...rows.slice(0, 200).map((row) => String(row[index] ?? '').length + 4))) })

  const summarySheet = workbook.addWorksheet('汇总')
  summarySheet.addRow([summary.groupColumn, '数量', '合计', '最小', '最大', '平均'])
  for (const [name, entry] of Object.entries(summary.groups)) summarySheet.addRow([name, entry.count, Number(entry.sum), Number(entry.min), Number(entry.max), Number(entry.mean)])
  summarySheet.getRow(1).font = { bold: true }
  summarySheet.views = [{ state: 'frozen', ySplit: 1 }]
  summarySheet.columns.forEach((column, index) => { column.width = index === 0 ? 28 : 14 })
  return Buffer.from(await workbook.xlsx.writeBuffer())
}

export async function createDocx(title, paragraphs) {
  const document = new Document({
    creator: '序光 SOLIS',
    title,
    sections: [{ children: [
      new Paragraph({ text: title, heading: HeadingLevel.TITLE }),
      ...paragraphs.filter(Boolean).map((text) => new Paragraph({ children: [new TextRun(text)] })),
    ] }],
  })
  return Buffer.from(await Packer.toBuffer(document))
}

export function createUnifiedDiff(previous, current, name = '文件') {
  const before = String(previous ?? '').split('\n')
  const after = String(current ?? '').split('\n')
  if (before.length > 500 || after.length > 500) {
    return `--- ${name}\n+++ ${name}\n@@ -1,${before.length} +1,${after.length} @@\n${before.map((line) => `-${line}`).join('\n')}\n${after.map((line) => `+${line}`).join('\n')}`
  }
  const matrix = Array.from({ length: before.length + 1 }, () => new Uint16Array(after.length + 1))
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) matrix[i][j] = before[i] === after[j] ? matrix[i + 1][j + 1] + 1 : Math.max(matrix[i + 1][j], matrix[i][j + 1])
  }
  const lines = []
  let i = 0
  let j = 0
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) { lines.push(` ${before[i]}`); i += 1; j += 1 }
    else if (j < after.length && (i === before.length || matrix[i][j + 1] >= matrix[i + 1][j])) { lines.push(`+${after[j]}`); j += 1 }
    else { lines.push(`-${before[i]}`); i += 1 }
  }
  return `--- ${name}\n+++ ${name}\n@@ -1,${before.length} +1,${after.length} @@\n${lines.join('\n')}`
}
