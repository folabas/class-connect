'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { HugeiconsIcon } from '@hugeicons/react';
import { ArrowLeft01Icon, Logout01Icon } from '@hugeicons/core-free-icons';
import { AppFooter } from '@/components/AppFooter';
import { RequireAuth } from '@/components/RequireAuth';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { ApiError, apiGet, apiRequest, type Institution, type User } from '@/lib/api';
import { avatarClassName, usePreferences, type AvatarStyle } from '@/lib/preferences';
import { useAuth } from '@/providers/AuthProvider';

const AVATAR_STYLES: { id: AvatarStyle; label: string }[] = [
  { id: 'solid', label: 'Classic Black' },
  { id: 'slate', label: 'Soft Slate' },
  { id: 'outline', label: 'Minimal Outline' },
];

export default function AccountPage() {
  return (
    <RequireAuth>
      {({ user, token }) => <AccountContent user={user} token={token} />}
    </RequireAuth>
  );
}

function AccountContent({ user, token }: { user: User; token: string }) {
  const router = useRouter();
  const { updateUser, logout } = useAuth();
  const { prefs, updatePref } = usePreferences();

  const [institution, setInstitution] = useState<Institution | null>(null);
  const [fullName, setFullName] = useState(user.fullName);
  const [department, setDepartment] = useState(user.department);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileErrors, setProfileErrors] = useState<Record<string, string>>({});

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordErrors, setPasswordErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    apiGet<Institution>('/api/institution')
      .then(setInstitution)
      .catch(() => undefined);
  }, []);

  const initials = user.fullName
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  const departmentName = institution?.departments.find((d) => d.code === user.department)?.name ?? user.department;

  async function onSaveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingProfile(true);
    setProfileErrors({});
    try {
      const { user: updated } = await apiRequest<{ user: User }>('/api/auth/me', {
        method: 'PATCH',
        token,
        body: { fullName, department },
      });
      updateUser(updated);
      toast.success('Profile updated');
    } catch (error) {
      if (error instanceof ApiError) {
        setProfileErrors(error.fields);
        if (!Object.keys(error.fields).length) toast.error(error.message);
      } else {
        toast.error('Could not update profile.');
      }
    } finally {
      setSavingProfile(false);
    }
  }

  async function onChangePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPasswordErrors({});
    if (newPassword !== confirmPassword) {
      setPasswordErrors({ confirmPassword: 'Passwords do not match' });
      return;
    }
    setSavingPassword(true);
    try {
      await apiRequest('/api/auth/password', {
        method: 'POST',
        token,
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.success('Password updated');
    } catch (error) {
      if (error instanceof ApiError) {
        setPasswordErrors(error.fields);
        if (!Object.keys(error.fields).length) toast.error(error.message);
      } else {
        toast.error('Could not update password.');
      }
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-white text-neutral-950">
      <header className="sticky top-0 z-20 border-b border-neutral-200 bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-6">
          <Link
            href="/classes"
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-sm font-medium text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-950"
          >
            <HugeiconsIcon icon={ArrowLeft01Icon} size={18} />
            <span>Back</span>
          </Link>
          <span className="text-sm font-medium text-neutral-500">Profile & Settings</span>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-6 py-10">
        {/* Identity Hero Card */}
        <div className="flex flex-col justify-between gap-5 rounded-2xl border border-neutral-200 bg-neutral-50/60 p-6 sm:flex-row sm:items-center">
          <div className="flex items-center gap-4">
            <div
              className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-full border text-lg font-semibold transition-colors ${avatarClassName(prefs.avatarStyle)}`}
            >
              {initials || 'K'}
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-xl font-semibold tracking-tight text-neutral-950">{user.fullName}</h1>
              <p className="truncate text-sm text-neutral-500">{user.email}</p>
              <p className="mt-1 text-xs text-neutral-400">
                {user.matricNumber} · {departmentName}
              </p>
            </div>
          </div>

          <Button
            variant="outline"
            className="h-10 gap-2 self-start rounded-full border-neutral-200 bg-white px-5 text-neutral-700 hover:border-red-200 hover:bg-red-50 hover:text-red-600 sm:self-auto"
            onClick={() => {
              logout();
              router.replace('/auth');
            }}
          >
            <HugeiconsIcon icon={Logout01Icon} size={16} />
            <span>Sign out</span>
          </Button>
        </div>

        {/* Account Details */}
        <Card className="border-neutral-200 bg-white shadow-xs">
          <CardHeader>
            <CardTitle className="text-base text-neutral-950">Account details</CardTitle>
            <CardDescription className="text-neutral-500">
              Update your name or department. These details appear on class attendance records.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onSaveProfile} className="flex flex-col gap-4" noValidate>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="profile-fullName">Full name</Label>
                  <Input
                    id="profile-fullName"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                    aria-invalid={Boolean(profileErrors.fullName)}
                  />
                  {profileErrors.fullName && <p className="text-xs text-destructive">{profileErrors.fullName}</p>}
                </div>

                <div className="flex flex-col gap-2">
                  <Label htmlFor="profile-department">Department</Label>
                  <NativeSelect
                    id="profile-department"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    disabled={!institution}
                    aria-invalid={Boolean(profileErrors.department)}
                  >
                    {institution ? (
                      institution.departments.map((d) => (
                        <option key={d.code} value={d.code}>
                          {d.name}
                        </option>
                      ))
                    ) : (
                      <option value={department}>{department}</option>
                    )}
                  </NativeSelect>
                  {profileErrors.department && <p className="text-xs text-destructive">{profileErrors.department}</p>}
                </div>
              </div>

              <div className="grid gap-4 rounded-xl border border-neutral-100 bg-neutral-50/70 p-4 sm:grid-cols-2">
                <div>
                  <p className="text-xs text-neutral-400">Email</p>
                  <p className="mt-0.5 truncate text-sm font-medium text-neutral-700">{user.email}</p>
                </div>
                <div>
                  <p className="text-xs text-neutral-400">Matric number</p>
                  <p className="mt-0.5 font-mono text-sm font-medium text-neutral-700">{user.matricNumber}</p>
                </div>
              </div>

              <div className="flex justify-end">
                <Button
                  type="submit"
                  disabled={savingProfile}
                  className="rounded-full bg-neutral-950 px-6 text-white hover:bg-neutral-800"
                >
                  {savingProfile ? 'Saving…' : 'Save changes'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Personalization */}
        <Card className="border-neutral-200 bg-white shadow-xs">
          <CardHeader>
            <CardTitle className="text-base text-neutral-950">Personalization</CardTitle>
            <CardDescription className="text-neutral-500">
              Customize your avatar badge and classroom experience on this device.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-6">
            <div className="flex flex-col gap-2.5">
              <Label>Avatar badge style</Label>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {AVATAR_STYLES.map((style) => {
                  const selected = prefs.avatarStyle === style.id;
                  return (
                    <button
                      key={style.id}
                      type="button"
                      onClick={() => {
                        updatePref('avatarStyle', style.id);
                        toast.success(`Avatar style set to ${style.label}`);
                      }}
                      className={`flex items-center gap-2.5 rounded-xl border p-3 text-left text-xs font-medium transition-all sm:text-sm ${
                        selected
                          ? 'border-neutral-950 bg-neutral-50 text-neutral-950 ring-1 ring-neutral-950'
                          : 'border-neutral-200 bg-white text-neutral-600 hover:border-neutral-300'
                      }`}
                    >
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold ${avatarClassName(style.id)}`}
                      >
                        {initials || 'K'}
                      </span>
                      <span className="truncate">{style.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="divide-y divide-neutral-100 rounded-xl border border-neutral-200">
              {[
                {
                  key: 'keyboardShortcuts' as const,
                  title: 'Classroom keyboard shortcuts',
                  desc: 'Use Space to expand controls, M for mic, and V for camera.',
                },
                {
                  key: 'showLiveTimer' as const,
                  title: 'Show live elapsed timer',
                  desc: 'Display session duration inside the floating room pill.',
                },
                {
                  key: 'joinMicMuted' as const,
                  title: 'Join classes with microphone muted',
                  desc: 'Keep your mic off until you choose to unmute.',
                },
                {
                  key: 'joinCamOff' as const,
                  title: 'Join classes with camera off',
                  desc: 'Save mobile data by keeping video disabled on entry.',
                },
              ].map((item) => {
                const checked = prefs[item.key];
                return (
                  <label
                    key={item.key}
                    className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5 transition-colors hover:bg-neutral-50/70"
                  >
                    <div>
                      <p className="text-sm font-medium text-neutral-900">{item.title}</p>
                      <p className="text-xs text-neutral-500">{item.desc}</p>
                    </div>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => updatePref(item.key, e.target.checked)}
                      className="h-4 w-4 accent-neutral-950"
                    />
                  </label>
                );
              })}
            </div>
          </CardContent>
        </Card>

        {/* Security / Change Password */}
        <Card className="border-neutral-200 bg-white shadow-xs">
          <CardHeader>
            <CardTitle className="text-base text-neutral-950">Security</CardTitle>
            <CardDescription className="text-neutral-500">Update your password to keep your account secure.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onChangePassword} className="flex flex-col gap-4" noValidate>
              <div className="flex flex-col gap-2">
                <Label htmlFor="currentPassword">Current password</Label>
                <Input
                  id="currentPassword"
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                  aria-invalid={Boolean(passwordErrors.currentPassword)}
                />
                {passwordErrors.currentPassword && (
                  <p className="text-xs text-destructive">{passwordErrors.currentPassword}</p>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="newPassword">New password</Label>
                  <Input
                    id="newPassword"
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                    aria-invalid={Boolean(passwordErrors.newPassword)}
                  />
                  {passwordErrors.newPassword && (
                    <p className="text-xs text-destructive">{passwordErrors.newPassword}</p>
                  )}
                </div>

                <div className="flex flex-col gap-2">
                  <Label htmlFor="confirmPassword">Confirm new password</Label>
                  <Input
                    id="confirmPassword"
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    aria-invalid={Boolean(passwordErrors.confirmPassword)}
                  />
                  {passwordErrors.confirmPassword && (
                    <p className="text-xs text-destructive">{passwordErrors.confirmPassword}</p>
                  )}
                </div>
              </div>

              <div className="flex justify-end">
                <Button
                  type="submit"
                  variant="outline"
                  disabled={savingPassword}
                  className="rounded-full border-neutral-200 px-6 text-neutral-900 hover:bg-neutral-50"
                >
                  {savingPassword ? 'Updating…' : 'Update password'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </main>

      <AppFooter />
    </div>
  );
}
