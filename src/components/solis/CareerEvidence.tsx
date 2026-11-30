import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { blankReview, extractRequirements, relatedMaterials, reviewLabels, type Material, type RequirementReview, type ReviewStatus } from '../../lib/careerPreparation'
import { Button } from '../ui'

interface Props {
  description: string
  reviews: RequirementReview[]
  materials: Material[]
  change: (review: RequirementReview) => void
}

export function CareerEvidence({ description, reviews, materials, change }: Props) {
  const [open, setOpen] = useState<string | null>()
  const extracted = useMemo(() => extractRequirements(description), [description])
  const byRequirement = new Map(reviews.map((review) => [review.requirement, review]))
  const requirements = [...new Set([...extracted, ...byRequirement.keys()])]
  const selected = open === undefined ? requirements[0] : open
  const selectedEvidence = selected ? byRequirement.get(selected)?.evidence ?? '' : ''
  const suggested = selected ? relatedMaterials(selected, materials).find(({ material }) => !selectedEvidence.includes(material.text)) : undefined

  return <section className="career-paper career-comparison">
    <h2>要求与经历对照</h2>
    {!requirements.length && <p>粘贴岗位说明后，可以逐条核对要求。</p>}
    {requirements.map((requirement) => {
      const review = byRequirement.get(requirement) ?? blankReview(requirement)
      const expanded = selected === requirement
      const canCite = (material: Material) => !review.evidence.includes(material.text) && (review.evidence ? review.evidence.length + 2 : 0) + material.text.length <= 4000
      const cite = (material: Material) => {
        if (!canCite(material)) return
        const source = [...new Set([...review.source.split(' / ').filter(Boolean), material.title])].join(' / ')
        change({ ...review, status: 'pending', evidence: [review.evidence, material.text].filter(Boolean).join('\n\n'), source })
      }
      return <div className="career-criterion" key={requirement}>
        <button type="button" className="career-criterion__toggle" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : requirement)}>
          {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}<strong>{requirement}</strong>
          <span className={'career-review-state is-' + review.status}>{reviewLabels[review.status]}</span>
        </button>
        {expanded && <div className="career-criterion__body">
          {suggested && review.status === 'pending' && <div className="career-material-match">
            <small>{suggested.material.title} · 提到 {suggested.terms.join('、')}{suggested.unmentioned.length > 0 && '，未提到 ' + suggested.unmentioned.join('、')}</small>
            <p>{suggested.material.text}</p>
            <button type="button" className="text-button" disabled={!canCite(suggested.material)} onClick={() => cite(suggested.material)}>引用这段经历</button>
          </div>}
          <div className="career-proof-controls">
            <label>核对结果<select value={review.status} onChange={(event) => change({ ...review, status: event.target.value as ReviewStatus })}>
              {Object.entries(reviewLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
            {materials.length > 0 && <label>从我的素材引用<select value="" onChange={(event) => {
              const material = materials.find((item) => item.id === event.target.value)
              if (material) cite(material)
            }}><option value="">选择一段经历</option>{materials.map((material) =>
              <option key={material.id} value={material.id} disabled={!canCite(material)}>{material.title} · {material.text.slice(0, 32)}</option>)}</select></label>}
          </div>
          <label className="career-prep-field">我的依据<textarea rows={2} maxLength={4000} value={review.evidence} onChange={(event) =>
            change({ ...review, source: '', evidence: event.target.value, status: event.target.value.trim() ? review.status : 'pending' })} placeholder="写下相关经历，或需要向招聘方核实的条件" /></label>
          {review.source && <small className="career-proof-source">引用来源 · {review.source}</small>}
          {!extracted.includes(requirement) && <Button type="button" variant="ghost" size="small" onClick={() => { change(blankReview(requirement)); setOpen(undefined) }}>移除这条旧要求</Button>}
        </div>}
      </div>
    })}
  </section>
}
