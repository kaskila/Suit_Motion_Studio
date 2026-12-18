import { CREDIT_COST } from '@sms/config';
import type { Asset, JobStep, QaResult } from '@sms/db';
import { flowFor } from '@sms/pipeline';
import type { JobDetail, ThreeDState } from '@/server/jobs';
import { ActionForm } from './action-form';
import type { ActionState } from './action-state';
import { CopyButton, RefreshButton } from './client-bits';
import { PLATFORM_LABEL, STEP_LABEL, SUIT_TYPES, seconds, usd } from './format';
import { Card, Field, StatusBadge, inputClass } from './ui';

/** The fields of a new job. Rendered inside an ActionForm. */
export function JobFields({ defaultAudience, admin }: { defaultAudience: 'men' | 'women'; admin?: boolean }) {
  return (
    <>
      <Field label="Suit photo" hint="JPEG, PNG or WebP, up to 15 MB. The whole suit, well lit.">
        <input
          name="photo"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          required
          className={inputClass}
        />
      </Field>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-stone-800">What to make</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="type" value="photo" defaultChecked /> Model photo and captions
          <span className="text-stone-500">({CREDIT_COST.photo} credit)</span>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="type" value="video" /> Model photo, 16-second video and captions
          <span className="text-stone-500">({CREDIT_COST.video} credits)</span>
        </label>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Suit type">
          <select name="suitType" defaultValue="corporate" className={inputClass}>
            {SUIT_TYPES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Model">
          <select name="audience" defaultValue={defaultAudience} className={inputClass}>
            <option value="men">Man</option>
            <option value="women">Woman</option>
          </select>
        </Field>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="directImage" className="mt-1" />
        <span>
          My photo already shows a person wearing the suit
          <span className="block text-xs text-stone-500">
            Video jobs only: your photo becomes the first frame.
          </span>
        </span>
      </label>
      {admin && (
        <div className="space-y-2 rounded-md bg-stone-50 p-3">
          <p className="text-xs font-medium uppercase tracking-wide text-stone-500">Admin options</p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="keepVeoAudio" /> Keep Veo’s own sound instead of music
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="telegram" /> Also send the result to the admin Telegram chat
          </label>
        </div>
      )}
    </>
  );
}

/** Progress through the job's steps, in plain words (store view). */
export function StepProgress({ detail }: { detail: JobDetail }) {
  const flow = flowFor(detail.job);
  const latest = new Map<string, JobStep>();
  for (const s of detail.steps) latest.set(s.kind, s);
  return (
    <ol className="space-y-2">
      {flow.map((kind) => {
        const s = latest.get(kind);
        const state = s?.status ?? 'pending';
        const done = state === 'succeeded';
        const busy = s && !done && state !== 'failed';
        return (
          <li key={kind} className="flex items-center gap-3 text-sm">
            <span
              className={`h-2.5 w-2.5 rounded-full ${done ? 'bg-emerald-500' : busy ? 'animate-pulse bg-sky-500' : state === 'failed' ? 'bg-red-500' : 'bg-stone-300'}`}
            />
            <span className={done ? 'text-stone-900' : 'text-stone-500'}>{STEP_LABEL[kind] ?? kind}</span>
            {s && s.attempt > 1 && <span className="text-xs text-stone-400">try {s.attempt}</span>}
          </li>
        );
      })}
    </ol>
  );
}

/** Every step and attempt, with costs and provider details (admin view). */
export function StepTable({ steps, qa }: { steps: JobStep[]; qa: QaResult[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs uppercase text-stone-500">
          <tr>
            <th className="py-2 pr-4">Step</th>
            <th className="py-2 pr-4">Status</th>
            <th className="py-2 pr-4">Cost</th>
            <th className="py-2 pr-4">Time</th>
            <th className="py-2 pr-4">Provider task</th>
            <th className="py-2">Notes</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100">
          {steps.map((s) => {
            const scores = qa.filter((q) => q.jobStepId === s.id);
            return (
              <tr key={s.id} className="align-top">
                <td className="py-2 pr-4 font-mono text-xs">
                  {s.kind}#{s.attempt}
                </td>
                <td className="py-2 pr-4">
                  <StatusBadge status={s.status} />
                </td>
                <td className="py-2 pr-4">{usd(s.costUsdMicros)}</td>
                <td className="py-2 pr-4">{seconds(s.startedAt, s.finishedAt)}</td>
                <td className="py-2 pr-4 font-mono text-xs">{s.providerTaskId ?? '—'}</td>
                <td className="py-2 text-xs text-stone-600">
                  {s.error && <p className="text-red-700">{s.error}</p>}
                  {scores.length > 0 && (
                    <p>
                      Scores:{' '}
                      {scores
                        .map((q) => (q.verified ? `${q.score}${q.pass ? '✓' : '✗'}` : 'unverified'))
                        .join(', ')}
                    </p>
                  )}
                  {scores
                    .flatMap((q) => q.mismatches)
                    .slice(0, 4)
                    .map((m, i) => (
                      <p key={i}>· {m}</p>
                    ))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function AssetPreview({ asset }: { asset: Asset }) {
  const src = `/api/assets/${asset.id}`;
  if (asset.kind === 'parallax_video') {
    // A short silent loop: it plays by itself, like the GIF it stands for.
    return (
      <video
        src={src}
        autoPlay
        loop
        muted
        playsInline
        className="w-full rounded-md bg-stone-100 object-contain"
      />
    );
  }
  if (asset.mime.startsWith('video/')) {
    return (
      <video
        src={src}
        controls
        playsInline
        className="aspect-[9/16] w-full rounded-md bg-black object-contain"
      />
    );
  }
  return (
    <img
      src={src}
      alt={asset.kind.replace('_', ' ')}
      className="w-full rounded-md bg-stone-100 object-contain"
    />
  );
}

const KIND_LABEL: Record<string, string> = {
  source_photo: 'Your photo',
  generated_image: 'Model photo',
  final_video: 'Video',
  thumbnail: 'Video cover',
  clip: 'Clip',
  qa_frame: 'Check frame',
  parallax_video: '3D photo',
  parallax_gif: '3D photo (GIF)',
};

/** The source photo next to the finished photo and video. */
export function Outputs({ detail, showAll }: { detail: JobDetail; showAll?: boolean }) {
  const source = detail.assets.find((a) => a.kind === 'source_photo');
  // The GIF is the same loop as the 3D photo video: offered as a link under it, not shown twice.
  const finals = detail.assets.filter(
    (a) => a.isFinal && a.kind !== 'thumbnail' && a.kind !== 'parallax_gif',
  );
  const gif = detail.assets.find((a) => a.isFinal && a.kind === 'parallax_gif');
  const extra = showAll ? detail.assets.filter((a) => !a.isFinal && a.kind !== 'source_photo') : [];
  const shown = [...(source ? [source] : []), ...finals, ...extra];
  if (shown.length === 0) return null;
  return (
    <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
      {shown.map((a) => (
        <figure key={a.id} className="space-y-1">
          <AssetPreview asset={a} />
          <figcaption className="flex items-center justify-between text-xs text-stone-600">
            <span>{KIND_LABEL[a.kind] ?? a.kind}</span>
            <span className="space-x-3">
              <a href={`/api/assets/${a.id}`} target="_blank" rel="noreferrer" className="underline">
                {a.kind === 'parallax_video' ? 'MP4' : 'Open'}
              </a>
              {a.kind === 'parallax_video' && gif && (
                <a href={`/api/assets/${gif.id}`} target="_blank" rel="noreferrer" className="underline">
                  GIF
                </a>
              )}
            </span>
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

/**
 * The 3D photo of a delivered job, made when asked for (docs/decisions/0036).
 * Once made it shows with the other results, so this card is not needed then.
 */
export function ThreeDPhoto({
  state,
  action,
}: {
  state: ThreeDState;
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
}) {
  if (state === 'ready' || state === 'unavailable') return null;
  return (
    <Card title="3D photo">
      {state === 'making' ? (
        <p className="text-sm text-stone-600">
          <span className="mr-2 inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-sky-500" />
          Making the 3D photo. It takes about a minute: this page updates by itself. <RefreshButton />
        </p>
      ) : (
        <ActionForm action={action} submitLabel="Make a 3D photo" pendingLabel="Starting…">
          <p className="text-sm text-stone-600">
            A 6-second loop of the model photo: the model stays still while the background drifts behind, for
            a 3D look. You get an MP4 for social media and a GIF for websites and email. Free, and it takes
            about a minute.
          </p>
          {state === 'failed' && (
            <p className="text-sm text-amber-800">The last try did not work. You can try again.</p>
          )}
        </ActionForm>
      )}
    </Card>
  );
}

export function Captions({ captions }: { captions: JobDetail['captions'] }) {
  if (captions.length === 0) return null;
  return (
    <Card title="Captions">
      <ul className="space-y-4">
        {captions.map((c) => (
          <li key={c.platform} className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">{PLATFORM_LABEL[c.platform] ?? c.platform}</span>
              <CopyButton text={c.text} />
            </div>
            <p className="whitespace-pre-wrap rounded-md bg-stone-50 p-3 text-sm text-stone-800">{c.text}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}
