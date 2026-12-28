/**
 * Reads a finance API write body with a size cap. Pure (Web Request only),
 * pinned by tests/unit/finance-api-write.spec.ts.
 *
 * The largest real body is a bulk recategorise by ids (at most 1,000 uuids,
 * about 40 KB); every other write body is a few hundred bytes. A larger set
 * is selected by filter instead.
 */

export const MAX_WRITE_BODY_BYTES = 64 * 1024

export type BodyRead =
  | { ok: true; raw: unknown }
  | { ok: false; status: 400 | 413; error: string; code: 'INVALID_JSON' | 'BODY_TOO_LARGE' }

const TOO_LARGE = {
  ok: false as const,
  status: 413 as const,
  error: `Request body is larger than ${MAX_WRITE_BODY_BYTES / 1024} KB`,
  code: 'BODY_TOO_LARGE' as const,
}

/** The JSON body, `{}` when empty; refuses a body over `limit` bytes without reading all of it. */
export async function readWriteBody(
  request: Request,
  limit = MAX_WRITE_BODY_BYTES
): Promise<BodyRead> {
  const declared = Number(request.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > limit) return TOO_LARGE

  const chunks: Uint8Array[] = []
  let size = 0
  if (request.body) {
    const reader = request.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) {
        await reader.cancel().catch(() => {})
        return TOO_LARGE
      }
      chunks.push(value)
    }
  }

  const text = new TextDecoder().decode(
    chunks.length === 1 ? chunks[0] : Buffer.concat(chunks.map((c) => Buffer.from(c)))
  )
  if (text.trim().length === 0) return { ok: true, raw: {} }
  try {
    return { ok: true, raw: JSON.parse(text) }
  } catch {
    return {
      ok: false,
      status: 400,
      error: 'Request body must be valid JSON',
      code: 'INVALID_JSON',
    }
  }
}
