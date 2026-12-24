import React, { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';

export function OrganizationPage() {
  const { orgSummary, refreshOrgSummary } = useAuth();
  const [branchCode, setBranchCode] = useState('');
  const [branchName, setBranchName] = useState('');
  const [docPrefix, setDocPrefix] = useState('');
  const [managerName, setManagerName] = useState('');

  const [deptBranchId, setDeptBranchId] = useState('');
  const [deptCode, setDeptCode] = useState('');
  const [deptName, setDeptName] = useState('');
  const [deptType, setDeptType] = useState('OPD');
  const [msg, setMsg] = useState('');

  const createBranch = useMutation({
    mutationFn: () =>
      apiRequest('/api/org/branches', {
        method: 'POST',
        body: { code: branchCode, name: branchName, docPrefix, managerName },
      }),
    onSuccess: async () => {
      setBranchCode('');
      setBranchName('');
      setDocPrefix('');
      setManagerName('');
      setMsg('Branch registered successfully.');
      await refreshOrgSummary();
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const createDept = useMutation({
    mutationFn: () =>
      apiRequest('/api/org/departments', {
        method: 'POST',
        body: {
          branchId: deptBranchId || orgSummary?.branches[0]?.id,
          code: deptCode,
          name: deptName,
          deptType,
        },
      }),
    onSuccess: async () => {
      setDeptCode('');
      setDeptName('');
      setMsg('Clinical department created.');
      await refreshOrgSummary();
    },
    onError: (e: Error) => setMsg(e.message),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Organization, Branches & Clinical Departments</h1>
        <p className="text-xs text-slate-600 mt-0.5">
          {orgSummary?.organization.name} ({orgSummary?.organization.code}) · Costing Policy:{' '}
          {orgSummary?.organization.costing_method}
        </p>
      </div>

      {msg && <div className="p-3 bg-blue-50 border border-blue-200 rounded text-xs text-blue-900">{msg}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Register Branch */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">Register Hospital Branch</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createBranch.mutate();
            }}
            className="grid grid-cols-1 sm:grid-cols-2 gap-3"
          >
            <input
              required
              placeholder="Code (e.g. BR-EAST)"
              value={branchCode}
              onChange={(e) => setBranchCode(e.target.value.toUpperCase())}
              className="px-3 py-2 text-xs border border-slate-300 rounded-md font-mono"
            />
            <input
              required
              placeholder="Doc Prefix (e.g. EA)"
              value={docPrefix}
              onChange={(e) => setDocPrefix(e.target.value.toUpperCase())}
              className="px-3 py-2 text-xs border border-slate-300 rounded-md font-mono"
            />
            <input
              required
              placeholder="Branch Name"
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              className="sm:col-span-2 px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
            <input
              placeholder="Branch Manager"
              value={managerName}
              onChange={(e) => setManagerName(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
            <button
              type="submit"
              disabled={createBranch.isPending}
              className="px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-md hover:bg-blue-800"
            >
              Add Branch
            </button>
          </form>
        </div>

        {/* Register Department */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">Add Clinical Department</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createDept.mutate();
            }}
            className="grid grid-cols-1 sm:grid-cols-2 gap-3"
          >
            {orgSummary?.branches && orgSummary.branches.length > 1 ? (
              <select
                value={deptBranchId || orgSummary?.branches[0]?.id || ''}
                onChange={(e) => setDeptBranchId(e.target.value)}
                className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                {orgSummary.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            ) : (
              <div className="px-3 py-2 text-xs border border-slate-200 rounded-md bg-slate-50 text-slate-700 font-medium truncate">
                {orgSummary?.branches[0]?.name || 'Mekelle Main Branch'}
              </div>
            )}
            <select
              value={deptType}
              onChange={(e) => setDeptType(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="OPD">OPD (Outpatient Department)</option>
              <option value="OT">OR (Operating Room)</option>
              <option value="OPTICAL">Optical Shop</option>
              <option value="PHARMACY">Pharmacy</option>
              <option value="HOUSEKEEPING">Housekeeping</option>
              <option value="FINANCE_ADMIN">Finance and Administration</option>
              <option value="CARD_ROOM">Card Room</option>
              <option value="SECURITY">Security</option>
            </select>
            <input
              required
              placeholder="Dept Code (e.g. OPD-01)"
              value={deptCode}
              onChange={(e) => setDeptCode(e.target.value.toUpperCase())}
              className="px-3 py-2 text-xs border border-slate-300 rounded-md font-mono"
            />
            <input
              required
              placeholder="Department Name"
              value={deptName}
              onChange={(e) => setDeptName(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
            <button
              type="submit"
              disabled={createDept.isPending}
              className="sm:col-span-2 px-4 py-2 bg-slate-900 text-white text-xs font-semibold rounded-md hover:bg-slate-800"
            >
              Create Department
            </button>
          </form>
        </div>
      </div>

      {/* Branches & Departments Directory */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 text-sm font-semibold text-slate-900">
            Hospital Facility & Branch ({orgSummary?.branches.length || 0})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="px-4 py-2 whitespace-nowrap">Code</th>
                  <th className="px-4 py-2 whitespace-nowrap">Name</th>
                  <th className="px-4 py-2 whitespace-nowrap">Doc Prefix</th>
                  <th className="px-4 py-2 whitespace-nowrap">Manager</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orgSummary?.branches.map((b) => (
                  <tr key={b.id}>
                    <td className="px-4 py-2.5 font-mono whitespace-nowrap">{b.code}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">
                      {b.name} {b.is_head_office ? '· Head Office' : ''}
                    </td>
                    <td className="px-4 py-2.5 font-mono whitespace-nowrap">{b.doc_prefix}</td>
                    <td className="px-4 py-2.5 text-slate-600">{b.manager_name || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 text-sm font-semibold text-slate-900">
            Clinical Departments ({orgSummary?.departments.length || 0})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="px-4 py-2 whitespace-nowrap">Code</th>
                  <th className="px-4 py-2 whitespace-nowrap">Department</th>
                  <th className="px-4 py-2 whitespace-nowrap">Branch</th>
                  <th className="px-4 py-2 whitespace-nowrap">Specialty</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orgSummary?.departments.map((d) => (
                  <tr key={d.id}>
                    <td className="px-4 py-2.5 font-mono whitespace-nowrap">{d.code}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">{d.name}</td>
                    <td className="px-4 py-2.5 text-slate-600">{d.branch_name}</td>
                    <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">{d.dept_type}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
