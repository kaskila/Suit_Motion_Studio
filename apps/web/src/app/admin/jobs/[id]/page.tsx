import Link from 'next/link';
import { notFound } from 'next/navigation';
import { flowFor } from '@sms/pipeline';
import { ActionForm } from '@/components/action-form';
import { AutoRefresh } from '@/components/client-bits';
import { usd, when } from '@/components/format';
import { Captions, Outputs, StepTable, ThreeDPhoto } from '@/components/job-parts';
import { Card, Field, PageHeader, StatusBadge, inputClass } from '@/components/ui';
import { decideJob, makeAdminThreeD } from '@/server/actions/admin';
import { isActive, loadJob, threeDState } from '@/server/jobs';
import { requireAdmin } from '@/server/session';
import { wakeWorker } from '@/server/wake';

export const metadata = { title: 'Job' };

const REVIEW_REASON: Record<string, string> = {
  qa_failed: 'The last try still failed the fidelity check.',
  judge_unavailable: 'The AI judge could not answer, so the output is unchecked.',
  submit_unknown:
    'The worker stopped while submitting a paid task: KIE may or may not have it. Check KIE before replaying.',
  content_policy: 'A provider refused the request.',
};

export default async function AdminJobPage({ params }: { params: Promise<{ id: string }> }) {
  const { admin } = await requireAdmin();
  const { id } = await params;
  const detail = await loadJob(id, null);
  if (!detail) notFound();
  const { job } = detail;
  const [brand, audit] = await Promise.all([
    admin.brands.get(job.brandId),
    admin.auditLog({ targetId: job.id }),
  ]);
  const finished = job.status === 'delivered' || job.status === 'failed' || job.status === 'cancelled';
  const decide = decideJob.bind(null, job.id);
  const canApprove = job.needsReview && (job.currentStep === 'image_qa' || job.currentStep === 'video_qa');
  const threeD = threeDState(detail);
  // Backup for a lost wake call: unfinished work starts when someone looks at it.
  if (isActive(job) || threeD === 'making') wakeWorker();

  return (
    <>
      {(isActive(job) || threeD === 'making') && <AutoRefresh />}
      <PageHeader
        title={`${job.type === 'video' ? 'Video' : 'Photo'} job for ${brand?.name ?? 'unknown store'}`}
        subtitle={
          <>
            <span className="font-mono text-xs">{job.id}</span> · started {when(job.createdAt)} ·{' '}
            {job.suitType.replace('_', ' ')}, {job.audience} · {job.creditsHeld} credits · cost{' '}
            {usd(job.costUsdMicros)}
          </>
        }
        actions={<StatusBadge status={job.status} />}
      />
      {job.reviewReason && job.needsReview && (
        <p className="mb-4 rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <strong>Needs review:</strong> {REVIEW_REASON[job.reviewReason] ?? job.reviewReason}
        </p>
      )}
      {job.failureReason && (
        <p className="mb-4 rounded-md bg-red-50 px-4 py-3 text-sm text-red-800">{job.failureReason}</p>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-6">
          <Card title="Files">
            <Outputs detail={detail} showAll />
          </Card>
          <Card title="Steps">
            <StepTable steps={detail.steps} qa={detail.qa} />
          </Card>
          <Captions captions={detail.captions} />
        </div>
        <div className="space-y-6">
          <ThreeDPhoto state={threeD} action={makeAdminThreeD.bind(null, job.id)} />
          {!finished && (
            <Card title="Decide">
              <div className="space-y-6">
                {canApprove && (
                  <ActionForm action={decide} submitLabel="Approve and continue">
                    <input type="hidden" name="decision" value="approve" />
                    <p className="text-sm text-stone-600">
                      Accept the current output and carry on to the next step.
                    </p>
                  </ActionForm>
                )}
                <ActionForm
                  action={decide}
                  submitLabel="Run again"
                  tone="quiet"
                  confirm="Run the job again from this step? Paid steps cost money again."
                >
                  <input type="hidden" name="decision" value="replay" />
                  <Field label="Run again from" hint="Paid steps (image, video_1, extend) are charged again.">
                    <select name="from" defaultValue={job.currentStep ?? undefined} className={inputClass}>
                      {flowFor(job).map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </Field>
                </ActionForm>
                <ActionForm
                  action={decide}
                  submitLabel="Reject and refund"
                  tone="danger"
                  confirm="Reject this job and return the store's credits?"
                >
                  <input type="hidden" name="decision" value="reject" />
                  <Field label="Reason" hint="The store sees this.">
                    <input name="reason" required minLength={3} className={inputClass} />
                  </Field>
                </ActionForm>
              </div>
            </Card>
          )}
          <Card title="Store">
            {brand ? (
              <p className="text-sm">
                <Link href={`/admin/brands/${brand.id}`} className="underline">
                  {brand.name}
                </Link>{' '}
                · {brand.creditBalance} credits
              </p>
            ) : (
              <p className="text-sm">Unknown</p>
            )}
            {job.options.telegramChatId && (
              <p className="mt-2 text-xs text-stone-500">Sends to Telegram on delivery.</p>
            )}
          </Card>
          <Card title="History">
            {audit.length === 0 ? (
              <p className="text-sm text-stone-500">No admin actions.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {audit.map(({ entry, actorEmail }) => (
                  <li key={entry.id}>
                    <span className="font-mono text-xs">{entry.action}</span> by {actorEmail ?? 'unknown'}
                    <span className="block text-xs text-stone-500">{when(entry.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
