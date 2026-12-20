import { BriefcaseBusiness, ChevronRight, GraduationCap, Trophy } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { LearningSpace } from './LearningSpace'
import { CompetitionSpace } from './CompetitionSpace'
import { CareerSpace } from './CareerSpace'

export function SolisSpaces({ onMenu, onSearch }: { onMenu: () => void; onSearch: () => void }) {
  const [params] = useSearchParams()
  const space = params.get('space') || 'study'

  if (space === 'career') return <CareerSpace onMenu={onMenu} onSearch={onSearch} />
  if (space === 'competition') return <CompetitionSpace onMenu={onMenu} onSearch={onSearch} />
  return <>
    <nav className="solis-space-tabs" aria-label="空间分类">
      <Link to="/spaces?space=study" className="active" aria-current="page"><GraduationCap size={16} />学习</Link>
      <Link to="/spaces?space=competition"><Trophy size={16} />竞赛</Link>
      <Link to="/spaces?space=career"><BriefcaseBusiness size={16} />就业</Link>
      <ChevronRight size={14} className="solis-space-tabs__end" />
    </nav>
    <LearningSpace onMenu={onMenu} onSearch={onSearch} />
  </>
}
