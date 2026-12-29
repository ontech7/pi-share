import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { useI18n } from '../lib/i18n-context.tsx';
import { Button } from '../ui/Button.tsx';
import { Card } from '../ui/Card.tsx';
import { CopyButton } from '../ui/CopyButton.tsx';
import { type LinkRef, linkUrl } from './link.ts';

/** Shown instead of the files in the built-in browser of an app, where downloads fail. */
export function OpenInBrowser({ link, onContinue }: { link: LinkRef; onContinue: () => void }) {
  const { t } = useI18n();
  const [byHand, setByHand] = useState(false);
  const url = linkUrl(link);

  return (
    <Card className="flex animate-enter flex-col items-center gap-3 px-6 py-10 text-center">
      <span className="grid size-12 place-items-center rounded-2xl bg-accent text-on-accent">
        <ExternalLink className="size-6" />
      </span>
      <h1 className="text-xl font-semibold tracking-tight">{t('share.inAppTitle')}</h1>
      <p className="max-w-xs text-sm leading-relaxed text-muted">{t('share.inAppBody')}</p>
      <div className="mt-3 flex flex-col items-center gap-3">
        <CopyButton
          value={url}
          label={t('share.inAppCopy')}
          copiedLabel={t('common.copied')}
          variant="primary"
          size="lg"
          onFail={() => setByHand(true)}
        />
        {byHand && (
          <div className="flex animate-enter flex-col gap-2">
            <p className="text-sm text-warn" role="alert">
              {t('share.inAppByHand')}
            </p>
            <p className="select-all rounded-xl border border-line bg-surface-2 px-3 py-2 text-left font-mono text-xs break-all">
              {url}
            </p>
          </div>
        )}
        <p className="max-w-xs text-xs leading-relaxed text-muted">{t('share.inAppMenu')}</p>
        <Button variant="ghost" onClick={onContinue}>
          {t('share.inAppContinue')}
        </Button>
      </div>
    </Card>
  );
}
