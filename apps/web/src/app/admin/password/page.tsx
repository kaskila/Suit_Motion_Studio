import { ChangePasswordPage } from '@/components/password-form';
import { requireAdmin } from '@/server/session';

export const metadata = { title: 'Your password' };

export default async function AdminPasswordPage() {
  const { user } = await requireAdmin();
  return <ChangePasswordPage email={user.email} />;
}
