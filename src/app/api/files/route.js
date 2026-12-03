import { NextResponse } from 'next/server';
import { authenticateRequest, checkOrigin, apiError } from '@/server/auth';
import { uploadFile, readUploadForm } from '@/server/files';
export const runtime = 'nodejs';
export async function POST(request) {
  try {
    checkOrigin(request);
    const context = await authenticateRequest();
    const form = await readUploadForm(request);
    return NextResponse.json(await uploadFile(context,form.get('file'),form.get('private') === 'true',form.get('purpose')),{ headers:{ 'Cache-Control':'no-store' } });
  } catch (error) { return apiError(error); }
}
