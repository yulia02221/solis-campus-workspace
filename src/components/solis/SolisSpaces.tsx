import { BriefcaseBusiness, ChevronRight, GraduationCap, Trophy } from 'lucide-react'
import { NavLink, useSearchParams } from 'react-router'
import { LearningSpace } from './LearningSpace'
import { CompetitionSpace } from './CompetitionSpace'

export function SolisSpaces({ onMenu, onSearch }: { onMenu: () => void; onSearch: () => void }) {
  const [params] = useSearchParams()
  const space = params.get('space') || 'study'

  return <>
    {space !== 'competition' && <nav className="solis-space-tabs" aria-label="空间分类">
      <NavLink to="/spaces?space=study" className={space === 'study' ? 'is-active' : ''}><GraduationCap size={16} />学习</NavLink>
      <NavLink to="/spaces?space=competition" className={space === 'competition' ? 'is-active' : ''}><Trophy size={16} />竞赛</NavLink>
      <NavLink to="/spaces?space=career" className={space === 'career' ? 'is-active' : ''}><BriefcaseBusiness size={16} />就业</NavLink>
      <ChevronRight size={14} className="solis-space-tabs__end" />
    </nav>}
    {space === 'competition' ? <CompetitionSpace onMenu={onMenu} onSearch={onSearch} /> : <LearningSpace domain={space === 'career' ? 'career' : 'study'} onMenu={onMenu} onSearch={onSearch} />}
  </>
}
