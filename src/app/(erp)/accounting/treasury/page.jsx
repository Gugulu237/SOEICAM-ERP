'use client';
import dynamic from 'next/dynamic';
import {useSearchParams} from '@/lib/router';
import {useMenuBack} from '@/hooks/useMenuBack';
const Screen = dynamic(() => import('@/views/Treasury'), { ssr: false });
export default function Page() {
  const [params]=useSearchParams(), back=useMenuBack('/');
  const balanceOnly=params.get('view')==='active-accounts';
  return <Screen key={balanceOnly?'accounts':'treasury'} dashboardBack={balanceOnly?back:undefined}/>;
}
