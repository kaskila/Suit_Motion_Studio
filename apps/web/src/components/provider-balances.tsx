import { PROVIDER_BALANCE } from '@sms/config';
import type { SpendView } from '@/server/spend';
import { usd, when } from './format';
import { Card } from './ui';

const LLM_NAME: Record<string, string> = { anthropic: 'Claude', openai: 'OpenAI' };

/** The low-KIE notice at the top of the dashboard. */
export function KieLowNotice({ kie }: { kie: SpendView['kie'] }) {
  if (!kie?.low) return null;
  return (
    <p className="mb-6 rounded-md bg-red-50 px-4 py-3 text-sm text-red-800">
      <strong>KIE is running low:</strong> {kie.credits} credits left (warning below{' '}
      {PROVIDER_BALANCE.kieLowCredits}). That is about {kie.videoJobs} video job
      {kie.videoJobs === 1 ? '' : 's'}. Top up at{' '}
      <a href="https://kie.ai" target="_blank" rel="noreferrer" className="underline">
        kie.ai
      </a>{' '}
      before jobs start failing.
    </p>
  );
}

/** KIE's balance and LLM spending (docs/decisions/0039). */
export function ProviderBalances({ spend }: { spend: SpendView }) {
  const { kie, llm, perJob } = spend;
  const providers = [
    ...new Set([...Object.keys(llm.month), ...Object.keys(llm.lastMonth), ...Object.keys(llm.today)]),
  ];
  return (
    <Card title="Provider balances">
      <div className="grid gap-6 md:grid-cols-2">
        <section>
          <h3 className="text-xs font-medium uppercase tracking-wide text-stone-500">
            KIE (images and video)
          </h3>
          {kie ? (
            <>
              <p className={`mt-1 text-2xl font-semibold ${kie.low ? 'text-red-700' : ''}`}>
                {kie.credits.toLocaleString('en-GB')} credits
              </p>
              <p className="text-sm text-stone-600">
                About {usd(kie.usdMicros)}: enough for about {kie.photoJobs} photo job
                {kie.photoJobs === 1 ? '' : 's'} or {kie.videoJobs} video job{kie.videoJobs === 1 ? '' : 's'}.
              </p>
              <p className="mt-1 text-xs text-stone-500">
                Read by the worker {when(kie.checkedAt)}. It is read again when the worker starts and after
                each image or video.
              </p>
            </>
          ) : (
            <p className="mt-1 text-sm text-stone-600">
              Not read yet: the worker reads it when it starts and after each image or video.
            </p>
          )}
        </section>
        <section>
          <h3 className="text-xs font-medium uppercase tracking-wide text-stone-500">
            LLM spending (Claude or OpenAI)
          </h3>
          {providers.length === 0 ? (
            <p className="mt-1 text-sm text-stone-600">No LLM calls recorded yet.</p>
          ) : (
            <table className="mt-2 w-full text-sm">
              <thead className="text-xs text-stone-500">
                <tr>
                  <th className="pb-1 text-left font-normal" />
                  <th className="pb-1 text-right font-normal">Today</th>
                  <th className="pb-1 text-right font-normal">This month</th>
                  <th className="pb-1 text-right font-normal">Last month</th>
                </tr>
              </thead>
              <tbody>
                {providers.map((p) => (
                  <tr key={p}>
                    <td className="py-0.5">{LLM_NAME[p] ?? p}</td>
                    <td className="py-0.5 text-right">{usd(llm.today[p] ?? 0)}</td>
                    <td className="py-0.5 text-right font-medium">{usd(llm.month[p] ?? 0)}</td>
                    <td className="py-0.5 text-right">{usd(llm.lastMonth[p] ?? 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {perJob.length > 0 && (
            <p className="mt-2 text-sm text-stone-600">
              Per delivered job, last 30 days:{' '}
              {perJob.map((j) => `${usd(j.averageMicros)} a ${j.type} job (${j.jobs})`).join(', ')}.
            </p>
          )}
          <p className="mt-1 text-xs text-stone-500">
            Anthropic does not share the remaining balance with apps: see it under Billing in the{' '}
            <a href="https://console.anthropic.com" target="_blank" rel="noreferrer" className="underline">
              Anthropic Console
            </a>
            .
          </p>
        </section>
      </div>
    </Card>
  );
}
