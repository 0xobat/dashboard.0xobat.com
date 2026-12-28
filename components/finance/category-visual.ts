import type { LucideIcon } from 'lucide-react'
import {
  ArrowDownToLine,
  ArrowLeftRight,
  Bus,
  Car,
  CircleHelp,
  Coffee,
  CreditCard,
  Dumbbell,
  Film,
  Gift,
  GraduationCap,
  HeartPulse,
  Home,
  Plane,
  Receipt,
  Repeat,
  Shield,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Tag,
  TrendingUp,
  Utensils,
  Wifi,
  Zap,
} from 'lucide-react'
import type { IconTileTone } from '@/components/ui/icon-tile'

export interface CategoryLike {
  name: string
  type: string
}

export interface CategoryVisual {
  icon: LucideIcon
  tone: IconTileTone
}

/** Keyword → icon, checked in order against the lower-cased category name. */
const NAME_ICONS: [RegExp, LucideIcon][] = [
  [/credit card|card payment/, CreditCard],
  [/coffee|cafe/, Coffee],
  [/grocer|supermarket/, ShoppingCart],
  [/restaurant|dining|food|takeout|fast food/, Utensils],
  [/transit|\bbus\b|train|subway/, Bus],
  [/taxi|ride share|rideshare|uber|lyft|\bcar\b|gas|fuel|parking|auto/, Car],
  [/rent|mortgage|home|housing|property/, Home],
  [/insurance/, Shield],
  [/internet|wifi/, Wifi],
  [/phone|mobile|cell/, Smartphone],
  [/utilit|hydro|electric|power|water/, Zap],
  [/subscription|streaming|membership/, Repeat],
  [/movie|entertainment|music|game/, Film],
  [/travel|flight|hotel|vacation/, Plane],
  [/health|medical|pharmacy|dental|doctor/, HeartPulse],
  [/gym|fitness|sport/, Dumbbell],
  [/education|tuition|course|book/, GraduationCap],
  [/gift|donation|charity/, Gift],
  [/shopping|electronics|clothing|apparel/, ShoppingBag],
  [/bill|fee|tax/, Receipt],
]

/** True for credit-card payments, which move money between accounts and are not spending. */
export function isCardPayment(category: CategoryLike | null | undefined): boolean {
  return !!category && /credit card|card payment/.test(category.name.toLowerCase())
}

/**
 * Icon and tone for a transaction's category. Tone follows the category type
 * (income positive, fixed blue, investment violet, personal accent, transfers
 * neutral); the icon follows the name when a keyword matches.
 */
export function categoryVisual(
  category: CategoryLike | null | undefined,
  isTransfer = false
): CategoryVisual {
  if (!category) {
    return isTransfer
      ? { icon: ArrowLeftRight, tone: 'neutral' }
      : { icon: CircleHelp, tone: 'neutral' }
  }

  const name = category.name.toLowerCase()
  const match = NAME_ICONS.find(([re]) => re.test(name))?.[1]

  if (isCardPayment(category)) return { icon: CreditCard, tone: 'neutral' }

  switch (category.type) {
    case 'INCOME':
      return { icon: ArrowDownToLine, tone: 'positive' }
    case 'TRANSFER':
      return { icon: ArrowLeftRight, tone: 'neutral' }
    case 'INVESTMENT':
      return { icon: TrendingUp, tone: 'violet' }
    case 'FIXED':
      return { icon: match ?? Receipt, tone: 'blue' }
    default:
      return { icon: match ?? Tag, tone: 'accent' }
  }
}
