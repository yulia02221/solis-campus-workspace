import { describe, expect, it } from 'vitest'
import { Document, Packer, Paragraph, TextRun } from 'docx'
import { extractAttachment } from '../solis-attachments.mjs'

function makePdf(text: string) {
  const escaped = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
  const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf))
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  })
  const xref = Buffer.byteLength(pdf)
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let index = 1; index <= objects.length; index++) pdf += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf)
}

describe('DOCX 与文字 PDF 附件提取', () => {
  it('提取 DOCX 正文并报告原始大小', async () => {
    const buffer = await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph({ children: [new TextRun('项目背景与目标')] }), new Paragraph({ children: [new TextRun('第二段：交付标准')] })] }] }))
    const result = await extractAttachment({ name: '项目章程.docx', base64: buffer.toString('base64') })
    expect(result.text).toContain('项目背景与目标')
    expect(result.text).toContain('第二段：交付标准')
    expect(result.size).toBe(buffer.length)
    expect(result.mime).toContain('wordprocessingml')
  })

  it('提取文字 PDF 正文与页数', async () => {
    const buffer = makePdf('PDF attachment acceptance.')
    const result = await extractAttachment({ name: '公告.pdf', base64: buffer.toString('base64') })
    expect(result.text).toContain('PDF attachment acceptance.')
    expect(result.pages).toBe(1)
    expect(result.size).toBe(buffer.length)
  })

  it('拒绝不支持的扩展名与无效编码', async () => {
    await expect(extractAttachment({ name: '说明.txt', base64: Buffer.from('text').toString('base64') })).rejects.toMatchObject({ status: 415 })
    await expect(extractAttachment({ name: '说明.pdf', base64: 'not-base64!' })).rejects.toMatchObject({ status: 400 })
  })
})
