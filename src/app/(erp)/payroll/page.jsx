import {redirect} from 'next/navigation';
export default async function PayrollPage({searchParams}){
 const params=await searchParams,query=new URLSearchParams({section:'payroll'});
 if(typeof params?.run==='string' && params.run)query.set('run',params.run);
 else if(typeof params?.month==='string' && /^(20\d{2}|21\d{2}|2200)-(0[1-9]|1[0-2])$/.test(params.month))query.set('month',params.month);
 redirect('/team-workspaces?'+query);
}
