'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { HugeiconsIcon } from '@hugeicons/react';
import { ArrowLeft01Icon, EyeIcon, EyeOffIcon } from '@hugeicons/core-free-icons';
import { AppFooter } from '@/components/AppFooter';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { ApiError, apiGet, type Institution } from '@/lib/api';
import { useAuth } from '@/providers/AuthProvider';
import { postLoginPath } from '@/components/RequireAuth';

type Mode = 'login' | 'signup';
type FieldErrors = Record<string, string>;

/** Mirrors the backend's normalisation so the preview matches what is stored. */
function normalizeMatric(value: string) {
  return value.trim().toUpperCase().replace(/\s*\/\s*/g, '/');
}

function FieldError({ message, id }: { message?: string; id: string }) {
  if (!message) return null;
  return (
    <p id={id} className="text-sm text-destructive">
      {message}
    </p>
  );
}

export default function AuthPage() {
  const router = useRouter();
  const { state, login, register } = useAuth();
  const [mode, setMode] = useState<Mode>(() => {
    if (typeof window === 'undefined') return 'login';
    return new URLSearchParams(window.location.search).get('mode') === 'signup' ? 'signup' : 'login';
  });
  const [showPassword, setShowPassword] = useState(false);
  const [institution, setInstitution] = useState<Institution | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [matricInput, setMatricInput] = useState('');

  // Already signed in: go straight to the account page.
  useEffect(() => {
    if (state.status === 'authenticated') router.replace(postLoginPath());
  }, [state.status, router]);

  useEffect(() => {
    apiGet<Institution>('/api/institution')
      .then(setInstitution)
      .catch(() => setFormError('Could not load the department list. Is the server running?'));
  }, []);

  const switchMode = (next: Mode) => {
    setMode(next);
    setErrors({});
    setFormError(null);
  };

  const handleError = (error: unknown) => {
    if (error instanceof ApiError) {
      setErrors(error.fields);
      setFormError(Object.keys(error.fields).length ? null : error.message);
    } else {
      setFormError('Something went wrong. Please try again.');
    }
  };

  async function onLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSubmitting(true);
    setErrors({});
    setFormError(null);
    try {
      const user = await login(String(form.get('identifier') ?? ''), String(form.get('password') ?? ''));
      toast.success(`Welcome back, ${user.fullName.split(' ')[0]}`);
      router.replace(postLoginPath());
    } catch (error) {
      handleError(error);
    } finally {
      setSubmitting(false);
    }
  }

  async function onSignup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSubmitting(true);
    setErrors({});
    setFormError(null);
    try {
      const user = await register({
        fullName: String(form.get('fullName') ?? ''),
        email: String(form.get('email') ?? ''),
        password: String(form.get('password') ?? ''),
        matricNumber: String(form.get('matricNumber') ?? ''),
        department: String(form.get('department') ?? ''),
      });
      toast.success(`Account created. Welcome, ${user.fullName.split(' ')[0]}`);
      router.replace(postLoginPath());
    } catch (error) {
      handleError(error);
    } finally {
      setSubmitting(false);
    }
  }

  const example = institution?.matric.example ?? 'LCU/UG/23/25792';
  const matricPattern = institution ? new RegExp(institution.matric.pattern) : null;
  const normalizedMatric = normalizeMatric(matricInput);
  const matricLooksValid = matricPattern ? matricPattern.test(normalizedMatric) : true;

  const invalid = (field: string) => (errors[field] ? { 'aria-invalid': true, 'aria-describedby': `${field}-error` } : {});

  return (
    <div className="flex min-h-screen flex-col bg-white text-neutral-950">
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 px-6 py-10">
        <div>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-neutral-500 transition-colors hover:text-neutral-950"
          >
            <HugeiconsIcon icon={ArrowLeft01Icon} size={16} />
            <span>Back</span>
          </Link>
        </div>

        <div className="flex flex-col items-center text-center">
          <Link href="/" className="mb-1.5 inline-flex items-center">
            <Image
              src="/brand/klass-wordmark.png"
              alt="KLASS"
              width={120}
              height={34}
              className="h-8 w-auto object-contain"
            />
          </Link>
          <p className="text-xs font-medium tracking-wide text-neutral-500">Video Conferencing for Students</p>
        </div>

        <Card className="border-neutral-200 bg-white shadow-xs">
          <CardHeader>
            <CardTitle className="text-neutral-950">{mode === 'login' ? 'Sign in' : 'Create your account'}</CardTitle>
            <CardDescription className="text-neutral-500">
              {mode === 'login'
                ? 'Enter your email address and password to continue.'
                : 'Your name, department and matric number are used for class attendance.'}
            </CardDescription>
          </CardHeader>
        <CardContent>
          {formError && (
            <p role="alert" className="mb-4 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {formError}
            </p>
          )}

          {mode === 'login' ? (
            <form key="login" onSubmit={onLogin} className="flex flex-col gap-4" noValidate>
              <div className="flex flex-col gap-2">
                <Label htmlFor="identifier">Email</Label>
                <Input
                  id="identifier"
                  name="identifier"
                  type="email"
                  autoComplete="email"
                  placeholder="you@university.edu"
                  required
                  {...invalid('identifier')}
                />
                <FieldError id="identifier-error" message={errors.identifier} />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="login-password">Password</Label>
                <div className="relative">
                  <Input
                    id="login-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    className="pr-10"
                    required
                    {...invalid('password')}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700"
                  >
                    <HugeiconsIcon icon={showPassword ? EyeOffIcon : EyeIcon} size={17} />
                  </button>
                </div>
                <FieldError id="password-error" message={errors.password} />
              </div>
              <Button type="submit" disabled={submitting}>
                {submitting ? 'Signing in…' : 'Sign in'}
              </Button>
            </form>
          ) : (
            <form key="signup" onSubmit={onSignup} className="flex flex-col gap-4" noValidate>
              <div className="flex flex-col gap-2">
                <Label htmlFor="fullName">Full name</Label>
                <Input id="fullName" name="fullName" autoComplete="name" required {...invalid('fullName')} />
                <FieldError id="fullName-error" message={errors.fullName} />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="matricNumber">Matric number</Label>
                <Input
                  id="matricNumber"
                  name="matricNumber"
                  autoComplete="off"
                  autoCapitalize="characters"
                  placeholder={example}
                  value={matricInput}
                  onChange={(e) => setMatricInput(e.target.value)}
                  required
                  {...invalid('matricNumber')}
                />
                {errors.matricNumber ? (
                  <FieldError id="matricNumber-error" message={errors.matricNumber} />
                ) : matricInput && !matricLooksValid ? (
                  <p className="text-sm text-amber-600">Should look like {example}</p>
                ) : matricInput && normalizedMatric !== matricInput ? (
                  <p className="text-sm text-muted-foreground">Will be saved as {normalizedMatric}</p>
                ) : null}
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="department">Department</Label>
                <NativeSelect id="department" name="department" defaultValue="" required disabled={!institution} {...invalid('department')}>
                  <option value="" disabled>
                    {institution ? 'Choose your department' : 'Loading…'}
                  </option>
                  {institution?.departments.map((d) => (
                    <option key={d.code} value={d.code}>
                      {d.name}
                    </option>
                  ))}
                </NativeSelect>
                <FieldError id="department-error" message={errors.department} />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="email">Email</Label>
                <Input id="email" name="email" type="email" autoComplete="email" required {...invalid('email')} />
                <FieldError id="email-error" message={errors.email} />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="signup-password">Password</Label>
                <div className="relative">
                  <Input
                    id="signup-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    minLength={8}
                    className="pr-10"
                    required
                    {...invalid('password')}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700"
                  >
                    <HugeiconsIcon icon={showPassword ? EyeOffIcon : EyeIcon} size={17} />
                  </button>
                </div>
                {errors.password ? (
                  <FieldError id="password-error" message={errors.password} />
                ) : (
                  <p className="text-sm text-muted-foreground">At least 8 characters.</p>
                )}
              </div>

              <Button type="submit" disabled={submitting || !institution}>
                {submitting ? 'Creating account…' : 'Create account'}
              </Button>
            </form>
          )}

          <p className="mt-6 text-center text-sm text-muted-foreground">
            {mode === 'login' ? (
              <>
                New here?{' '}
                <button type="button" className="font-medium text-foreground underline underline-offset-4" onClick={() => switchMode('signup')}>
                  Create an account
                </button>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <button type="button" className="font-medium text-foreground underline underline-offset-4" onClick={() => switchMode('login')}>
                  Sign in
                </button>
              </>
            )}
          </p>
        </CardContent>
      </Card>
      </main>
      <AppFooter />
    </div>
  );
}
