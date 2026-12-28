import type { Category, CategoryGroup, PrismaClient } from '@prisma/client'
import { normaliseName } from '@/lib/import/normalise'
import {
  LEGACY_CATEGORY_TARGETS,
  SEED_GROUPS,
  seedCategoryType,
  seedGroupType,
} from '@/lib/finance/seed-categories'

/** Prefer an exact-name, same-type match; then same type; then exact name; then any. */
function pick(candidates: Category[], name: string, type: Category['type']): Category | undefined {
  return (
    candidates.find((c) => c.type === type && c.name === name) ??
    candidates.find((c) => c.type === type) ??
    candidates.find((c) => c.name === name) ??
    candidates[0]
  )
}

/**
 * Writes the starting category groups and categories for one user.
 *
 * Idempotent. Matches existing groups and categories by normalised name and
 * updates them in place, so transactions and rules keep their category ids.
 * Existing categories not in the seed are set inactive; rules pointing at them
 * are re-pointed (by normalised name, via LEGACY_CATEGORY_TARGETS) or
 * deactivated. Transactions are not touched.
 */
export async function seedCategories(prisma: PrismaClient, userId: string) {
  return prisma.$transaction(
    async (tx) => {
      const existingGroups = await tx.categoryGroup.findMany({ where: { userId } })
      const existingCategories = await tx.category.findMany({ where: { userId } })

      const groupsByKey = new Map<string, CategoryGroup>()
      for (const g of existingGroups) {
        const key = normaliseName(g.name)
        if (!groupsByKey.has(key)) groupsByKey.set(key, g)
      }
      const categoriesByKey = new Map<string, Category[]>()
      for (const c of existingCategories) {
        const key = normaliseName(c.name)
        categoriesByKey.set(key, [...(categoriesByKey.get(key) ?? []), c])
      }

      const kept = new Set<string>() // category ids the seed owns
      const seedIdByKey = new Map<string, string>()
      const counts = {
        groupsCreated: 0,
        groupsUpdated: 0,
        categoriesCreated: 0,
        categoriesUpdated: 0,
        categoriesRetired: 0,
        rulesRepointed: 0,
        rulesDeactivated: 0,
      }

      const repoint = async (fromId: string, toId: string) => {
        const { count } = await tx.categorizationRule.updateMany({
          where: { userId, categoryId: fromId },
          data: { categoryId: toId },
        })
        counts.rulesRepointed += count
      }

      for (const [groupIndex, seedGroup] of SEED_GROUPS.entries()) {
        const groupData = {
          name: seedGroup.name,
          type: seedGroupType(seedGroup),
          budgetLevel: seedGroup.budgetLevel,
          sortOrder: groupIndex,
          isActive: true,
        }
        const found = groupsByKey.get(normaliseName(seedGroup.name))
        const group = found
          ? await tx.categoryGroup.update({ where: { id: found.id }, data: groupData })
          : await tx.categoryGroup.create({ data: { userId, ...groupData } })
        if (found) counts.groupsUpdated++
        else counts.groupsCreated++

        for (const [categoryIndex, seedCategory] of seedGroup.categories.entries()) {
          const key = normaliseName(seedCategory.name)
          const type = seedCategoryType(seedGroup.kind, seedCategory.variability)
          const data = {
            name: seedCategory.name,
            type,
            groupId: group.id,
            variability: seedCategory.variability,
            rollover: seedCategory.rollover ?? false,
            isActive: true,
            sortOrder: categoryIndex,
          }

          const candidates = categoriesByKey.get(key) ?? []
          const match = pick(candidates, seedCategory.name, type)
          let id: string
          if (match) {
            id = (await tx.category.update({ where: { id: match.id }, data })).id
            counts.categoriesUpdated++
          } else {
            // A bucket is a starting choice: set on a new row, never on an existing one.
            id = (
              await tx.category.create({
                data: { userId, ...data, bucket: seedCategory.bucket ?? null },
              })
            ).id
            counts.categoriesCreated++
          }
          kept.add(id)
          seedIdByKey.set(key, id)

          // Same normalised name, different row (e.g. one per type): fold its rules in.
          for (const other of candidates) {
            if (other.id !== id) await repoint(other.id, id)
          }
        }
      }

      for (const c of existingCategories) {
        if (kept.has(c.id)) continue
        const target = LEGACY_CATEGORY_TARGETS[normaliseName(c.name)]
        const targetId = target ? seedIdByKey.get(normaliseName(target)) : undefined
        if (targetId) {
          await repoint(c.id, targetId)
        } else {
          const { count } = await tx.categorizationRule.updateMany({
            where: { userId, categoryId: c.id, isActive: true },
            data: { isActive: false },
          })
          counts.rulesDeactivated += count
        }
        if (c.isActive) {
          await tx.category.update({ where: { id: c.id }, data: { isActive: false } })
          counts.categoriesRetired++
        }
      }

      return counts
    },
    { timeout: 60_000 }
  )
}
