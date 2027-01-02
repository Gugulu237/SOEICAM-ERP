'use client';

import React from 'react';
import AccountingReviewDirectory from '@/components/accounting/AccountingReviewDirectory';
import PageHeader from '@/components/shared/PageHeader';
import { useAccountingReviewPeriod } from '@/hooks/useAccountingReviewPeriod';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { canAdjustInventory } from '@/lib/inventory-adjustment-access';
import { businessDate } from '@/lib/business-date';
import { datedAccountingPath } from '@/lib/accounting-review-path';
import { ui } from '@/lib/i18n';
import { useLocaleRender } from '@/lib/localization';
import { Navigate, useNavigate } from '@/lib/router';
import { permitsWorkspace } from '@/lib/workspace-navigation';

export default function AccountingAuditReview() {
  useLocaleRender();
  const viewer = useCurrentUser();
  const navigate = useNavigate();
  const { period, update } = useAccountingReviewPeriod({validateStatementLink: true});
  if (viewer.loading) return <p role="status">{ui('Loading...')}</p>;
  const canOpen = path => permitsWorkspace(path, viewer.allowedModules);
  if (viewer.principalRole !== 'admin' || !canOpen('/accounting')) return <Navigate to="/accounting" replace/>;
  return <div className="min-w-0 space-y-4">
    <PageHeader title={ui('Audit review')} back={{label:ui('Accounting'), onClick:() => navigate(datedAccountingPath('/accounting', period))}}/>
    <AccountingReviewDirectory period={period} today={businessDate()} onPeriodChange={update} canOpen={canOpen}
      canAdjust={canAdjustInventory(viewer.principalRole, viewer.employee, viewer.allowedModules)}/>
  </div>;
}
