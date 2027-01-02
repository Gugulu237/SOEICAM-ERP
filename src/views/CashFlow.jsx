import {useAccountingReviewPeriod} from '@/hooks/useAccountingReviewPeriod';
import {useCurrentUser} from '@/hooks/useCurrentUser';
import {accountingReportOrigin,datedAccountingPath,canReviewJournal} from '@/lib/accounting-review-path';

/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React from 'react';
import { Link } from '@/lib/router';
import PageHeader from '@/components/shared/PageHeader';
import CashFlowStatement from '@/components/accounting/CashFlowStatement';
import { Button } from '@/components/ui/button';
export default function CashFlow() {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const {params,period,update}=useAccountingReviewPeriod(),viewer=useCurrentUser();
  const origin=accountingReportOrigin(params,period,viewer.principalRole);
  const reviewPath=datedAccountingPath('/accounting/cash-flow',period,{review:origin.review});
  return <div><PageHeader title={ui("Cash Flow")} actions={<Button variant="outline" asChild><Link to={origin.path}>{ui(origin.label)}</Link></Button>} /><CashFlowStatement reviewPath={reviewPath} standalonePeriod={period} onPeriodChange={update} canOpenJournal={canReviewJournal(viewer)}/></div>;
}
