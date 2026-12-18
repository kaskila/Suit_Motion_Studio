import { platformStats } from '@sms/db';
import { usd } from '@/components/format';
import { AdminJobTable } from '@/components/job-table';
import { KieLowNotice, ProviderBalances } from '@/components/provider-balances';
import { ButtonLink, Card, PageHeader } from '@/components/ui';
import { services } from '@/server/services';
import { requireAdmin } from '@/server/session';
import { loadSpend } from '@/server/spend';

export const metadata = { title: 'Admin' };

const DAY = 24 * 3600 * 1000;

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-stone-200 bg-white p-4">
      <p className="text-xs uppercase tracking-wide text-stone-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold">{value}</p>
    </div>
  );
}

export default async function AdminHome() {
  const { admin } = await requireAdmin();
  const now = Date.now();
  const [day, week, recent, spend] = await Promise.all([
    platformStats(services().db, new Date(now - DAY)),
    platformStats(services().db, new Date(now - 7 * DAY)),
    admin.jobs.list({ limit: 10 }),
    loadSpend(new Date(now)),
  ]);
  const total = (s: typeof day) => Object.values(s.jobsByStatus).reduce((a, b) => a + (b ?? 0), 0);
  const passRate = (s: typeof day) => {
    const done = (s.jobsByStatus.delivered ?? 0) + (s.jobsByStatus.failed ?? 0);
    return done ? `${Math.round(((s.jobsByStatus.delivered ?? 0) / done) * 100)}%` : '—';
  };
  return (
    <>
      <PageHeader title="Dashboard" actions={<ButtonLink href="/admin/jobs/new">New job</ButtonLink>} />
      <KieLowNotice kie={spend.kie} />
      <div className="mb-8 grid grid-cols-2 gap-4 md:grid-cols-4">
        <Stat label="Waiting for review" value={day.needsReview} />
        <Stat label="Jobs, last 24 h" value={total(day)} />
        <Stat
          label="Delivered, last 7 days"
          value={`${week.jobsByStatus.delivered ?? 0} (${passRate(week)})`}
        />
        <Stat label="Provider cost, 7 days" value={usd(week.costUsdMicros)} />
        <Stat
          label="Running now"
          value={(week.jobsByStatus.running ?? 0) + (week.jobsByStatus.queued ?? 0)}
        />
        <Stat label="Failed, 7 days" value={week.jobsByStatus.failed ?? 0} />
        <Stat label="Credits spent, 7 days" value={week.creditsSettled} />
        <Stat
          label="Cost per delivered job"
          value={week.jobsByStatus.delivered ? usd(week.costUsdMicros / week.jobsByStatus.delivered) : '—'}
        />
      </div>
      <div className="mb-8">
        <ProviderBalances spend={spend} />
      </div>
      <Card
        title="Latest jobs"
        actions={
          <ButtonLink href="/admin/jobs" tone="quiet">
            All jobs
          </ButtonLink>
        }
      >
        <AdminJobTable rows={recent} />
      </Card>
    </>
  );
}
