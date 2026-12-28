import { safePath } from '@/lib/safe-path'
import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'

export async function GET(request: Request) {
  const requestUrl = new URL(request.url)
  const code = requestUrl.searchParams.get('code')
  const origin = requestUrl.origin
  const safeRedirect = safePath(requestUrl.searchParams.get('redirect_to'))

  if (!code) {
    return NextResponse.redirect(`${origin}/sign-in`)
  }

  const supabase = await createClient()
  if (!supabase) {
    return NextResponse.redirect(`${origin}/sign-in`)
  }

  const { data, error } = await supabase.auth.exchangeCodeForSession(code)
  if (error) {
    return NextResponse.redirect(`${origin}/sign-in?reason=verification-failed`)
  }
  if (!data.session) {
    return NextResponse.redirect(`${origin}/sign-in?reason=email-verified`)
  }

  if (safeRedirect !== '/') {
    return NextResponse.redirect(`${origin}${safeRedirect}`)
  }

  return NextResponse.redirect(`${origin}/`)
}
