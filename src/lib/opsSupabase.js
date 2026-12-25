import { createClient } from '@supabase/supabase-js'

// Read-only client for the Ambria Ops project. The Equipment page uses it to
// pull Ops inventory's kitchen equipment through workforce_kitchen_equipment()
// (OPS-SHARE-KITCHEN-EQUIPMENT.sql). The anon key reaches only that function.
// Without the two env vars it is null, and the page simply skips the pull.
const url = import.meta.env.VITE_OPS_SUPABASE_URL
const anonKey = import.meta.env.VITE_OPS_SUPABASE_ANON_KEY

export const opsSupabase = url && anonKey
  ? createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false, storageKey: 'ops-sb' } })
  : null
