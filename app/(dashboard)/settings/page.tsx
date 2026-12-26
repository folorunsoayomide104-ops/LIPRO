import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { ThemeToggle } from '@/components/ThemeToggle';
import { ProfileEditor } from '@/components/dashboard/profile-editor';
import { ApiKeyEditor } from '@/components/dashboard/api-key-editor';
import { SignOutButton } from '@/components/dashboard/sign-out-button';
import { maskApiKey, ensureAiKeyColumns } from '@/lib/ai';

function formatDate(d: Date) {
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export default async function SettingsPage() {
  const session = await getSession();
  if (!session) redirect('/login');

  await ensureAiKeyColumns();

  const u = await prisma.user.findUnique({
    where: { id: session.userId },
    select: {
      id: true,
      email: true,
      fullName: true,
      role: true,
      createdAt: true,
      subscriptionTier: true,
      walletBalance: true,
      nvidiaApiKey: true,
      geminiApiKey: true,
      openaiApiKey: true,
      anthropicApiKey: true,
      xaiApiKey: true,
      university: true,
      faculty: true,
      department: true,
      level: true,
      semester: true,
      matricNumber: true,
    },
  });
  if (!u) redirect('/login');

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <h1 className="font-studio-display text-3xl tracking-tight text-studio-fg">Settings</h1>
      <p className="mt-1 text-sm text-studio-muted">Manage your profile and AI keys.</p>

      <div className="mt-8 flex flex-col gap-6">
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl bg-studio-surface p-5 shadow-studio-border">
            <p className="text-xs font-medium uppercase tracking-[0.16em] text-studio-subtle">Account</p>
            <p className="mt-2 text-sm font-medium text-studio-fg">{u.fullName}</p>
            <p className="mt-1 text-xs text-studio-muted">{u.email}</p>
            <p className="mt-1 text-xs text-studio-muted">{u.role}</p>
            <p className="mt-1 text-xs text-studio-subtle">Joined {formatDate(u.createdAt)}</p>
          </div>
          <div className="rounded-xl bg-studio-surface p-5 shadow-studio-border">
            <p className="text-xs font-medium uppercase tracking-[0.16em] text-studio-subtle">Plan &amp; balance</p>
            <p className="mt-2 text-sm font-medium text-studio-fg">{u.subscriptionTier}</p>
            <p className="mt-2 text-xs text-studio-subtle">Wallet: ₦{u.walletBalance.toLocaleString()}</p>
            <a href="/subscription" className="mt-1 inline-block text-xs text-studio-primary hover:underline">
              Change subscription
            </a>
          </div>
          <div className="rounded-xl bg-studio-surface p-5 shadow-studio-border">
            <p className="text-xs font-medium uppercase tracking-[0.16em] text-studio-subtle">Appearance</p>
            <p className="mt-2 text-sm font-medium text-studio-fg">Theme</p>
            <div className="mt-3">
              <ThemeToggle />
            </div>
          </div>
        </div>

        <section className="rounded-xl bg-studio-surface p-5 shadow-studio-border">
          <h2 className="font-studio-display text-xl tracking-tight text-studio-fg">Profile</h2>
          <p className="mt-1 text-sm text-studio-muted">Update your personal information.</p>
          <div className="mt-5">
            <ProfileEditor user={u} />
          </div>
        </section>

        <section className="rounded-xl bg-studio-surface p-5 shadow-studio-border">
          <h2 className="font-studio-display text-xl tracking-tight text-studio-fg">AI API keys</h2>
          <p className="mt-1 text-sm text-studio-muted">
            Add any key below. The app tries them in order: Gemini → ChatGPT → Grok → Claude → NVIDIA. Keys stay on your account only.
          </p>
          <div className="mt-6 flex flex-col gap-8">
            <ApiKeyEditor provider="gemini" hasKey={!!u.geminiApiKey} masked={u.geminiApiKey ? maskApiKey(u.geminiApiKey) : null} />
            <ApiKeyEditor provider="openai" hasKey={!!u.openaiApiKey} masked={u.openaiApiKey ? maskApiKey(u.openaiApiKey) : null} />
            <ApiKeyEditor provider="xai" hasKey={!!u.xaiApiKey} masked={u.xaiApiKey ? maskApiKey(u.xaiApiKey) : null} />
            <ApiKeyEditor provider="anthropic" hasKey={!!u.anthropicApiKey} masked={u.anthropicApiKey ? maskApiKey(u.anthropicApiKey) : null} />
            <ApiKeyEditor provider="nvidia" hasKey={!!u.nvidiaApiKey} masked={u.nvidiaApiKey ? maskApiKey(u.nvidiaApiKey) : null} />
          </div>
        </section>

        <section className="rounded-xl bg-studio-surface p-5 shadow-studio-border">
          <h2 className="font-studio-display text-xl tracking-tight text-studio-danger">Sign out</h2>
          <p className="mt-1 text-sm text-studio-muted">End your session and return to the sign-in page.</p>
          <div className="mt-5">
            <SignOutButton />
          </div>
        </section>
      </div>
    </div>
  );
}
