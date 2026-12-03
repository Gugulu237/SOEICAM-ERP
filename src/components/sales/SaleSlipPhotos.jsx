import React, { useEffect, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { receiptUrl } from '@/lib/field-ops';
import { ui } from '@/lib/i18n';
import { useLocaleRender } from '@/lib/localization';

function SlipPreview({ uri, label }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    receiptUrl(uri).then(signed => {
      if (!active) return;
      if (signed) setUrl(signed);
      else setFailed(true);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [uri, attempt]);

  if (failed) return <div className="space-y-2">
    <p role="alert" className="text-sm text-destructive">{ui('This slip could not be opened with your account.')}</p>
    <Button type="button" variant="outline" onClick={() => { setFailed(false); setUrl(''); setAttempt(n => n + 1); }}>{ui('Retry')}</Button>
  </div>;
  if (!url) return <p role="status" className="text-sm text-muted-foreground">{ui('Opening sales slip…')}</p>;
  return <div className="space-y-3">
    <img src={url} alt={label} className="max-h-[68dvh] w-full rounded-lg object-contain" onError={() => setFailed(true)} />
    <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline">{ui('Open full-size photo')}</a>
  </div>;
}

export default function SaleSlipPhotos({ fileUris, reference }) {
  useLocaleRender();
  const [selected, setSelected] = useState('');
  const photos = Array.isArray(fileUris) ? [...new Set(fileUris.filter(uri => typeof uri === 'string' && uri.startsWith('private/')))] : [];
  if (!photos.length && !reference) return null;
  const label = ui('Sales slip photo');
  return <div className="space-y-2 print:hidden">
    {reference && <p className="break-words text-sm text-muted-foreground">{ui('Receipt reference')} <strong>{reference}</strong></p>}
    <div className="flex flex-wrap gap-2">{photos.map((uri, index) =>
      <Button key={uri} type="button" variant="outline" onClick={() => setSelected(uri)}>
        <ImageIcon aria-hidden="true" size={16} className="mr-2" />
        {ui('View sales slip')}{photos.length > 1 ? ' (' + (index + 1) + '/' + photos.length + ')' : ''}
      </Button>)}</div>
    {photos.includes(selected) && <Dialog open onOpenChange={open => { if (!open) setSelected(''); }}>
      <DialogContent aria-describedby={undefined} className="max-w-3xl print:hidden">
        <DialogHeader><DialogTitle>{label}</DialogTitle></DialogHeader>
        <SlipPreview key={selected} uri={selected} label={label} />
      </DialogContent>
    </Dialog>}
  </div>;
}
