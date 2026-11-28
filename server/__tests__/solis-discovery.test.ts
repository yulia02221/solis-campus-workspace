import { describe, expect, it, vi } from 'vitest'
import {
  DiscoveryBatchError,
  DiscoveryFetchError,
  classifyDiscoveryCategory,
  collectDiscoveryPages,
  createDiscoveryChannelState,
  dedupeDiscoveryItems,
  discoveryRetryAt,
  evaluateDiscoveryItem,
  expireDiscoveryItems,
  extractEligibility,
  extractRegistrationWindow,
  fetchDiscoveryFeed,
  ingestDiscoveryItems,
  normalizeDiscoveryItem,
  normalizeDiscoveryTitle,
  normalizeDiscoveryUrl,
  parseFeed,
  scanDiscoveryChannel,
} from '../solis-discovery.mjs'

const NOW = '2026-11-26T04:00:00.000Z'

type RawItem = {
  title: string
  body: string
  url: string
  publishedAt?: string
  platform: string
  source?: string
  sourceId?: string
  schoolScope?: string
}

function sample(overrides: Partial<RawItem> = {}): RawItem {
  return {
    title: '第十三届全国大学生能源经济学术创意大赛报名通知',
    body: '本次比赛面向全日制普通高校在校本科生、硕士研究生。报名时间：2026年11月17日—12月16日。',
    url: 'https://mp.weixin.qq.com/s/fixture-energy',
    publishedAt: '2026-11-19T04:00:00.000Z',
    platform: 'wechat',
    ...overrides,
  }
}

function sampleB(): RawItem {
  return {
    title: '全国大学生计算机应用能力大赛报名通知',
    body: '各高校在校生可以报名。报名时间：2026年9月1日—2026年11月18日。',
    url: 'https://www.douyin.com/video/123456789',
    publishedAt: '2026-11-01T04:00:00.000Z',
    platform: 'douyin',
  }
}

describe('discovery normalization and classification', () => {
  it('removes tracking parameters but retains WeChat article locators and meaningful params', () => {
    const url = normalizeDiscoveryUrl(
      'https://mp.weixin.qq.com/s/fixture-energy?sn=abc&share=2&mid=100&utm_campaign=foo&__biz=MzFixture&from=singlemessage&idx=1&spm=tracking&id=42',
      'wechat',
    )
    expect(url).toBe('https://mp.weixin.qq.com/s/fixture-energy?__biz=MzFixture&id=42&idx=1&mid=100&sn=abc')
    expect(normalizeDiscoveryUrl('https://www.xjtu.edu.cn/info/1001/12345.htm?id=7&utm_source=rss#section', 'school'))
      .toBe('https://www.xjtu.edu.cn/info/1001/12345.htm?id=7')
  })

  it('rejects host spoofing and non-article/video/status paths', () => {
    expect(() => normalizeDiscoveryUrl('https://mp.weixin.qq.com.evil.example/s/fixture', 'wechat')).toThrow()
    expect(() => normalizeDiscoveryUrl('https://mp.weixin.qq.com/profile', 'wechat')).toThrow()
    expect(() => normalizeDiscoveryUrl('https://x.com/mlhacks/status/not-an-id', 'x')).toThrow()
    expect(() => normalizeDiscoveryUrl('https://www.douyin.com/user/profile', 'douyin')).toThrow()
    expect(() => normalizeDiscoveryUrl('https://www.xjtu.edu.cn/about', 'school')).toThrow()
    expect(() => normalizeDiscoveryItem(sample({ platform: 'unknown' }))).toThrow()
  })

  it('prioritizes specific subjects over weak innovation/creativity words', () => {
    expect(classifyDiscoveryCategory(sample().title, '鼓励创新与创意')).toBe('商业与社会科学')
    expect(classifyDiscoveryCategory('嵌入式芯片创新设计赛', '创新创业成果展示')).toBe('工程与科技')
    expect(classifyDiscoveryCategory('大学生生命科学竞赛', '创新方案与创意展示')).toBe('自然科学')
    expect(classifyDiscoveryCategory('校园 Hackathon', '人工智能应用')).toBe('黑客松')
    expect(classifyDiscoveryCategory('综合校园竞赛')).toBe('综合竞赛')
  })
})

describe('eligibility and registration evidence', () => {
  it('replays spec sample A as active and sample B as expired without losing scan counts', () => {
    const result = ingestDiscoveryItems([sample(), sampleB()], { now: NOW })
    expect(result.scanned).toBe(2)
    expect(result.matched).toBe(2)
    expect(result.active).toHaveLength(1)
    expect(result.expired).toHaveLength(1)
    expect(result.active[0].category).toBe('商业与社会科学')
    expect(result.active[0].registrationDeadline).toBe('2026-12-16')
    expect(result.active[0].eligibilitySentence).toContain('全日制普通高校在校本科生、硕士研究生')
    expect(result.expired[0].registrationDeadline).toBe('2026-11-18')
    expect(result.expired[0].sources[0].platform).toBe('douyin')
  })

  it('selects the strongest college eligibility sentence and retains enrollment restrictions', () => {
    const item = sample({
      body: '本次活动面向学生。\n本次比赛面向全日制普通高校在校本科生、硕士研究生。\n2027年暑期前仍有学籍方可参赛。',
    })
    const eligibility = extractEligibility(item)
    expect(eligibility.sentence).toBe('本次比赛面向全日制普通高校在校本科生、硕士研究生。')
    expect(eligibility.restriction).toBe('2027年暑期前仍有学籍方可参赛。')
    expect(evaluateDiscoveryItem(item, { now: NOW }).active).toBe(true)
  })

  it('rejects clearly non-student and too-young items', () => {
    const nonStudent = sample({ title: '全国大学生程序设计竞赛', body: '仅限社会专业人士报名，不接受大学生。' })
    const tooYoung = sample({ title: '青少年创意大赛', body: '仅限初中生报名。' })
    const explicitExclusion = sample({ title: '大学生竞赛', body: '本科生和研究生不得报名。' })
    for (const item of [nonStudent, tooYoung, explicitExclusion]) {
      const result = evaluateDiscoveryItem(item, { now: NOW })
      expect(result.matched).toBe(false)
      expect(result.active).toBe(false)
      expect(result.reason).toMatch(/大学生|低龄/)
    }
  })

  it('requires competition topic, registration intent and college-student evidence together', () => {
    expect(evaluateDiscoveryItem(sample({ title: '能源经济讲座', body: '面向全日制本科生、硕士研究生。报名时间另行通知。' }), { now: NOW }).matched).toBe(false)
    expect(evaluateDiscoveryItem(sample({ title: '第十三届全国大学生能源经济学术创意大赛', body: '本次比赛面向全日制本科生、硕士研究生。' }), { now: NOW }).matched).toBe(false)
    expect(evaluateDiscoveryItem(sample({ title: '大学生能源经济大赛', body: '面向学生，详情见官网。报名时间另行通知。' }), { now: NOW }).matched).toBe(false)
    expect(evaluateDiscoveryItem(sample({ title: '大学生能源经济大赛', body: '面向学生，2027年暑期前仍有学籍。报名时间另行通知。' }), { now: NOW }).matched).toBe(false)
  })

  it('does not substitute submission, final or ceremony dates for registration', () => {
    const item = sample({
      body: '各高校在校生可以报名。作品提交截止：2026年12月1日。决赛时间：2027年1月8日，颁奖典礼：2027年1月9日。',
    })
    const result = evaluateDiscoveryItem(item, { now: NOW })
    expect(result.registration.deadline).toBeNull()
    expect(result.registration.evidence).toBeNull()
    expect(result.active).toBe(true)
  })

  it('prefers a school-internal deadline over the national deadline', () => {
    const item = sample({
      platform: 'school',
      url: 'https://jwc.example.edu.cn/notice/1001.htm',
      schoolScope: '示例大学',
      body: '各高校在校生可以报名。校内报名截止：2026年12月1日17:00；国赛报名截止：2027年1月15日。',
    })
    const registration = extractRegistrationWindow(item, { now: NOW })
    expect(registration.scope).toBe('school')
    expect(registration.deadline).toBe('2026-12-01')
    expect(registration.deadlineAt).toBe('2026-12-01T09:00:00.000Z')
    expect(evaluateDiscoveryItem(item, { now: '2026-12-02T00:00:00+08:00' }).expired).toBe(true)
  })

  it('extracts a deadline stated before the registration verb', () => {
    const registration = extractRegistrationWindow('请于2026年12月16日17:00前完成报名。', { now: NOW })
    expect(registration.deadline).toBe('2026-12-16')
    expect(registration.deadlineAt).toBe('2026-12-16T09:00:00.000Z')
  })

  it('expands an omitted end year and keeps date-only deadlines valid through that day', () => {
    const window = extractRegistrationWindow('报名时间：2026年12月20日—1月10日。', { now: NOW })
    expect(window.start).toBe('2026-12-20')
    expect(window.deadline).toBe('2027-01-10')
    expect(window.crossYearExpanded).toBe(true)
    expect(evaluateDiscoveryItem(sample(), { now: '2026-12-16T15:59:59.999Z' }).expired).toBe(false)
    expect(evaluateDiscoveryItem(sample(), { now: '2026-12-16T16:00:00.000Z' }).expired).toBe(true)
  })
})

describe('multi-source grouping and expiry', () => {
  it('deduplicates three platforms by normalized title while preserving every source and scope', () => {
    const inputs = [
      sample({ source: '机器之心', sourceId: 'wechat-1' }),
      sample({
        title: '第十三届全国大学生能源经济学术创意大赛',
        body: '各高校在校生可以报名。报名时间：2026年11月17日—12月16日。',
        url: 'https://x.com/mlhacks/status/1234567890',
        publishedAt: '2026-11-20T04:00:00.000Z',
        platform: 'x',
        source: 'MLHacks',
      }),
      sample({
        title: '第十三届全国大学生能源经济学术创意大赛报名通知',
        body: '山东大学（威海）商学院本科生可报名。报名截止：2026年12月16日。',
        url: 'https://www.douyin.com/video/987654321',
        platform: 'douyin',
        source: '商学院',
        schoolScope: '山东大学（威海）商学院',
      }),
    ]
    const groups = dedupeDiscoveryItems(inputs.map((item) => evaluateDiscoveryItem(item, { now: NOW })), { now: NOW })
    expect(groups).toHaveLength(1)
    expect(groups[0].sources).toHaveLength(3)
    expect(new Set(groups[0].sources.map((source) => source.platform))).toEqual(new Set(['wechat', 'x', 'douyin']))
    expect(groups[0].schoolScope).toContain('山东大学（威海）商学院')
    expect(groups[0].edition).toBe('第十三届')
    expect(groups[0].registrationDeadline).toBe('2026-12-16')
    expect(normalizeDiscoveryTitle('第十三届全国大学生能源经济学术创意大赛报名通知'))
      .toBe(normalizeDiscoveryTitle('第十三届全国大学生能源经济学术创意大赛'))
    expect(dedupeDiscoveryItems([
      sample({ url: 'https://mp.weixin.qq.com/s/fixture-energy?utm_source=one' }),
      sample({ url: 'https://mp.weixin.qq.com/s/fixture-energy?from=two' }),
    ], { now: NOW })[0].sources).toHaveLength(1)
  })

  it('does not merge different editions and lets a later same-URL correction replace a post', () => {
    const current = evaluateDiscoveryItem(sample(), { now: NOW })
    const nextEdition = evaluateDiscoveryItem(sample({
      title: '第十四届全国大学生能源经济学术创意大赛报名通知',
      url: 'https://x.com/mlhacks/status/1234567891',
      platform: 'x',
    }), { now: NOW })
    expect(dedupeDiscoveryItems([current, nextEdition], { now: NOW })).toHaveLength(2)
    const corrected = ingestDiscoveryItems([
      sample(),
      sample({ title: '第十三届全国大学生能源经济学术创意大赛获奖公示', body: '比赛已结束，报名已结束。' }),
    ], { now: NOW })
    expect(corrected.scanned).toBe(2)
    expect(corrected.matched).toBe(0)
    expect(corrected.groups).toHaveLength(0)
  })

  it('expires known deadlines and retains unknown registration windows', () => {
    const known = evaluateDiscoveryItem(sampleB(), { now: NOW })
    const unknown = evaluateDiscoveryItem(sample({ body: '各高校在校生可以报名。报名时间另行通知。' }), { now: NOW })
    const result = expireDiscoveryItems([known, unknown], { now: NOW })
    expect(result.expired).toEqual([known])
    expect(result.active).toEqual([unknown])
  })
})

describe('channel cursor and retry safety', () => {
  it('keeps the successful cursor and counters when page two returns 429', async () => {
    const state = {
      ...createDiscoveryChannelState({ sourceId: 'x', name: 'X', platform: 'x', cursor: '100' }),
      scanned: 7,
      matched: 3,
      lastSuccess: '2026-11-25T04:00:00.000Z',
      status: 'ok',
    }
    const cursors: string[] = []
    const fetchPage = vi.fn(async ({ cursor }: { cursor: string }) => {
      cursors.push(cursor)
      if (cursor === '100') return { items: [sample()], nextCursor: 'next-page', hasMore: true, scanned: 1 }
      throw new DiscoveryFetchError('rate limited', { status: 429, retryAfter: '120' })
    })
    const result = await scanDiscoveryChannel(
      { sourceId: 'x', name: 'X', platform: 'x' },
      { state, fetchPage, now: NOW, maxRetries: 2, sleepImpl: vi.fn(async () => {}) },
    )
    expect(cursors).toEqual(['100', 'next-page'])
    expect(result.state.cursor).toBe('100')
    expect(result.state.scanned).toBe(7)
    expect(result.state.matched).toBe(3)
    expect(result.state.lastSuccess).toBe(state.lastSuccess)
    expect(result.state.status).toBe('rate_limited')
    expect(result.state.nextRetry).toBe('2026-11-26T04:02:00.000Z')
    expect(result.groups).toHaveLength(0)

    const deferred = await scanDiscoveryChannel(
      { sourceId: 'x', name: 'X', platform: 'x' },
      { state: result.state, fetchPage, now: '2026-11-26T04:01:59.000Z' },
    )
    expect(deferred.deferred).toBe(true)
    expect(fetchPage).toHaveBeenCalledTimes(2)
  })

  it('honors HTTP-date Retry-After and applies bounded transient retries', async () => {
    expect(discoveryRetryAt('Wed, 02 Dec 2026 10:00:00 GMT', new Date(NOW)))
      .toBe('2026-12-02T10:00:00.000Z')
    const fetchPage = vi.fn()
      .mockRejectedValueOnce(new Error('network one'))
      .mockRejectedValueOnce(new Error('network two'))
      .mockResolvedValueOnce({ items: [sample()], nextCursor: '120', scanned: 1, hasMore: false })
    const sleepImpl = vi.fn(async () => {})
    const result = await scanDiscoveryChannel(
      { sourceId: 'wechat', platform: 'wechat', cursor: '100' },
      { fetchPage, sleepImpl, now: NOW, maxRetries: 2, baseDelayMs: 1000 },
    )
    expect(fetchPage).toHaveBeenCalledTimes(3)
    expect(sleepImpl).toHaveBeenCalledTimes(2)
    expect(result.state.cursor).toBe('120')
    expect(result.state.retryCount).toBe(0)
    expect(result.state.lastSuccess).toBe(NOW)
    expect(result.matched).toBe(1)
  })

  it('rejects repeated pagination cursors and never commits partial pages', async () => {
    await expect(collectDiscoveryPages(async () => ({ items: [sample()], nextCursor: 'same', hasMore: true }), { cursor: 'same', now: NOW }))
      .rejects.toBeInstanceOf(DiscoveryBatchError)
    const fetchPage = vi.fn()
      .mockResolvedValueOnce({ items: [sample()], nextCursor: 'page-2', hasMore: true })
      .mockRejectedValueOnce(new Error('second page failed'))
    const result = await scanDiscoveryChannel(
      { sourceId: 'x', platform: 'x', cursor: '100' },
      { fetchPage, now: NOW, maxRetries: 0, sleepImpl: vi.fn(async () => {}) },
    )
    expect(result.state.cursor).toBe('100')
    expect(result.state.scanned).toBe(0)
    expect(result.state.matched).toBe(0)
  })
})

describe('RSS/Atom and optional fetch adapter', () => {
  it('parses namespaced Atom alternate links, xhtml content and published timestamps', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom" xmlns:atom="http://www.w3.org/2005/Atom">
        <entry>
          <title>第十三届全国大学生能源经济学术创意大赛报名通知</title>
          <atom:link rel="self" href="/feed/1" />
          <atom:link rel="alternate" type="text/html" href="/posts/energy?utm_source=feed" />
          <published>2026-11-19T04:00:00Z</published>
          <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>面向全日制普通高校在校本科生、硕士研究生。</p><p>报名时间：2026年11月17日—12月16日。</p></div></content>
        </entry>
      </feed>`
    const entries = parseFeed(xml, { baseUrl: 'https://feeds.example.org', platform: 'rss' })
    expect(entries).toHaveLength(1)
    expect(entries[0].url).toBe('https://feeds.example.org/posts/energy?utm_source=feed')
    expect(entries[0].publishedAt).toBe('2026-11-19T04:00:00.000Z')
    expect(entries[0].body).toContain('全日制普通高校在校本科生')
    expect(evaluateDiscoveryItem(entries[0], { now: NOW }).registration.deadline).toBe('2026-12-16')
  })

  it('parses RSS content:encoded, CDATA and pubDate without dependencies', () => {
    const xml = `<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
      <channel><item>
        <title><![CDATA[全国大学生计算机应用能力大赛报名通知]]></title>
        <link>https://mp.weixin.qq.com/s/computer-app?from=feed</link>
        <pubDate>Sun, 01 Nov 2026 04:00:00 GMT</pubDate>
        <content:encoded><![CDATA[<p>各高校在校生可以报名。</p><p>报名时间：2026年9月1日—2026年11月18日。</p>]]></content:encoded>
      </item></channel>
    </rss>`
    const entries = parseFeed(xml, { platform: 'wechat' })
    expect(entries).toHaveLength(1)
    expect(entries[0].title).toBe('全国大学生计算机应用能力大赛报名通知')
    expect(entries[0].publishedAt).toBe('2026-11-01T04:00:00.000Z')
    expect(entries[0].body).toContain('各高校在校生可以报名')
    expect(evaluateDiscoveryItem(entries[0], { now: NOW }).expired).toBe(true)
  })

  it('uses only an injected transport and surfaces Retry-After on 429', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 429, headers: { 'Retry-After': '45' } }))
    await expect(fetchDiscoveryFeed(
      { url: 'https://feeds.example.org/feed.xml', platform: 'rss' },
      { fetchImpl, now: NOW },
    )).rejects.toMatchObject({ name: 'DiscoveryFetchError', status: 429, retryAfter: '45' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})
