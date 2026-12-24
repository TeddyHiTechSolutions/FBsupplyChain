import React, { useState } from 'react';
import { apiRequest } from '../api/client';
import { useAuth, type AuthUser } from '../context/AuthContext';

export function AuthPage() {
  const { initialized, requiresPasscode, completeAuth } = useAuth();
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Login state
  const [loginEmail, setLoginEmail] = useState('teddyhitech@gmail.com');
  const [loginPassword, setLoginPassword] = useState('Admin1234!');

  // First-run bootstrap state
  const [orgName, setOrgName] = useState('Fitsum Birhan');
  const [orgCode, setOrgCode] = useState('FB-EYE');
  const [currency, setCurrency] = useState('ETB');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passcode, setPasscode] = useState('');
  const [seedSampleHospital, setSeedSampleHospital] = useState(true);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{ accessToken: string; refreshToken?: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        skipAuth: true,
        body: { email: loginEmail, password: loginPassword },
      });
      await completeAuth(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleBootstrap(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{ accessToken: string; refreshToken?: string; user: AuthUser }>('/api/auth/bootstrap', {
        method: 'POST',
        skipAuth: true,
        body: {
          organizationName: orgName,
          organizationCode: orgCode.toUpperCase(),
          currency,
          fullName,
          email,
          password,
          passcode: requiresPasscode ? passcode : undefined,
          seedSampleHospital,
        },
      });
      await completeAuth(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen grid lg:grid-cols-2 bg-slate-50">
      {/* Left: Ophthalmology Facility Showcase */}
      <div className="relative hidden lg:flex flex-col justify-between bg-[#0F1E36] text-white p-10 overflow-hidden">
        <img
          src="/src/assets/images/eye_hospital_facility_1797461525525.jpg"
          alt="Modern ophthalmology hospital interior"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-35"
        />
        <div className="relative z-10 flex items-center gap-3">
          <svg viewBox="0 0 32 32" className="w-8 h-8" fill="none">
            <rect width="32" height="32" rx="6" fill="#1D4ED8" />
            <path
              d="M6 16C9.2 10.8 12.6 8.5 16 8.5C19.4 8.5 22.8 10.8 26 16C22.8 21.2 19.4 23.5 16 23.5C12.6 23.5 9.2 21.2 6 16Z"
              stroke="#FFFFFF"
              strokeWidth="1.8"
            />
            <circle cx="16" cy="16" r="3.5" fill="#FFFFFF" />
          </svg>
          <span className="text-lg font-bold tracking-tight">Fitsum Birhan Specialized Eye Hospital</span>
        </div>

        <div className="relative z-10 max-w-lg space-y-4">
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded bg-blue-500/20 text-blue-200 text-xs font-semibold">
            <span>Mekelle Main Branch</span>
          </div>
          <h1 className="text-3xl font-bold leading-tight text-balance">
            Comprehensive Ophthalmology Supply Chain, Pharmacy, Optical & Workshop Operations
          </h1>
          <p className="text-sm text-slate-200 leading-relaxed">
            Mekelle Main Branch surgical inventory control with strict FEFO batch traceability, three-way procurement matching,
            centralized department stock requests, optical lens lab integration, and double-entry financial accounting.
          </p>
          <div className="pt-2 flex items-center gap-4 text-xs text-slate-300">
            <span>Multi-Tenant Isolation</span>
            <span aria-hidden="true">·</span>
            <span>FEFO & Batch Ledger</span>
            <span aria-hidden="true">·</span>
            <span>Double-Entry GL</span>
          </div>
        </div>
      </div>

      {/* Right: First-Run Admin Claim or Staff Sign-In */}
      <div className="flex flex-col items-center justify-center p-4 sm:p-10">
        <div className="flex lg:hidden items-center gap-2.5 mb-5">
          <svg viewBox="0 0 32 32" className="w-8 h-8 shrink-0" fill="none">
            <rect width="32" height="32" rx="6" fill="#1D4ED8" />
            <path
              d="M6 16C9.2 10.8 12.6 8.5 16 8.5C19.4 8.5 22.8 10.8 26 16C22.8 21.2 19.4 23.5 16 23.5C12.6 23.5 9.2 21.2 6 16Z"
              stroke="#FFFFFF"
              strokeWidth="1.8"
            />
            <circle cx="16" cy="16" r="3.5" fill="#FFFFFF" />
          </svg>
          <span className="text-lg font-bold tracking-tight text-slate-900">OptiCare Enterprise ERP</span>
        </div>
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg p-5 sm:p-7 space-y-6">
          {initialized === false ? (
            <>
              <div>
                <h2 className="text-xl font-bold text-slate-900">Initial Hospital & Administrator Setup</h2>
                <p className="text-xs text-slate-600 mt-1">
                  Claim the Group Administrator account and initialize your multi-branch ophthalmology ERP workspace.
                </p>
              </div>

              {error && (
                <div className="p-3 bg-red-50 border border-red-200 rounded text-xs text-red-700 font-medium">{error}</div>
              )}

              <form onSubmit={handleBootstrap} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Hospital Organization Name</label>
                    <input
                      required
                      value={orgName}
                      onChange={(e) => setOrgName(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Org Code</label>
                    <input
                      required
                      value={orgCode}
                      onChange={(e) => setOrgCode(e.target.value.toUpperCase())}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Administrator Full Name</label>
                    <input
                      required
                      placeholder="Dr. Clara Mensah"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Base Currency</label>
                    <select
                      value={currency}
                      onChange={(e) => setCurrency(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                    >
                      <option value="USD">USD ($)</option>
                      <option value="EUR">EUR (€)</option>
                      <option value="GBP">GBP (£)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Administrator Email</label>
                  <input
                    required
                    type="email"
                    placeholder="admin@hospital.org"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Password (min 8 characters)</label>
                  <input
                    required
                    type="password"
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>

                {requiresPasscode && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Server Bootstrap Passcode</label>
                    <input
                      required
                      type="password"
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                )}

                <label className="flex items-start gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-md cursor-pointer">
                  <input
                    type="checkbox"
                    checked={seedSampleHospital}
                    onChange={(e) => setSeedSampleHospital(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-blue-700"
                  />
                  <span className="text-xs text-slate-700 leading-relaxed">
                    Populate realistic 3-branch ophthalmology dataset (6 warehouses, IOLs, eye drops with FEFO batches,
                    optical frames & lenses, suppliers, and opening accounting ledger).
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-50"
                >
                  {submitting ? 'Initializing Hospital ERP...' : 'Initialize Workspace & Sign In'}
                </button>
              </form>
            </>
          ) : (
            <>
              <div>
                <h2 className="text-xl font-bold text-slate-900">Sign In to OptiCare ERP</h2>
                <p className="text-xs text-slate-600 mt-1">
                  Enter your hospital staff credentials to access your authorized branches and warehouses.
                </p>
              </div>

              {error && (
                <div className="p-3 bg-red-50 border border-red-200 rounded text-xs text-red-700 font-medium">{error}</div>
              )}

              <div className="p-3 bg-blue-50/80 border border-blue-200 rounded-md text-xs text-blue-900 space-y-1.5">
                <div className="flex items-center justify-between font-semibold">
                  <span>Demo Administrator Account</span>
                  <button
                    type="button"
                    onClick={() => {
                      setLoginEmail('teddyhitech@gmail.com');
                      setLoginPassword('Admin1234!');
                    }}
                    className="text-[11px] px-2 py-0.5 bg-blue-600 hover:bg-blue-700 text-white rounded font-medium transition-colors"
                  >
                    Auto-Fill
                  </button>
                </div>
                <div className="text-slate-600 space-y-0.5 font-mono text-[11px]">
                  <div>Email: <span className="text-slate-900 font-semibold">teddyhitech@gmail.com</span></div>
                  <div>Password: <span className="text-slate-900 font-semibold">Admin1234!</span></div>
                </div>
              </div>

              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Work Email</label>
                  <input
                    required
                    type="email"
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
                  <input
                    required
                    type="password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-50"
                >
                  {submitting ? 'Signing In...' : 'Sign In'}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
