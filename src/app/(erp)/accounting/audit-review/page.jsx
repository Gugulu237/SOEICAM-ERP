import { redirect } from 'next/navigation';
import { authenticateRequest } from '@/server/auth';
import { requireActiveContext } from '@/server/access';
import { principalRole } from '@/server/domain/roles';
import { assertModule } from '@/server/domain/role-catalogue';
import AccountingAuditReview from '@/views/AccountingAuditReview';

export const dynamic = 'force-dynamic';

export default async function Page() {
  let context;
  try {
    context = await authenticateRequest();
    requireActiveContext(context);
    assertModule(context, 'accounting');
  } catch (error) {
    if (error.status === 401) redirect('/login');
    if (error.status === 403) redirect('/');
    throw error;
  }
  if (principalRole(context.user, context.employee) !== 'admin') redirect('/accounting');
  return <AccountingAuditReview/>;
}
