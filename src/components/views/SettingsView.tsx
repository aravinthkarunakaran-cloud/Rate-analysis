import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Cloud,
  Copy,
  Database,
  Download,
  HardDrive,
  LogOut,
  RefreshCw,
  Save,
  Trash2,
  Upload,
  UploadCloud,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { storageRepository, validateBackupPayload } from '../../db/database';
import { BackupPayload } from '../../types';
import {
  CURRENCY_OPTIONS,
  formatDateTimeShort,
  nowIso,
} from '../../utils/formatters';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Modal } from '../ui/Modal';
import { GoogleSignInButton } from '../ui/GoogleSignInButton';

export const SettingsView: React.FC = () => {
  const {
    settings,
    materials,
    labour,
    analyses,
    quotes,
    commercialProjects,
    purchaseOrders,
    payments,
    otherCosts,
    paymentRequests,
    pettyCashEntries,
    customColumns,
    cloudUser,
    isSigningIn,
    syncMode,
    workspaceMeta,
    switchWorkspace,
    activeWorkspaceId,
    isWorkspaceOwner,
    currentRole,
    canEdit,
    signInWithGoogle,
    signOutCloud,
    uploadLocalToCloud,
    inviteTeammate,
    removeInvitedEmail,
    setInvitedRole,
    setMemberRole,
    importAttachedWorkingSheet,
    updateSettings,
    buildBackupPayload,
    restoreBackupPayload,
    loadSampleDataset,
    clearAllData,
    pushToast,
  } = useApp();

  const [form, setForm] = useState(settings);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor');
  const [isInviting, setIsInviting] = useState(false);
  const [joinWorkspaceId, setJoinWorkspaceId] = useState('');
  const [joinWorkspaceError, setJoinWorkspaceError] = useState('');
  const [storageEst, setStorageEst] = useState<{ usageBytes: number; quotaBytes: number } | null>(
    null
  );
  const [pendingRestore, setPendingRestore] = useState<BackupPayload | null>(null);
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');
  const [restoreError, setRestoreError] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmSample, setConfirmSample] = useState(false);

  const backupInputRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  useEffect(() => {
    storageRepository.estimateStorageUsage().then(setStorageEst);
  }, [
    materials.length,
    labour.length,
    analyses.length,
    quotes.length,
    commercialProjects.length,
    purchaseOrders.length,
    payments.length,
    otherCosts.length,
    paymentRequests.length,
    pettyCashEntries.length,
  ]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await updateSettings(form);
    pushToast(syncMode === 'cloud' ? 'Settings saved and synced.' : 'Application settings saved locally.');
  };

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = inviteEmail.trim().toLowerCase();
    if (!cleaned) return;
    setIsInviting(true);
    try {
      await inviteTeammate(cleaned, inviteRole);
      setInviteEmail('');
    } finally {
      setIsInviting(false);
    }
  };

  const handleCopyWorkspaceId = () => {
    if (!activeWorkspaceId) return;
    void navigator.clipboard?.writeText(activeWorkspaceId);
    pushToast('Copied workspace ID to clipboard.', 'info');
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 500_000) {
      pushToast('Logo image must be under 500 KB.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setForm((prev) => ({ ...prev, companyLogoDataUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleDownloadBackup = async () => {
    const payload = buildBackupPayload();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `FitOutRate_Backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    await updateSettings({ ...settings, lastBackupAt: nowIso() });
    pushToast('Complete JSON backup downloaded.');
  };

  const handleBackupFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setRestoreError('');
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const res = validateBackupPayload(json);
      if (!res.valid || !res.payload) {
        setRestoreError(res.error || 'Invalid backup file.');
        return;
      }
      setPendingRestore(res.payload);
      setRestoreMode('merge');
    } catch {
      setRestoreError('Could not parse JSON backup file. Ensure it is a valid FitOutRate backup.');
    } finally {
      if (backupInputRef.current) backupInputRef.current.value = '';
    }
  };

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <div className="mx-auto max-w-[1160px] space-y-6 pb-10">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Settings & Data Management
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Manage real-time multi-user cloud sync, PDF branding, currency, decimal precision, local backups, and working-sheet imports.
        </p>
      </div>

      {/* Team & Real-Time Cloud Sync (Firebase Firestore) */}
      <section className="rounded-lg border border-slate-200 bg-white p-6 space-y-5">
        <div className="flex flex-col justify-between gap-2 border-b border-slate-100 pb-3 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <Cloud className="h-4 w-4 text-teal-700" />
            <h2 className="text-sm font-semibold text-slate-900">
              Team & Real-Time Cloud Sync (Free Spark Tier)
            </h2>
          </div>
          <span className="text-xs font-medium text-slate-600">
            {syncMode === 'cloud'
              ? `Live Sync · ${cloudUser?.email}`
              : 'Not signed in (Local IndexedDB)'}
          </span>
        </div>

        <p className="text-xs leading-relaxed text-slate-600">
          Signing in with Google automatically connects and streams your Material Library, Labour Library, Rate Analyses, and custom columns in real time across devices—no manual upload required. Invite teammates by Google email so multiple accounts edit the exact same shared workspace for free.
        </p>

        {cloudUser && workspaceMeta ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 rounded-md border border-slate-200 bg-slate-50 p-4 text-xs sm:grid-cols-3">
              <div>
                <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                  Active Workspace ID
                </div>
                <div className="mt-1 text-xs font-semibold text-slate-900">{workspaceMeta.name || activeWorkspaceId}</div>
                {(workspaceMeta.availableWorkspaces?.length || 0) >= 1 && (
                  <select aria-label="Switch workspace" value={workspaceMeta.workspaceId}
                    onChange={(e) => switchWorkspace(e.target.value)}
                    className="mt-1.5 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs">
                    {workspaceMeta.availableWorkspaces!.map((w) => (
                      <option key={w.id} value={w.id}>{w.name} · {w.memberCount} members{w.invited ? ' · invited' : ''}</option>
                    ))}
                  </select>
                )}
                <div className="mt-1 flex items-center gap-1.5">
                  <span className="truncate font-mono text-xs text-slate-900">
                    {activeWorkspaceId}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyWorkspaceId}
                    title="Copy workspace ID"
                    className="shrink-0 rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div>
                <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                  Your Role
                </div>
                <div className="mt-1 font-semibold text-slate-900">
                  {currentRole === 'owner'
                    ? 'Owner (Full Access)'
                    : currentRole === 'viewer'
                      ? 'Viewer (Read-Only)'
                      : 'Editor (Can Edit)'}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                  Connected Members
                </div>
                <div className="mt-1 flex items-center gap-1.5 font-mono font-semibold tabular-nums text-slate-900">
                  <Users className="h-3.5 w-3.5 text-teal-700" />
                  {workspaceMeta.memberIds.length}
                </div>
              </div>
            </div>

            {isWorkspaceOwner ? (
              <div className="space-y-3 rounded-md border border-slate-200 p-4">
                <div className="flex flex-col justify-between gap-1 sm:flex-row sm:items-center">
                  <h3 className="text-xs font-semibold text-slate-900">
                    Invite Teammates (Google Email)
                  </h3>
                  <span className="font-mono text-[11px] tabular-nums text-slate-500">
                    {workspaceMeta.invitedEmails.length} / 50 invited
                  </span>
                </div>
                <form onSubmit={handleInviteSubmit} className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="email"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="teammate@gmail.com"
                    required
                    className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-teal-700 focus:outline-none"
                  />
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as 'editor' | 'viewer')}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-800 focus:border-teal-700 focus:outline-none"
                    aria-label="Teammate role"
                  >
                    <option value="editor">Editor (Can Edit)</option>
                    <option value="viewer">Viewer (Read-Only)</option>
                  </select>
                  <button
                    type="submit"
                    disabled={isInviting || !inviteEmail.trim()}
                    className="inline-flex items-center justify-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    {isInviting ? 'Inviting…' : 'Invite Email'}
                  </button>
                </form>
                <p className="text-[11px] text-slate-500">
                  <strong>Editor</strong> can add, edit, and reconcile records. <strong>Viewer</strong> can inspect dashboards, registers, audit findings, and export reports without modifying data.
                </p>

                {workspaceMeta.invitedEmails.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      Invited Emails
                    </div>
                    <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                      {workspaceMeta.invitedEmails.map((email) => {
                        const isViewerInvite = (workspaceMeta.viewerEmails || []).includes(email);
                        return (
                          <div
                            key={email}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                          >
                            <span className="truncate font-medium text-slate-800">{email}</span>
                            <div className="flex items-center gap-2">
                              <select
                                value={isViewerInvite ? 'viewer' : 'editor'}
                                onChange={(e) => setInvitedRole(email, e.target.value as 'editor' | 'viewer')}
                                className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700"
                              >
                                <option value="editor">Editor</option>
                                <option value="viewer">View-Only</option>
                              </select>
                              <button
                                type="button"
                                onClick={() => removeInvitedEmail(email)}
                                className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 whitespace-nowrap shrink-0"
                              >
                                <X className="h-3 w-3" />
                                Remove
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {workspaceMeta.memberIds.filter((uid) => uid !== workspaceMeta.ownerId).length > 0 && (
                  <div className="space-y-1.5 pt-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      Joined Teammates (Live Role)
                    </div>
                    <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                      {workspaceMeta.memberIds
                        .filter((uid) => uid !== workspaceMeta.ownerId)
                        .map((uid) => {
                          const isViewerMember = (workspaceMeta.viewerIds || []).includes(uid);
                          const label = workspaceMeta.memberEmails?.[uid] || uid;
                          return (
                            <div
                              key={uid}
                              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                            >
                              <span className="truncate font-medium text-slate-800">{label}</span>
                              <select
                                value={isViewerMember ? 'viewer' : 'editor'}
                                onChange={(e) => setMemberRole(uid, e.target.value as 'editor' | 'viewer')}
                                className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                                  isViewerMember
                                    ? 'border-slate-300 bg-slate-100 text-slate-700'
                                    : 'border-teal-300 bg-teal-50 text-teal-900'
                                }`}
                              >
                                <option value="editor">Editor (Can Edit)</option>
                                <option value="viewer">Viewer (Read-Only)</option>
                              </select>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                {currentRole === 'viewer'
                  ? 'You have View-Only access to this shared workspace. You can browse dashboards, registers, audit findings, and export Excel/PDF reports. Ask the owner to switch your role to Editor to make changes.'
                  : 'You are collaborating live on this shared workspace as an Editor. Changes you make sync immediately to all connected team members.'}
              </div>
            )}
          </div>
        ) : cloudUser ? (
          <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
            Connecting to your live cloud workspace…
          </div>
        ) : null}

        {cloudUser && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const clean = joinWorkspaceId.trim();
              if (!clean || !/^[a-zA-Z0-9_-]{1,128}$/.test(clean)) {
                setJoinWorkspaceError('Enter a valid Workspace ID (letters, numbers, hyphens, underscores).');
                return;
              }
              setJoinWorkspaceError('');
              switchWorkspace(clean);
              setJoinWorkspaceId('');
            }}
            className="rounded-md border border-slate-200 bg-slate-50/70 p-3.5 space-y-2"
          >
            <div className="text-[11px] font-semibold text-slate-800">
              Join a Shared Workspace by ID
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={joinWorkspaceId}
                onChange={(e) => {
                  setJoinWorkspaceId(e.target.value);
                  if (joinWorkspaceError) setJoinWorkspaceError('');
                }}
                placeholder="Paste owner's Active Workspace ID…"
                className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs focus:border-teal-700 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!joinWorkspaceId.trim()}
                className="inline-flex items-center justify-center rounded-md border border-teal-700 bg-white px-3.5 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                Connect Workspace
              </button>
            </div>
            {joinWorkspaceError && (
              <p className="text-[11px] text-red-700">{joinWorkspaceError}</p>
            )}
            <p className="text-[11px] text-slate-500">
              If your invited email does not load the owner&apos;s data automatically, ask the owner to copy their <strong>Active Workspace ID</strong> above and paste it here.
            </p>
          </form>
        )}

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          {cloudUser ? (
            <>
              <button
                type="button"
                onClick={importAttachedWorkingSheet}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Import Attached Working Sheet (6 Items)
              </button>
              <button
                type="button"
                onClick={uploadLocalToCloud}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <UploadCloud className="h-3.5 w-3.5" />
                Re-sync Local to Cloud
              </button>
              <button
                type="button"
                onClick={signOutCloud}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </>
          ) : (
            <>
              <GoogleSignInButton
                onClick={signInWithGoogle}
                disabled={isSigningIn}
                label={isSigningIn ? 'Signing in…' : 'Sign in with Google for Live Sync'}
              />
              <button
                type="button"
                onClick={importAttachedWorkingSheet}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Import Attached Working Sheet (6 Items)
              </button>
            </>
          )}
        </div>
      </section>

      {/* Branding & Calculation Settings */}
      <form onSubmit={handleSaveSettings} className="rounded-lg border border-slate-200 bg-white p-6 space-y-5">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="text-sm font-semibold text-slate-900">Report Branding & Defaults</h2>
          {canEdit && (
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800"
            >
              <Save className="h-3.5 w-3.5" />
              Save Settings
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Company Name</label>
            <input
              type="text"
              value={form.companyName}
              onChange={(e) => setForm((p) => ({ ...p, companyName: e.target.value }))}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Default Report Title</label>
            <input
              type="text"
              value={form.defaultReportTitle}
              onChange={(e) => setForm((p) => ({ ...p, defaultReportTitle: e.target.value }))}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Company Address</label>
            <input
              type="text"
              value={form.companyAddress}
              onChange={(e) => setForm((p) => ({ ...p, companyAddress: e.target.value }))}
              placeholder="Displayed in PDF report header"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Default Prepared By</label>
            <input
              type="text"
              value={form.defaultPreparedBy}
              onChange={(e) => setForm((p) => ({ ...p, defaultPreparedBy: e.target.value }))}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-teal-700 focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Currency</label>
            <select
              value={form.currencyCode}
              onChange={(e) => {
                const chosen = CURRENCY_OPTIONS.find((c) => c.code === e.target.value);
                if (chosen) {
                  setForm((p) => ({
                    ...p,
                    currencyCode: chosen.code,
                    currencySymbol: chosen.symbol,
                  }));
                }
              }}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs focus:border-teal-700 focus:outline-none"
            >
              {CURRENCY_OPTIONS.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Decimal Precision</label>
            <select
              value={form.decimalPrecision}
              onChange={(e) =>
                setForm((p) => ({ ...p, decimalPrecision: parseInt(e.target.value, 10) }))
              }
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs focus:border-teal-700 focus:outline-none"
            >
              <option value={2}>2 decimals (e.g. 125.50)</option>
              <option value={3}>3 decimals (e.g. 125.500)</option>
              <option value={4}>4 decimals (e.g. 125.5000)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Default Quote GST (%)
            </label>
            <input
              type="number"
              min={0}
              max={100}
              step={0.5}
              value={form.defaultQuoteGstRate ?? 18}
              onChange={(e) => {
                const val = parseFloat(e.target.value);
                setForm((p) => ({
                  ...p,
                  defaultQuoteGstRate: Number.isFinite(val) ? Math.min(100, Math.max(0, val)) : 0,
                }));
              }}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Company Logo (PDF)</label>
            <div className="flex items-center gap-2">
              <input
                ref={logoInputRef}
                type="file"
                accept="image/png,image/jpeg"
                onChange={handleLogoUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => logoInputRef.current?.click()}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {form.companyLogoDataUrl ? 'Replace Logo' : 'Upload PNG/JPG'}
              </button>
              {form.companyLogoDataUrl && (
                <button
                  type="button"
                  onClick={() => setForm((p) => ({ ...p, companyLogoDataUrl: '' }))}
                  className="text-xs text-red-700 hover:underline"
                >
                  Remove
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Default Commercial Cost Basis (Project Margin)
            </label>
            <select
              value={form.defaultCommercialCostBasis ?? 'excl_gst'}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  defaultCommercialCostBasis: e.target.value as 'excl_gst' | 'incl_gst',
                }))
              }
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs focus:border-teal-700 focus:outline-none"
            >
              <option value="excl_gst">Before GST (Recommended when GST is recoverable)</option>
              <option value="incl_gst">Including GST (When GST is a project cost)</option>
            </select>
            <p className="mt-1 text-[11px] text-slate-500">
              Can be overridden per project in the Project Register.
            </p>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Default Payment Request & Outstanding Basis
            </label>
            <select
              value={form.defaultPaymentRequestBasis ?? 'incl_gst'}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  defaultPaymentRequestBasis: e.target.value as 'excl_gst' | 'incl_gst',
                }))
              }
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs focus:border-teal-700 focus:outline-none"
            >
              <option value="incl_gst">Including GST (Recommended for vendor payable amounts)</option>
              <option value="excl_gst">Before GST (Excl. tax basis)</option>
            </select>
            <p className="mt-1 text-[11px] text-slate-500">
              Can be switched per payment request or report view.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 pt-1 text-xs text-slate-700">
          <input
            id="sig-toggle"
            type="checkbox"
            checked={form.includeSignatureBlock}
            onChange={(e) =>
              setForm((p) => ({ ...p, includeSignatureBlock: e.target.checked }))
            }
            className="accent-teal-700"
          />
          <label htmlFor="sig-toggle">Include Prepared By / Checked By / Approved By signature block on PDF exports</label>
        </div>
      </form>

      {/* IndexedDB Backup & Restore */}
      <section className="rounded-lg border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex flex-col justify-between gap-2 border-b border-slate-100 pb-3 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-slate-500" />
            <h2 className="text-sm font-semibold text-slate-900">
              Browser-Local Storage (IndexedDB) & Backups
            </h2>
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums">
            {materials.length} mat · {labour.length} lab · {analyses.length} analyses ·{' '}
            {quotes.length} quotes · {commercialProjects.length} projects ·{' '}
            {purchaseOrders.length} POs · {payments.length} pay · {otherCosts.length} costs ·{' '}
            {pettyCashEntries.length} petty cash · {paymentRequests.length} PRs · {customColumns.length} custom cols
            {storageEst ? ` · ${formatBytes(storageEst.usageBytes)} used` : ''}
          </div>
        </div>

        <div className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <p className="leading-relaxed">
            {syncMode === 'cloud' ? (
              <>
                <strong>Offline Cache Enabled:</strong> Your rate libraries and analyses sync live with Firebase Firestore across all connected accounts, and this browser keeps an offline IndexedDB copy as a safety cache. Download periodic JSON backups for local archives.
              </>
            ) : (
              <>
                <strong>Local-Only Mode:</strong> When signed out, all data lives strictly in this browser’s IndexedDB and is not shared across devices. Sign in with Google above for automatic real-time multi-user cloud sync, or download periodic JSON backups.
              </>
            )}
            {settings.lastBackupAt && (
              <span className="ml-1 font-medium">
                Last backup: {formatDateTimeShort(settings.lastBackupAt)}.
              </span>
            )}
          </p>
        </div>

        {restoreError && (
          <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {restoreError}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleDownloadBackup}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            Download Full JSON Backup
          </button>

          <input
            ref={backupInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleBackupFileSelected}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => backupInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Upload className="h-3.5 w-3.5" />
            Restore from JSON Backup
          </button>

          <button
            type="button"
            onClick={() => setConfirmSample(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Load Sample Fit-Out Dataset
          </button>

          <button
            type="button"
            onClick={() => setConfirmClear(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-white px-3.5 py-2 text-xs font-medium text-red-700 hover:bg-red-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear All Data
          </button>
        </div>
      </section>

      {/* Comparison: Firestore vs Google Sheets & Other Options */}
      <section className="rounded-lg border border-slate-200 bg-white p-6 space-y-3">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <Database className="h-4 w-4 text-slate-500" />
          <h2 className="text-sm font-semibold text-slate-900">
            Database Notes: Firestore Cloud Sync vs. Google Sheets
          </h2>
        </div>
        <p className="text-xs leading-relaxed text-slate-600">
          This app now includes live <strong>Firebase Firestore</strong> synchronization (Spark Free Tier: 50k reads / 40k writes daily with offline persistence). You can also exchange data with Google Sheets at any time by exporting/importing `.xlsx` or `.csv` files directly from the Material Library, Labour Library, and Master Register.
        </p>
        <div className="grid grid-cols-1 gap-3 pt-1 text-xs md:grid-cols-2">
          <div className="rounded-md border border-teal-200 bg-teal-50/40 p-3.5">
            <div className="font-semibold text-teal-900">Active: Firebase Firestore (Free Spark Tier)</div>
            <p className="mt-1 text-slate-700">
              Real-time sync across laptops, tablets, and phones with offline caching, strict security rules, and zero cell-overwrite conflicts during simultaneous editing.
            </p>
          </div>
          <div className="rounded-md border border-slate-200 p-3.5">
            <div className="font-semibold text-slate-900">Optional Workflow: Google Sheets via Excel/CSV</div>
            <p className="mt-1 text-slate-600">
              Best for sharing summary BoQ tables with external stakeholders. Export `.xlsx`/`.csv` to Google Drive or import updated price lists back using column mapping.
            </p>
          </div>
        </div>
      </section>

      {/* Restore Confirmation Modal */}
      <Modal
        open={Boolean(pendingRestore)}
        onClose={() => setPendingRestore(null)}
        title="Restore JSON Backup"
        subtitle={
          pendingRestore
            ? `Exported ${formatDateTimeShort(pendingRestore.exportedAt)} · ${pendingRestore.materials.length} materials, ${pendingRestore.labour.length} labour, ${pendingRestore.analyses.length} analyses, ${pendingRestore.quotes?.length ?? 0} quotes, ${pendingRestore.commercialProjects?.length ?? 0} projects, ${pendingRestore.purchaseOrders?.length ?? 0} POs, ${pendingRestore.payments?.length ?? 0} payments, ${pendingRestore.otherCosts?.length ?? 0} costs, ${pendingRestore.pettyCashEntries?.length ?? 0} petty cash, ${pendingRestore.paymentRequests?.length ?? 0} payment requests`
            : ''
        }
        maxWidth="max-w-lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setPendingRestore(null)}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={async () => {
                if (pendingRestore) {
                  await restoreBackupPayload(pendingRestore, restoreMode);
                  setPendingRestore(null);
                }
              }}
              className="rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800"
            >
              Confirm Restore
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs text-slate-700">
          <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-slate-200 p-3 hover:bg-slate-50">
            <input
              type="radio"
              name="restore-mode"
              checked={restoreMode === 'merge'}
              onChange={() => setRestoreMode('merge')}
              className="mt-0.5 accent-teal-700"
            />
            <div>
              <div className="font-semibold text-slate-900">Merge Safely (Recommended)</div>
              <p className="mt-0.5 text-slate-500">
                Adds only new records from the backup without overwriting your existing local records.
              </p>
            </div>
          </label>
          <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-slate-200 p-3 hover:bg-slate-50">
            <input
              type="radio"
              name="restore-mode"
              checked={restoreMode === 'replace'}
              onChange={() => setRestoreMode('replace')}
              className="mt-0.5 accent-teal-700"
            />
            <div>
              <div className="font-semibold text-red-700">Replace Entire Workspace</div>
              <p className="mt-0.5 text-slate-500">
                Clears current local data and replaces it completely with this backup file.
              </p>
            </div>
          </label>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmSample}
        onCancel={() => setConfirmSample(false)}
        onConfirm={async () => {
          await loadSampleDataset();
          setConfirmSample(false);
        }}
        title="Load Sample Fit-Out Dataset?"
        message="This will replace the current workspace with the sample interior fit-out dataset (Marble Flooring, Drywall Partition, Rockwool Insulation, Aluminium Framework, Painting, and Electrical). Download a backup first if you want to keep existing records."
        confirmLabel="Load Sample Data"
        destructive={false}
      />

      <ConfirmDialog
        open={confirmClear}
        onCancel={() => setConfirmClear(false)}
        onConfirm={async () => {
          await clearAllData();
          setConfirmClear(false);
        }}
        title="Clear All Local Workspace Data?"
        message="This permanently removes all materials, labour rates, rate analyses, quotes, commercial projects, POs, payments, other project costs, petty cash entries, payment requests, and custom columns stored in this browser's IndexedDB. This action cannot be undone unless you have a JSON backup."
        confirmLabel="Clear Everything"
      />
    </div>
  );
};
