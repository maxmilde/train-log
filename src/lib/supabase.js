import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing Supabase environment variables. Copy .env.local.example to .env.local and fill in your credentials.')
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
  }
})

// What the project allows at sign-in, as Supabase publishes it:
// { signupsOpen, confirmEmail }. null if it can't be read (the form then shows everything).
export async function getAuthSettings() {
  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/settings`, { headers: { apikey: supabaseAnonKey } })
    if (!res.ok) return null
    const settings = await res.json()
    return { signupsOpen: !settings.disable_signup, confirmEmail: !settings.mailer_autoconfirm }
  } catch {
    return null
  }
}
