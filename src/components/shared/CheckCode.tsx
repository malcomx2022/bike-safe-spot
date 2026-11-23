import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { CodeBlock } from './CodeBlock';

interface CheckCodeProps {
  /** Image du QR déjà rendue (data URL). Absente, la carte se replie sur le PIN seul. */
  qrDataUrl?: string | null;
  /** Le code dicté au comptoir quand le scan échoue. */
  pin: string;
  /** Ex. « Dépôt » ou « Retrait » : le lecteur doit savoir ce que ce code déclenche. */
  title: string;
  description?: string;
  className?: string;
}

/**
 * La carte code de passage — QR à scanner et PIN à dicter, dans un même bloc.
 *
 *   <CheckCode
 *     title="Dépôt du vélo"
 *     description="Présentez ce code au comptoir de la conciergerie."
 *     qrDataUrl={qrCodeUrl}
 *     pin={validation.pin_code}
 *   />
 *
 * Elle porte la bande réfléchissante : c'est un moment de sécurité, au sens de
 * la DA. Un seul par écran — un écran qui affiche deux `CheckCode` en montrerait
 * deux, ce qui est à éviter à la composition.
 *
 * Le PIN n'est pas un repli discret du QR : le scan échoue souvent (écran
 * fissuré, luminosité, caméra refusée), et les deux sont donc présentés à
 * égalité, avec un séparateur qui dit explicitement « ou ».
 */
export function CheckCode({ qrDataUrl, pin, title, description, className }: CheckCodeProps) {
  return (
    <Card className={cn('overflow-hidden', className)}>
      <div className="bande-reflechissante" aria-hidden="true" />
      <CardContent className="space-y-6 pt-6">
        <div className="space-y-1 text-center">
          <h3 className="text-lg font-semibold">{title}</h3>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>

        {qrDataUrl ? (
          <div className="flex justify-center">
            <img
              src={qrDataUrl}
              // Le QR n'est pas décrit : son contenu est illisible pour qui ne le
              // scanne pas, et le PIN juste en dessous porte la même information
              // sous une forme utilisable au clavier comme à la voix.
              alt=""
              aria-hidden="true"
              className="w-full max-w-[260px] rounded-md border border-border bg-craie p-3"
            />
          </div>
        ) : (
          <p className="text-center text-sm text-muted-foreground">
            Le QR code n’a pas pu être affiché. Communiquez le code ci-dessous.
          </p>
        )}

        <div className="flex items-center gap-3" aria-hidden="true">
          <span className="h-px flex-1 bg-border" />
          <span className="text-xs uppercase tracking-wide text-muted-foreground">ou</span>
          <span className="h-px flex-1 bg-border" />
        </div>

        <div className="flex justify-center">
          <CodeBlock label="Code PIN" value={pin} size="lg" />
        </div>
      </CardContent>
    </Card>
  );
}
