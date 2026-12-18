import { ChangePasswordPage } from '@/components/password-form';
import { requireOwner } from '@/server/session';

export const metadata = { title: 'Your password' };

export default async function StorePasswordPage() {
  const { user } = await requireOwner();
  return <ChangePasswordPage email={user.email} />;
}
