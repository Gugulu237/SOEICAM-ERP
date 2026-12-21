import {apiError} from '@/server/auth';
import {createClientFromRequest} from '@/server/request-client';
import {customerProfileActivity} from '@/server/domain/customer-profile-activity';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function GET(request,{params}) {
  try {
    const client=await createClientFromRequest(request);
    const {id}=await params;
    const query=new URL(request.url).searchParams;
    const result=await customerProfileActivity(client,id,{
      from:query.get('from')||'',to:query.get('to')||'',locationId:query.get('location')||'',
    });
    return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
  } catch(error) {
    return apiError(error);
  }
}
