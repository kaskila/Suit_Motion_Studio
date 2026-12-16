import { CREDIT_COST } from '@sms/config';
import { when } from '@/components/format';
import { Card, Empty, PageHeader } from '@/components/ui';
import { requireOwner } from '@/server/session';

export const metadata = { title: 'Credits' };

const REASON: Record<string, string> = {
  pilot_grant: 'Credits added',
  purchase: 'Credits bought',
  hold: 'Job started',
  settle: 'Job delivered',
  refund: 'Job not finished: returned',
  adjustment: 'Correction',
};

export default async function CreditsPage() {
  const { brand } = await requireOwner();
  const [balance, history] = await Promise.all([
    brand.credits.balance(),
    brand.credits.history({ limit: 100 }),
  ]);
  return (
    <>
      <PageHeader
        title="Credits"
        subtitle={`A photo job uses ${CREDIT_COST.photo} credit, a video job ${CREDIT_COST.video}. Credits come back if a job cannot be finished.`}
      />
      <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
        <Card title="Balance">
          <p className="text-4xl font-semibold">{balance}</p>
          <p className="mt-3 text-sm text-stone-600">
            To add credits, contact Suit Motion Studio. Mobile money payments are coming.
          </p>
        </Card>
        <Card title="History">
          {history.length === 0 ? (
            <Empty>No credit changes yet.</Empty>
          ) : (
            <table className="w-full text-left text-sm">
              <tbody className="divide-y divide-stone-100">
                {history.map((h) => (
                  <tr key={h.id}>
                    <td className="py-2 text-stone-600">{when(h.createdAt)}</td>
                    <td className="py-2">{REASON[h.reason] ?? h.reason}</td>
                    <td
                      className={`py-2 text-right font-medium ${h.delta > 0 ? 'text-emerald-700' : h.delta < 0 ? 'text-stone-900' : 'text-stone-400'}`}
                    >
                      {h.delta > 0 ? `+${h.delta}` : h.delta === 0 ? '—' : h.delta}
                    </td>
                    <td className="py-2 text-right text-stone-500">{h.balanceAfter}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </>
  );
}
