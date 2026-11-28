import type { ReactNode } from 'react'
import { House, LayoutGrid, Menu, UserRound } from 'lucide-react'
import { NavLink, useLocation } from 'react-router'

export function SolisHeader({ actions, onMenu }: { actions?: ReactNode; onMenu: () => void; onSearch?: () => void }) {
  const location = useLocation()
  const spaceActive = location.pathname.startsWith('/workspace/competition')

  return <header className="solis-topbar">
    <div className="solis-topbar__left">
      <button className="solis-icon-button solis-mobile-menu" onClick={onMenu} aria-label="打开导航"><Menu size={19} /></button>
      <nav className="solis-primary-nav" aria-label="主导航">
        <NavLink to="/" end><House size={15} /><span>首页</span></NavLink>
        <NavLink to="/spaces" className={({ isActive }) => isActive || spaceActive ? 'active' : ''}><LayoutGrid size={15} /><span>空间</span></NavLink>
        <NavLink to="/me"><UserRound size={15} /><span>我的</span></NavLink>
      </nav>
    </div>
    <div className="solis-topbar__actions">
      {actions && <div className="solis-topbar__page-actions">{actions}</div>}
    </div>
  </header>
}
