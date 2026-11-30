import { describe, expect, it } from 'vitest'
import { blankReview, extractRequirements, preparationChanges, relatedMaterials, type Preparation } from '../careerPreparation'

describe('本地岗位要求对照', () => {
  it('按原文拆出要求和加分项，保留技能组合，分开核对到岗条件', () => {
    const jd = '工作职责：统计报名。\n【任职要求】\n1、熟悉 SQL 和 Excel，每周到岗四天；\n2. 本科在读\n加分项：有数据清洗经验\n福利待遇：提供午餐'
    expect(extractRequirements(jd)).toEqual(['熟悉 SQL 和 Excel', '每周到岗四天', '本科在读', '有数据清洗经验'])
    expect(extractRequirements('1. 熟悉 Node.js 2. 接口测试')).toEqual(['熟悉 Node.js', '接口测试'])
  })

  it('只用已有素材正文里的词推荐引用，履历和到岗条件留给本人核对', () => {
    const material = { id: 'm', title: '数据分析', text: '用 SQL 复算活动报名漏斗，留下了可复查的结果。' }
    expect(relatedMaterials('熟悉 SQL 和 Excel', [material])[0]).toEqual({ material, terms: ['SQL'], unmentioned: ['Excel'] })
    expect(relatedMaterials('每周到岗四天', [material])).toEqual([])
    expect(relatedMaterials('熟悉 SQL', [{ ...material, title: 'SQL 手册', text: '整理了 NoSQL 学习记录' }])).toEqual([])
    expect(blankReview('本科在读').status).toBe('pending')
  })

  it('只提交修改过的字段或单条依据，清空时也能同步', () => {
    const first = { ...blankReview('SQL'), status: 'confirmed' as const, evidence: '漏斗图' }
    const saved: Preparation = { description: 'SQL', reviews: [first], resume_version: '秋招', resume_text: '', questions: '' }
    expect(preparationChanges(saved, { ...saved, resume_version: '', reviews: [] })).toEqual({
      fields: { resume_version: '' }, reviews: [blankReview('SQL')],
    })
  })
})
