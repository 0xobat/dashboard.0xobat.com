import { PrismaClient } from '@prisma/client'
import { Decimal } from '@prisma/client/runtime/library'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const prisma = globalForPrisma.prisma ?? new PrismaClient()

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma

/**
 * Serialize Prisma results for Client Components
 * Converts Decimal to number and Date to ISO string
 */
export function serialize<T>(data: T): T {
  return JSON.parse(
    JSON.stringify(data, (_, value) => {
      if (value instanceof Decimal) {
        return Number(value)
      }
      return value
    })
  )
}
