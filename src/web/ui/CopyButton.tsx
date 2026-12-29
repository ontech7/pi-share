import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { copyText } from '../lib/clipboard.ts';
import { Button } from './Button.tsx';

type Props = {
  value: string;
  label: string;
  copiedLabel: string;
  variant?: 'primary' | 'secondary';
  size?: 'sm' | 'md' | 'lg';
  onFail?: () => void;
};

export function CopyButton({ value, label, copiedLabel, variant = 'secondary', size = 'md', onFail }: Props) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <Button
      variant={variant}
      size={size}
      icon={copied ? <Check className="size-4 animate-pop" /> : <Copy className="size-4" />}
      onClick={async (event) => {
        if (await copyText(value, event.currentTarget)) setCopied(true);
        else onFail?.();
      }}
    >
      {copied ? copiedLabel : label}
    </Button>
  );
}
