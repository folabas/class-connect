'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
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
  const [mode, setMode] = useState<Mode>('login');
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
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-6 px-6 py-12">
      <div className="text-center">
        <Link href="/" className="text-2xl font-semibold tracking-tight">
          ClassConnect
        </Link>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{mode === 'login' ? 'Sign in' : 'Create your account'}</CardTitle>
          <CardDescription>
            {mode === 'login'
              ? 'Use your email address or matric number.'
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
                <Label htmlFor="identifier">Email or matric number</Label>
                <Input id="identifier" name="identifier" autoComplete="username" placeholder={example} required {...invalid('identifier')} />
                <FieldError id="identifier-error" message={errors.identifier} />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="login-password">Password</Label>
                <Input id="login-password" name="password" type="password" autoComplete="current-password" required {...invalid('password')} />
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
                <Input id="signup-password" name="password" type="password" autoComplete="new-password" minLength={8} required {...invalid('password')} />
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
  );
}
