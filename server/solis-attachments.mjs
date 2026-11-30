import mammoth from 'mammoth'

const MAX_FILE_BYTES = 4 * 1024 * 1024
const MAX_TEXT_BYTES = 512 * 1024

function fail(message, status = 400) { throw Object.assign(new Error(message), { status }) }

function decodeBase64(value) {
  const text = String(value || '')
  if (!text || text.length > Math.ceil(MAX_FILE_BYTES / 3) * 4 + 4) fail('附件为空或超过 4 MiB。', 413)
  const buffer = Buffer.from(text, 'base64')
  if (!buffer.length || buffer.length > MAX_FILE_BYTES) fail('附件为空或超过 4 MiB。', 413)
  if (buffer.toString('base64').replace(/=+$/, '') !== text.replace(/\s/g, '').replace(/=+$/, '')) fail('附件编码无效。')
  return buffer
}

async function extractPdf(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, disableFontFace: true, isEvalSupported: false })
  const document = await task.promise
  const pages = document.numPages
  const parts = []
  let length = 0
  try {
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      const page = await document.getPage(pageNumber)
      const content = await page.getTextContent()
      for (const item of content.items) {
        if (!('str' in item)) continue
        const value = `${item.str}${item.hasEOL ? '\n' : ' '}`
        length += Buffer.byteLength(value)
        if (length > MAX_TEXT_BYTES) fail('附件提取正文超过 512 KiB。', 413)
        parts.push(value)
      }
      parts.push('\n')
    }
  } finally {
    await task.destroy()
  }
  return { text: parts.join('').trim(), pages }
}

export async function extractAttachment(input, { allowEmptyText = false } = {}) {
  const name = String(input?.name || '').trim()
  const extension = name.slice(name.lastIndexOf('.')).toLowerCase()
  if (!['.docx', '.pdf'].includes(extension)) fail('仅支持 DOCX 或文字 PDF 附件。', 415)
  const buffer = decodeBase64(input?.base64)
  let text
  let pages = null
  if (extension === '.docx') {
    try { text = (await mammoth.extractRawText({ buffer })).value } catch { fail('DOCX 正文提取失败，请确认文件未损坏。') }
  } else {
    try {
      const result = await extractPdf(buffer)
      text = result.text
      pages = result.pages
    } catch (error) {
      if (error?.status) throw error
      fail('PDF 正文提取失败，请确认是未加密的文字 PDF。')
    }
  }
  text = String(text || '').replace(/\u0000/g, '').trim()
  if (!text && !allowEmptyText) fail('没有提取到可读取正文。')
  if (Buffer.byteLength(text) > MAX_TEXT_BYTES) fail('附件提取正文超过 512 KiB。', 413)
  return { name, text, size: buffer.length, mime: extension === '.docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/pdf', pages }
}
