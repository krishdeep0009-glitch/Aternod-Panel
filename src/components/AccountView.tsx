import React, { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { UserPublic } from '../../shared/types.ts';

interface AccountViewProps {
  user: UserPublic;
  onUserUpdated: (token: string, user: UserPublic) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function AccountView({ user, onUserUpdated, onNotify }: AccountViewProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newUsername, setNewUsername] = useState(user.username);
  const [newEmail, setNewEmail] = useState(user.email);
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.changeCredentials({
        currentPassword,
        newUsername,
        newEmail,
        newPassword: newPassword.trim() ? newPassword : undefined,
      });
      onUserUpdated(res.token, res.user);
      setCurrentPassword('');
      setNewPassword('');
      onNotify('Account details updated');
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-2xl mx-auto py-4 space-y-6">
      <div>
        <div className="text-xs font-mono text-slate-400">Account Settings</div>
        <h1 className="font-display text-3xl font-bold text-slate-50 mt-1">My Account</h1>
      </div>

      <div className="obsidian-panel rounded-xl p-5 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
        <div>
          <div className="text-slate-500">Username</div>
          <div className="font-mono text-slate-100 mt-1">{user.username}</div>
        </div>
        <div>
          <div className="text-slate-500">Account Tier</div>
          <div className="font-mono text-slate-100 mt-1 capitalize">
            {user.role === 'admin' ? 'Administrator (Owner)' : 'Free Tier'}
          </div>
        </div>
        <div>
          <div className="text-slate-500">Registered IP</div>
          <div className="font-mono text-slate-100 mt-1 tabular-nums">{user.registeredIp}</div>
        </div>
      </div>

      <form onSubmit={handleSave} className="obsidian-panel rounded-xl p-6 space-y-5">
        <div className="flex items-center gap-2 text-sm font-display font-semibold text-slate-100">
          <KeyRound className="w-4 h-4 text-teal-400" />
          <span>Update Credentials</span>
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Current Password
            </label>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Enter current password"
              className="w-full px-3.5 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-slate-100 focus:outline-none focus:border-teal-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Username</label>
            <input
              type="text"
              required
              minLength={3}
              maxLength={24}
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-slate-100 focus:outline-none focus:border-teal-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Email Address</label>
            <input
              type="email"
              required
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-slate-100 focus:outline-none focus:border-teal-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              New Password (leave blank to keep current)
            </label>
            <input
              type="password"
              minLength={5}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Minimum 5 characters"
              className="w-full px-3.5 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-slate-100 focus:outline-none focus:border-teal-500"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap"
        >
          {saving ? 'Saving...' : 'Save Account Changes'}
        </button>
      </form>
    </div>
  );
}
