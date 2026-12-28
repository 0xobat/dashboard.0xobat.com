import {
  ArrowLeftRight,
  Briefcase,
  CalendarCheck,
  Hourglass,
  Landmark,
  LayoutDashboard,
  PieChart,
  Repeat,
  Settings,
  Target,
  Upload,
  Wallet,
  type LucideIcon,
} from 'lucide-react'

export interface NavItem {
  label: string
  href: string
  icon: LucideIcon
  /** Set on an item that belongs to an optional module; hidden while the module is off. */
  module?: 'business'
}

/** Phone bottom tab bar, in order. */
export const NAV_TABS: NavItem[] = [
  { label: 'Dashboard', href: '/', icon: LayoutDashboard },
  { label: 'Accounts', href: '/accounts', icon: Landmark },
  { label: 'Transactions', href: '/transactions', icon: ArrowLeftRight },
  { label: 'Reports', href: '/reports', icon: PieChart },
  { label: 'Budget', href: '/budget', icon: Wallet },
]

/** Phone drawer; also listed in the desktop sidebar after the tabs. */
export const NAV_MORE: NavItem[] = [
  { label: 'Goals', href: '/goals', icon: Target },
  { label: 'Recurring', href: '/recurring', icon: Repeat },
  { label: 'Runway', href: '/runway', icon: Hourglass },
  { label: 'Business', href: '/business', icon: Briefcase, module: 'business' },
  { label: 'Monthly review', href: '/review', icon: CalendarCheck },
]

/** The nav items to list: an optional module's item only while that module is on. */
export function visibleNavItems(
  items: NavItem[],
  modules: { businessEnabled: boolean }
): NavItem[] {
  return items.filter((item) => item.module !== 'business' || modules.businessEnabled)
}

/** Avatar menu (sidebar and drawer footer), above Sign out. */
export const NAV_ACCOUNT: NavItem[] = [
  { label: 'Settings', href: '/settings', icon: Settings },
  { label: 'Import', href: '/settings/import', icon: Upload },
]

export function isNavActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false
  if (href === '/') return pathname === '/'
  return pathname === href || pathname.startsWith(`${href}/`)
}
