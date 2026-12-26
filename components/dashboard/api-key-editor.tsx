'use client';
import { useState } from 'react';
import { KeyRound, CheckCircle2, Loader2, Trash2, ExternalLink } from 'lucide-react';

export type ApiKeyProvider = 'nvidia' | 'gemini' | 'openai' | 'anthropic' | 'xai';

const META: Record<
  ApiKeyProvider,
  { title: string; blurb: string; placeholder: string; docsLabel: string; docsHref: string }
> = {
  gemini: {
    title: 'Google Gemini API key',
    blurb: 'Strong for quizzes and long PDFs. Free tier available from Google AI Studio.',
    placeholder: 'Paste Gemini API key (AIza…)',
    docsLabel: 'Get a Gemini key',
    docsHref: 'https://aistudio.google.com/apikey',
  },
  openai: {
    title: 'ChatGPT (OpenAI) API key',
    blurb: 'Use GPT models for question generation and study tools. Billed on your OpenAI account.',
    placeholder: 'Paste OpenAI API key (sk-…)',
    docsLabel: 'Get an OpenAI key',
    docsHref: 'https://platform.openai.com/api-keys',
  },
  anthropic: {
    title: 'Claude (Anthropic) API key',
    blurb: 'Claude models for high-quality exam questions and explanations.',
    placeholder: 'Paste Anthropic API key (sk-ant-…)',
    docsLabel: 'Get a Claude key',
    docsHref: 'https://console.anthropic.com/settings/keys',
  },
  xai: {
    title: 'Grok (xAI) API key',
    blurb: 'Grok models via the xAI API. Billed on your xAI account.',
    placeholder: 'Paste xAI API key',
    docsLabel: 'Get a Grok / xAI key',
    docsHref: 'https://console.x.ai/',
  },
  nvidia: {
    title: 'NVIDIA NIM API key',
    blurb: 'Optional backup provider. Used if the others are missing or fail.',
    placeholder: 'Paste NVIDIA NIM API key',
    docsLabel: 'Get an NVIDIA NIM key',
    docsHref: 'https://build.nvidia.com/',
  },
};

export function ApiKeyEditor({
  provider = 'nvidia',
  hasKey,
  masked,
}: {
  provider?: ApiKeyProvider;
  hasKey: boolean;
  masked?: string | null;
}) {
  const meta = META[provider];
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<'idle' | 'saved' | 'cleared'>('idle');
  const [error, setError] = useState('');
  const [configured, setConfigured] = useState(hasKey);
  const [displayMasked, setDisplayMasked] = useState(masked ?? null);

  const save = async (action: 'save' | 'clear') => {
    setSaving(true);
    setError('');
    setStatus('idle');
    try {
      const body = action === 'clear' ? { action: 'clear', provider } : { apiKey: value, provider };
      const res = await fetch('/api/settings/api-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || 'Failed to save API key');
      setValue('');
      if (action === 'clear') {
        setConfigured(false);
        setDisplayMasked(null);
        setStatus('cleared');
      } else {
        setConfigured(true);
        setDisplayMasked(data?.masked ?? null);
        setStatus('saved');
      }
    } catch (e: any) {
      setError(e?.message || 'Something went wrong');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="grid h-10 w-10 place-items-center rounded-lg bg-studio-elevated text-studio-primary shadow-studio-border">
          <KeyRound className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-studio-fg">{meta.title}</span>
            {configured ? (
              <span className="rounded-full bg-studio-primary/15 px-2.5 py-0.5 text-xs font-medium text-studio-primary">
                Configured{displayMasked ? ` · ${displayMasked}` : ''}
              </span>
            ) : (
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-400">
                Not configured
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-studio-subtle">{meta.blurb}</p>
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          type="password"
          placeholder={configured ? 'Paste a new key to replace…' : meta.placeholder}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-studio-border bg-studio-elevated px-3 py-2 text-sm text-studio-fg outline-none focus:border-studio-primary"
          autoComplete="off"
        />
        <div className="flex gap-2">
          <button
            type="button"
            disabled={saving || value.trim().length < 8}
            onClick={() => save('save')}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-studio-primary px-3 py-2 text-sm font-medium text-studio-on-primary disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Save
          </button>
          {configured ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => save('clear')}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-studio-border px-3 py-2 text-sm text-studio-muted hover:text-studio-danger"
            >
              <Trash2 className="h-4 w-4" />
              Clear
            </button>
          ) : null}
        </div>
      </div>

      <a
        href={meta.docsHref}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 text-xs text-studio-primary hover:underline"
      >
        {meta.docsLabel} <ExternalLink className="h-3 w-3" />
      </a>

      {status === 'saved' && (
        <p className="flex items-center gap-1.5 text-xs text-studio-primary">
          <CheckCircle2 className="h-3.5 w-3.5" /> Key saved on your account.
        </p>
      )}
      {status === 'cleared' && <p className="text-xs text-studio-subtle">Key removed.</p>}
      {error && <p className="text-xs text-studio-danger">{error}</p>}
    </div>
  );
}
