'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { upload as blobUpload } from '@vercel/blob/client';
import { createAttempt } from '@/lib/cbt/client';

const FORMAT_OPTIONS = [
  { value: 'MCQ', label: 'Multiple Choice', hint: '4 options, one correct answer' },
  { value: 'TRUE_FALSE', label: 'True / False', hint: 'Quick recall of key statements' },
  { value: 'FILL_BLANK', label: 'Fill in the Gap', hint: 'Recall exact terms and definitions' },
  { value: 'THEORY', label: 'Theory / Essay', hint: 'Explain concepts in your own words' },
] as const;

const QUESTION_COUNTS = [5, 10, 15, 20, 25, 30, 40, 50];
const DURATIONS = [5, 10, 15, 20, 30, 45, 60];

type Format = (typeof FORMAT_OPTIONS)[number]['value'];
type Mode = 'practice' | 'exam';

export default function PdfExamCreator() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [format, setFormat] = useState<Format>('MCQ');
  const [mode, setMode] = useState<Mode>('practice');
  const [count, setCount] = useState(10);
  const [durationMin, setDurationMin] = useState(10);
  const [phase, setPhase] = useState<'idle' | 'uploading' | 'analyzing' | 'generating' | 'starting'>('idle');
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState('');
  const [managingId, setManagingId] = useState<string | null>(null);

  const busy = phase !== 'idle';

  const generateAndStart = async () => {
    if (!file) {
      setError('Choose a document first');
      return;
    }
    setError('');
    setPhase('uploading');
    let materialId = '';
    try {
      const blob = await blobUpload(file.name, file, {
        access: 'public',
        handleUploadUrl: '/api/materials/upload',
        clientPayload: JSON.stringify({ sizeBytes: file.size }),
        multipart: file.size > 50 * 1024 * 1024,
        onUploadProgress: (p) => setUploadProgress(p.percentage),
      });

      const up = await fetch('/api/materials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          blobUrl: blob.url,
          originalName: file.name,
          sizeBytes: file.size,
          mimeType: file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'text/plain'),
        }),
      });
      const upData = await up.json().catch(() => null);
      if (!up.ok) throw new Error(upData?.error || 'Upload failed');
      materialId = upData.material.id;

      setPhase('analyzing');
      setTimeout(() => setPhase((p) => (p === 'analyzing' ? 'generating' : p)), 1400);
      const gen = await fetch(`/api/materials/${materialId}/questions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ formats: [format], count, save: true }),
      });
      const genData = await gen.json().catch(() => null);
      if (!gen.ok) {
        throw new Error(
          genData?.error ||
            (gen.status === 422
              ? 'Could not generate real questions. Check your NVIDIA API key in Settings.'
              : 'Question generation failed')
        );
      }
      if (genData?.usedFallback) {
        throw new Error(
          'AI returned demo questions only. Add a valid NVIDIA API key in Settings and try again.'
        );
      }
      if (!genData?.count || genData.count < 1) {
        throw new Error('No questions were generated from this document.');
      }

      setPhase('starting');
      const durationSec = durationMin * 60;
      const result = await createAttempt({
        source: { kind: 'material', id: materialId },
        mode,
        count,
        durationSec,
        types: [format],
      });
      router.push(`/cbt/${result.attemptId}`);
    } catch (err: any) {
      setError(err?.message || 'Something went wrong');
      setPhase('idle');
    }
  };

  const phaseText =
    phase === 'uploading'
      ? 'Uploading document…'
      : phase === 'analyzing'
        ? 'Analyzing document for exam-likely concepts…'
        : phase === 'generating'
          ? `Writing ${FORMAT_OPTIONS.find((f) => f.value === format)!.label.toLowerCase()} questions…`
          : phase === 'starting'
            ? mode === 'practice'
              ? 'Starting practice…'
              : 'Starting timed exam…'
            : mode === 'practice'
              ? 'Analyze & start practice'
              : 'Analyze & start exam';

  const fmtBytes = (b: number) =>
    b > 1024 * 1024 ? `${(b / (1024 * 1024)).toFixed(1)} MB` : `${(b / 1024).toFixed(0)} KB`;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div
        className="flex cursor-pointer flex-col items-center rounded-lg border border-dashed border-studio-border-strong px-3 py-6 text-center transition-colors hover:border-studio-primary/50 hover:bg-studio-bg/40 sm:px-4 sm:py-8"
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f) setFile(f);
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.docx,text/plain,text/markdown"
          className="hidden"
          onChange={(e) => setFile(e.target.files?.[0] || null)}
        />
        {file ? (
          <div className="text-sm text-studio-fg">
            <div className="font-medium">{file.name}</div>
            <div className="text-xs text-studio-subtle">{fmtBytes(file.size)}</div>
          </div>
        ) : (
          <>
            <div className="mb-2 text-2xl opacity-60">📄</div>
            <div className="text-sm font-medium text-studio-fg">Drop a PDF, Word, TXT or MD file here</div>
            <div className="mt-1 text-xs text-studio-subtle">Or click to choose</div>
          </>
        )}
      </div>

      <div>
        <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-studio-subtle">Question format</div>
        <div className="flex flex-col gap-2">
          {FORMAT_OPTIONS.map((f) => (
            <button
              key={f.value}
              type="button"
              disabled={busy}
              onClick={() => setFormat(f.value)}
              className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${
                format === f.value
                  ? 'border-transparent bg-studio-primary/20 text-studio-fg ring-1 ring-studio-primary/40'
                  : 'border-studio-border bg-studio-surface text-studio-fg hover:border-studio-primary/30'
              }`}
            >
              <div className="text-sm font-medium">{f.label}</div>
              <div className="text-xs text-studio-subtle">{f.hint}</div>
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-studio-subtle">Mode</div>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => setMode('practice')}
            className={`flex-1 rounded-lg px-3 py-2 text-sm font-medium ${
              mode === 'practice' ? 'bg-studio-primary/25 text-studio-fg' : 'bg-studio-surface text-studio-subtle'
            }`}
          >
            Practice
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setMode('exam')}
            className={`flex-1 rounded-lg px-3 py-2 text-sm font-medium ${
              mode === 'exam' ? 'bg-studio-primary/25 text-studio-fg' : 'bg-studio-surface text-studio-subtle'
            }`}
          >
            Exam mode
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs text-studio-subtle">
          Questions
          <select
            className="mt-1 w-full rounded-lg border border-studio-border bg-studio-surface px-2 py-2 text-sm text-studio-fg"
            value={count}
            disabled={busy}
            onChange={(e) => setCount(Number(e.target.value))}
          >
            {QUESTION_COUNTS.map((c) => (
              <option key={c} value={c}>
                {c} questions
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-studio-subtle">
          Duration (min)
          <select
            className="mt-1 w-full rounded-lg border border-studio-border bg-studio-surface px-2 py-2 text-sm text-studio-fg"
            value={durationMin}
            disabled={busy}
            onChange={(e) => setDurationMin(Number(e.target.value))}
          >
            {DURATIONS.map((d) => (
              <option key={d} value={d}>
                {d} minutes
              </option>
            ))}
          </select>
        </label>
      </div>

      <div>
        <button
          type="button"
          disabled={busy || !file}
          onClick={generateAndStart}
          className="w-full rounded-full bg-studio-primary px-4 py-3 text-sm font-semibold text-studio-on-primary disabled:opacity-50"
        >
          {phaseText}
          {phase === 'uploading' && uploadProgress > 0 ? ` ${Math.round(uploadProgress)}%` : ''}
        </button>
        {error && <p className="mt-2 text-xs text-studio-danger">{error}</p>}
      </div>
    </div>
  );
}
