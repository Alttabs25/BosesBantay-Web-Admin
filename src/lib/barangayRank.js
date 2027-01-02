import { supabase } from './supabaseClient'
import { BARANGAY } from './barangayBotData'

/** The ranked document names, first place first. null: the database cannot keep ranks yet. */
export async function readRank() {
  const { data, error } = await supabase.from('bot_doc_rank').select('place,source').eq('barangay', BARANGAY).order('place')
  if (error?.code === 'PGRST205' || error?.code === '42P01') return null
  if (error) throw new Error('The ranking could not be loaded. Please refresh this page.')
  return data.map(row => row.source)
}

export async function saveRank(names) {
  const { error } = await supabase.rpc('bot_doc_rank_set', { p_barangay: BARANGAY, p_sources: names })
  if (error) throw new Error(['42501', '22023'].includes(error.code) ? error.message : 'The ranking was not saved. Please try again.')
}
