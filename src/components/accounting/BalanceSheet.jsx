
/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React from 'react';
import AccountPosition from './AccountPosition';
import {fixedAssetPosition} from '@/lib/balance-sheet-depreciation';
import {financialPosition} from '@/lib/financial-position';
import {PL_TYPES,computeActivity} from '@/lib/statements';
import {balanceWorkbook,closingBalances,positionForActivity} from '@/lib/financial-statement-workbooks';
export default function BalanceSheet({accounts,activity,assetRegister,taxAccountIds,date,onAccountOpen,fromDate=date,comparisonPeriod=null,journalsById,lines,periodValid=true}) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const balances=closingBalances(activity);
  const position=financialPosition(accounts,balances);
  const assetValuesAt=(p,to)=>assetRegister ? fixedAssetPosition(p,{...assetRegister,journalsById,lines},to) : null;
  const assetValues=assetValuesAt(position,date);
  const workbook=(document,position)=>{
    const snapshot={accounts,journalsById,lines},prior=comparisonPeriod;
    const previous=prior?positionForActivity(accounts,computeActivity({...snapshot,fromDate:prior.from,toDate:prior.to})):null;
    return balanceWorkbook(document,{from:fromDate,to:date},position,snapshot,prior,previous,assetValues,previous && assetValuesAt(previous,prior.to));
  };
  const openAccount=onAccountOpen?(row,type)=>onAccountOpen({title:[row.account_number,row.name].filter(Boolean).join(' · '),accountIds:row.id==='current-earnings'?accounts.filter(a=>PL_TYPES.includes(a.account_type)).map(a=>a.id):[row.id],basis:'closing',sign:type==='asset'?1:-1,expectedAmount:row.amount}):undefined;
  return <AccountPosition taxAccountIds={taxAccountIds} position={position} assetValues={assetValues} missingAssetDetail={assetRegister===null} accounts={accounts} balances={balances} date={date} title={ui("Balance sheet")} onAccountOpen={openAccount} workbook={workbook} exportDisabled={!periodValid}/>;
}
