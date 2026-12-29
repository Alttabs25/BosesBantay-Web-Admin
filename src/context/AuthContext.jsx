import { createContext, useContext, useState, useEffect } from 'react'
import { supabase } from '../lib/supabaseClient'
import { createClient } from '@supabase/supabase-js'
import { ROLES, normalizeRole, roleLookupNames, can } from '../config/permissions'

const AuthContext = createContext(null)

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

// Secondary client that does not persist auth state in localStorage/sessionStorage.
// This allows the admin to register new accounts without being logged out.
const authAdminClient = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false
  }
})

const isMissingCommitteeSchema = error => /barangay_committees|committee_id|relationship|schema cache/i.test(error?.message || '')

async function fetchProfile(userId) {
  let result = await supabase.from('users').select('*, roles(role_name), committee:barangay_committees(committee_id,committee_name)').eq('id', userId).single()
  if (result.error && isMissingCommitteeSchema(result.error)) {
    result = await supabase.from('users').select('*, roles(role_name)').eq('id', userId).single()
  }
  return result
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [accounts, setAccounts] = useState([])
  const [committees, setCommittees] = useState([])
  const [loading, setLoading] = useState(true)

  // Fetch all admin/staff accounts (users who are not 'Residente')
  const fetchAccounts = async () => {
    try {
      let { data, error } = await supabase
        .from('users')
        .select(`
          id,
          first_name,
          last_name,
          email,
          roles (
            role_name
          ),
          committee:barangay_committees (committee_id, committee_name)
        `)
      if (error && isMissingCommitteeSchema(error)) {
        const fallback = await supabase.from('users').select('id,first_name,last_name,email,roles(role_name)')
        data = fallback.data
        error = fallback.error
      }
      
      if (error) throw error

      if (data) {
        const mapped = data
          .filter(u => u.roles?.role_name !== 'Residente')
          .map(u => ({
            id: u.id,
            name: `${u.first_name} ${u.last_name}`.trim(),
            role: normalizeRole(u.roles?.role_name || 'System Administrator'),
            email: u.email,
            committeeId: u.committee_id || u.committee?.committee_id || null,
            committeeName: u.committee?.committee_name || '',
            mustChangePassword: false,
          }))
        setAccounts(mapped)
      }
      const { data: committeeRows } = await supabase.from('barangay_committees').select('committee_id,committee_name,is_active').eq('is_active', true).order('committee_id')
      setCommittees(committeeRows || [])
    } catch (err) {
      console.error('Error fetching admin accounts:', err)
    }
  }

  // Set up auth state listener
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      setTimeout(async () => {
      if (session?.user) {
        // Fetch matching profile details
        const { data: profile, error } = await fetchProfile(session.user.id)

        if (!error && profile) {
          setUser({
            id: session.user.id,
            name: `${profile.first_name} ${profile.last_name}`.trim(),
            role: normalizeRole(profile.roles?.role_name || 'System Administrator'),
            committeeId: profile.committee_id || profile.committee?.committee_id || null,
            committeeName: profile.committee?.committee_name || '',
            email: session.user.email,
            avatarUrl: profile.avatar_url || null,
            gender: profile.gender || '',
            birthdate: profile.birthdate || '',
            civilStatus: profile.civil_status || session.user.user_metadata?.civil_status || '',
            mobileNumber: profile.mobile_number || '',
            address: profile.address === 'N/A' ? '' : (profile.address || ''),
            mustChangePassword: session.user.user_metadata?.must_change_password || false,
          })
        } else {
          // Fallback if profile is not created yet
          setUser({
            id: session.user.id,
            name: session.user.user_metadata?.first_name || 'Admin User',
            role: normalizeRole(session.user.user_metadata?.role || 'Unassigned'),
            email: session.user.email,
            gender: '',
            birthdate: '',
            civilStatus: '',
            mobileNumber: '',
            address: '',
            mustChangePassword: session.user.user_metadata?.must_change_password || false,
          })
        }
        
        // Check if 2FA is globally disabled
        try {
          const { data: is2faDisabled } = await supabase.rpc('is_2fa_disabled')
          if (is2faDisabled) {
            sessionStorage.setItem('2fa_verified', 'true')
          }
        } catch (e) {
          console.error('Error checking 2fa disabled on refresh:', e)
        }

        fetchAccounts()
      } else {
        setUser(null)
        setAccounts([])
      }
      setLoading(false)
      }, 0)
    })

    return () => {
      subscription?.unsubscribe()
    }
  }, [])

  const login = async ({ email, password }) => {
    const normalized = email.trim().toLowerCase()
    const { data, error } = await supabase.auth.signInWithPassword({
      email: normalized,
      password,
    })

    if (error) {
      return { success: false, error: error.message }
    }

    const { data: profile } = await fetchProfile(data.user.id)

    const loggedInUser = {
      id: data.user.id,
      name: profile ? `${profile.first_name} ${profile.last_name}`.trim() : 'Admin User',
      role: normalizeRole(profile?.roles?.role_name || data.user.user_metadata?.role || 'Unassigned'),
      committeeId: profile?.committee_id || profile?.committee?.committee_id || null,
      committeeName: profile?.committee?.committee_name || '',
      email: data.user.email,
      avatarUrl: profile?.avatar_url || null,
      gender: profile?.gender || '',
      birthdate: profile?.birthdate || '',
      civilStatus: profile?.civil_status || data.user.user_metadata?.civil_status || '',
      mobileNumber: profile?.mobile_number || '',
      address: profile?.address === 'N/A' ? '' : (profile?.address || ''),
      mustChangePassword: data.user.user_metadata?.must_change_password || false,
    }

    // Check if 2FA is globally disabled
    let is2faDisabled = false
    try {
      const { data: disabled } = await supabase.rpc('is_2fa_disabled')
      is2faDisabled = !!disabled
    } catch (e) {
      console.error('Error checking 2fa disabled on login:', e)
    }

    if (is2faDisabled) {
      sessionStorage.setItem('2fa_verified', 'true')
    } else {
      sessionStorage.removeItem('2fa_verified')
    }

    return { success: true, user: loggedInUser, is2faDisabled }
  }

  const logout = async () => {
    await supabase.auth.signOut()
    setUser(null)
    localStorage.removeItem('bb_last_activity')
  }

  const updateUser = async (partial) => {
    if (!user) return { success: false, error: 'Not authenticated' }

    let patch = {}
    if (partial.name) {
      const parts = partial.name.trim().split(' ')
      patch.first_name = parts[0]
      patch.last_name = parts.slice(1).join(' ')
    }
    if (partial.email) patch.email = partial.email
    if ('avatarUrl' in partial) patch.avatar_url = partial.avatarUrl
    if ('gender' in partial) patch.gender = partial.gender || null
    if ('birthdate' in partial) patch.birthdate = partial.birthdate || null
    if ('civilStatus' in partial) patch.civil_status = partial.civilStatus || null
    if ('mobileNumber' in partial) patch.mobile_number = partial.mobileNumber || null
    if ('address' in partial) patch.address = partial.address || ''

    let { error } = await supabase
      .from('users')
      .update(patch)
      .eq('id', user.id)

    if (error && 'civilStatus' in partial && /civil_status.*schema cache|column.*civil_status.*does not exist/i.test(error.message || '')) {
      const compatiblePatch = { ...patch }
      delete compatiblePatch.civil_status
      const retry = await supabase
        .from('users')
        .update(compatiblePatch)
        .eq('id', user.id)
      error = retry.error

      if (!error) {
        const metadataUpdate = await supabase.auth.updateUser({
          data: { civil_status: partial.civilStatus || null }
        })
        error = metadataUpdate.error
      }
    }

    if (error) {
      console.error('Error updating profile:', error)
      return { success: false, error: error.message }
    }

    setUser((prev) => (prev ? { ...prev, ...partial } : null))
    fetchAccounts()
    return { success: true }
  }

  const changePassword = async ({ currentPassword, newPassword }) => {
    if (!user) return { success: false, error: 'not-authenticated' }
    
    const { error } = await supabase.auth.updateUser({
      password: newPassword
    })

    if (error) {
      return { success: false, error: error.message }
    }
    return { success: true }
  }

  const completeFirstLogin = async (newPassword) => {
    if (!user) return { success: false }

    const { error } = await supabase.auth.updateUser({
      password: newPassword,
      data: { must_change_password: false }
    })

    if (error) {
      return { success: false, error: error.message }
    }

    setUser((prev) => (prev ? { ...prev, mustChangePassword: false } : null))
    return { success: true }
  }

  const createAdminAccount = async ({ name, email, role, tempPassword }) => {
    if (!can(user?.role, 'userAccounts', 'create')) return { success: false, error: 'Unauthorized account creation.' }
    const parts = name.trim().split(' ')
    const first_name = parts[0] || 'Admin'
    const last_name = parts.slice(1).join(' ') || 'User'

    const { data, error } = await authAdminClient.auth.signUp({
      email: email.trim(),
      password: tempPassword,
      options: {
        data: {
          first_name,
          last_name,
          role,
          must_change_password: true
        }
      }
    })

    if (error) {
      return { success: false, error: error.message }
    }

    // Ensure profile is correctly created/updated and mobile_number is null (not empty string) to satisfy unique constraint
    if (data?.user?.id) {
      try {
        const { data: roleObj } = await authAdminClient
          .from('roles')
          .select('role_id')
          .in('role_name', roleLookupNames(role))
          .limit(1)
          .maybeSingle()

        await authAdminClient.from('users').upsert({
          id: data.user.id,
          role_id: roleObj?.role_id || null,
          first_name,
          last_name,
          email: email.trim(),
          mobile_number: null,
          address: '',
          barangay_id_image: 'N/A',
          verification_status: 'pb_authorized',
          approval_status: 'Active'
        }, { onConflict: 'id' })
      } catch (e) {
        console.error('Admin profile update/creation failed:', e)
      }
    }

    const newAccount = {
      id: data.user.id,
      name: name.trim(),
      role,
      email: email.trim(),
      mustChangePassword: true,
    }

    setAccounts((prev) => [...prev.filter((a) => a.id !== newAccount.id), newAccount])
    fetchAccounts()
    return { success: true, account: newAccount }
  }

  const createResidentAccount = async ({ first_name, last_name, address, email, password }) => {
    if (!can(user?.role, 'userAccounts', 'create')) return { success: false, error: 'Unauthorized account creation.' }
    const { data, error } = await authAdminClient.auth.signUp({
      email: email.trim(),
      password: password.trim(),
      options: {
        data: {
          first_name: first_name.trim(),
          last_name: last_name.trim(),
          address: address.trim(),
          role: 'Residente',
          must_change_password: false
        }
      }
    })

    if (error) {
      return { success: false, error: error.message }
    }

    // Backup manual profile creation in case DB trigger is missing or disabled
    try {
      const { data: profile } = await authAdminClient
        .from('users')
        .select('id')
        .eq('id', data.user.id)
        .maybeSingle()

      if (!profile) {
        const { data: roleObj } = await authAdminClient
          .from('roles')
          .select('role_id')
          .eq('role_name', 'Residente')
          .maybeSingle()

        await authAdminClient.from('users').insert({
          id: data.user.id,
          role_id: roleObj?.role_id || null,
          first_name: first_name.trim(),
          last_name: last_name.trim(),
          email: email.trim(),
          mobile_number: null,
          address: address.trim() || 'N/A',
          barangay_id_image: 'N/A',
          verification_status: 'Pending',
          approval_status: 'Pending'
        })
      } else {
        await authAdminClient
          .from('users')
          .update({ mobile_number: null })
          .eq('id', data.user.id)
          .eq('mobile_number', '')
      }
    } catch (e) {
      console.error('Manual resident profile backup insertion failed:', e)
    }

    return { success: true, user: data?.user }
  }

  const resetAdminAccountPassword = async (accountId, newPassword, mustChangePassword = true) => {
    if (!can(user?.role, 'userAccounts', 'update')) return { success: false, error: 'Unauthorized password reset.' }
    const { data, error } = await supabase.rpc('admin_set_user_password', {
      target_user_id: accountId,
      new_password: newPassword,
      must_change_pw: mustChangePassword
    })

    if (error) {
      console.error('Error resetting admin password via RPC:', error)
      return { success: false, error: error.message }
    }
    return { success: true }
  }

  const deleteAdminAccount = async (accountId) => {
    if (!can(user?.role, 'userAccounts', 'delete')) return { success: false, error: 'Unauthorized account deletion.' }
    // Delete profile in public schema. 
    // In production, cascade/trigger can handle full auth.users deletion or deactivation.
    const { data, error } = await supabase
      .from('users')
      .delete()
      .eq('id', accountId)
      .select('id')

    if (error || !data?.length) return { success: false, error: 'Hindi natanggal ang account. Maaaring may mga record pa itong konektado o kulang ang pahintulot.' }
    setAccounts((prev) => prev.filter((a) => a.id !== accountId))
    return { success: true }
  }

  const updateAdminAccountRole = async (accountId, newRole) => {
    try {
      if (user?.role !== ROLES.ADMIN) {
        return { success: false, error: 'Tanging System Administrator lamang ang may pahintulot na magpalit ng tungkulin.' }
      }

      const { data: roleObj, error: roleErr } = await supabase
        .from('roles')
        .select('role_id')
        .in('role_name', roleLookupNames(newRole))
        .limit(1)
        .maybeSingle()

      if (roleErr || !roleObj) {
        return { success: false, error: 'Hindi nahanap ang tungkulin sa database.' }
      }

      const { error } = await supabase
        .from('users')
        .update({ role_id: roleObj.role_id })
        .eq('id', accountId)

      if (error) {
        console.error('Error updating admin role:', error)
        return { success: false, error: error.message }
      }

      setAccounts((prev) =>
        prev.map((a) => (a.id === accountId ? { ...a, role: newRole } : a))
      )
      return { success: true }
    } catch (err) {
      console.error('Error updating admin role:', err)
      return { success: false, error: err.message }
    }
  }

  const updateAdminAccountCommittee = async (accountId, committeeId) => {
    if (user?.role !== ROLES.ADMIN) return { success: false, error: 'Only the System Administrator may assign committees.' }
    const { data, error } = await supabase.rpc('bb_assign_user_committee', {
      target_user_id: accountId,
      target_committee_id: committeeId ? Number(committeeId) : null,
    })
    if (error || !data) return { success: false, error: error?.message || 'Committee assignment was not saved.' }
    await fetchAccounts()
    return { success: true }
  }

  // Trigger password reset email via native Supabase Auth
  const requestPasswordReset = async (email) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/reset-password`
    })

    if (error) {
      return { found: false }
    }
    return { found: true }
  }

  const resetPasswordWithCode = async ({ email, code, newPassword }) => {
    // Note: Supabase handles recovery code logic dynamically when navigating via reset link.
    // However, if manual verification flow is preferred, we update directly:
    const { error } = await supabase.auth.updateUser({
      password: newPassword
    })

    if (error) return { success: false }
    return { success: true }
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        accounts,
        committees,
        login,
        logout,
        updateUser,
        changePassword,
        completeFirstLogin,
        createAdminAccount,
        createResidentAccount,
        resetAdminAccountPassword,
        deleteAdminAccount,
        updateAdminAccountRole,
        updateAdminAccountCommittee,
        requestPasswordReset,
        resetPasswordWithCode,
        fetchAccounts,
        loading,
      }}
    >
      {!loading && children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
