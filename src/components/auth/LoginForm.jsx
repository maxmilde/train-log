import { useState, useEffect } from 'react'
import { useAuth } from '../../context/AuthContext'
import { getAuthSettings } from '../../lib/supabase'

const MIN_PASSWORD = 8

// Supabase's own wording is technical; the common cases get a plain sentence
function friendlyError(err) {
  const code = err?.code
  const message = err?.message ?? 'Something went wrong. Try again.'
  if (code === 'signup_disabled' || /signups not allowed/i.test(message)) {
    return 'Sign-ups are closed. Ask the owner of this app for an invite.'
  }
  if (code === 'invalid_credentials') return 'Wrong email or password.'
  if (code === 'email_not_confirmed') return 'Confirm your email first: open the link we sent you.'
  if (err?.status === 429 || /rate limit/i.test(message)) {
    return 'Too many attempts. Wait a few minutes and try again.'
  }
  return message
}

export default function LoginForm() {
  const { signInWithMagicLink, signInWithPassword, signUp, resetPassword } = useAuth()
  const [email, setEmail]       = useState('')
  const [password, setPassword] = useState('')
  const [mode, setMode]         = useState('password') // 'magic' | 'password' | 'signup'
  const [status, setStatus]     = useState('idle')  // 'idle' | 'loading' | 'sent' | 'error'
  const [errorMsg, setErrorMsg] = useState('')
  // Sign Up is only offered while the project accepts new accounts
  const [signupsOpen, setSignupsOpen] = useState(true)
  useEffect(() => {
    let cancelled = false
    getAuthSettings().then(settings => {
      if (cancelled || !settings) return
      setSignupsOpen(settings.signupsOpen)
      if (!settings.signupsOpen) setMode(m => (m === 'signup' ? 'password' : m))
    })
    return () => { cancelled = true }
  }, [])

  async function handleSubmit(e) {
    e.preventDefault()
    setStatus('loading')
    setErrorMsg('')
    try {
      if (mode === 'magic') {
        await signInWithMagicLink(email)
        setStatus('sent')
      } else if (mode === 'password') {
        await signInWithPassword(email, password)
      } else {
        // With email confirmation on there's a link to open first; without it the
        // account is signed in at once and the app opens by itself
        const needsConfirmation = await signUp(email, password)
        setStatus(needsConfirmation ? 'sent' : 'idle')
      }
    } catch (err) {
      setStatus('error')
      setErrorMsg(friendlyError(err))
    }
  }

  async function handleResetPassword() {
    if (!email) {
      setErrorMsg('Enter your email first')
      setStatus('error')
      return
    }
    setStatus('loading')
    setErrorMsg('')
    try {
      await resetPassword(email)
      setStatus('sent')
      setMode('reset')
    } catch (err) {
      setStatus('error')
      setErrorMsg(friendlyError(err))
    }
  }

  if (status === 'sent') {
    return (
      <div className="flex flex-col items-center justify-center h-full px-6 text-center">
        <div className="text-5xl mb-6">📬</div>
        <h2 className="text-xl font-bold text-gray-100 mb-2">Check your email</h2>
        <p className="text-gray-400 text-sm">
          {/* The same answer whether or not the email has an account */}
          {mode === 'magic'
            ? 'If ' + email + ' has an account, a sign-in link is on its way. Tap it to sign in.'
            : mode === 'reset'
              ? 'If ' + email + ' has an account, a password reset link is on its way. Tap it to set your password.'
              : 'Account created! Open the link we emailed you to confirm it, then sign in.'}
        </p>
        <button
          onClick={() => { setStatus('idle'); setMode('password') }}
          className="mt-8 text-green-400 text-sm underline"
        >
          Back to login
        </button>
      </div>
    )
  }

  return (
    <div className="flex flex-col items-center justify-center h-full px-6">
      <div className="w-full max-w-sm">
        {/* Logo */}
        <div className="text-center mb-10">
          <div className="text-5xl mb-3">🏋️</div>
          <h1 className="text-3xl font-bold text-gray-100">Train Log</h1>
          <p className="text-gray-500 text-sm mt-1">Your workout companion</p>
        </div>

        {/* Mode tabs */}
        <div className="flex rounded-xl overflow-hidden border border-gray-700 mb-6">
          {[
            { id: 'password', label: 'Password' },
            { id: 'magic',    label: 'Magic Link' },
            ...(signupsOpen ? [{ id: 'signup', label: 'Sign Up' }] : []),
          ].map(({ id, label }) => (
            <button
              key={id}
              onClick={() => { setMode(id); setStatus('idle'); setErrorMsg('') }}
              className={`flex-1 py-2.5 text-sm font-medium transition-colors
                ${mode === id ? 'bg-green-600 text-white' : 'bg-gray-800 text-gray-400'}`}
            >
              {label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs text-gray-500 uppercase tracking-wider mb-1">Email</label>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full rounded-xl bg-gray-800 border border-gray-700
                         px-4 py-4 text-gray-100 text-base min-h-[52px]
                         focus:outline-none focus:border-green-500"
            />
          </div>

          {(mode === 'password' || mode === 'signup') && (
            <div>
              <label className="block text-xs text-gray-500 uppercase tracking-wider mb-1">Password</label>
              <input
                type="password"
                required
                minLength={mode === 'signup' ? MIN_PASSWORD : undefined}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder={mode === 'signup' ? `At least ${MIN_PASSWORD} characters` : '••••••••'}
                className="w-full rounded-xl bg-gray-800 border border-gray-700
                           px-4 py-4 text-gray-100 text-base min-h-[52px]
                           focus:outline-none focus:border-green-500"
              />
            </div>
          )}

          {errorMsg && (
            <p className="text-red-400 text-sm">{errorMsg}</p>
          )}

          <button
            type="submit"
            disabled={status === 'loading'}
            className="w-full py-4 rounded-xl bg-green-600 hover:bg-green-500
                       text-white font-semibold text-base min-h-[52px]
                       disabled:opacity-50 transition-colors"
          >
            {status === 'loading' ? 'Loading…' : mode === 'magic' ? 'Send Magic Link' : mode === 'signup' ? 'Create Account' : 'Sign In'}
          </button>
        </form>

        {mode === 'password' && (
          <button
            type="button"
            onClick={handleResetPassword}
            className="w-full text-center text-gray-500 text-xs mt-4 underline"
          >
            Forgot password? / Set password for magic link account
          </button>
        )}

        {mode === 'magic' && (
          <p className="text-center text-xs text-gray-600 mt-6">
            No password needed — we'll email you a link.
          </p>
        )}
      </div>
    </div>
  )
}
