import { ChevronRight, CircleCheck } from 'lucide-react';
import { useId, useState } from 'react';

import { cn } from '../lib/utils';

import { Button } from './ui/button';

/**
 * Guides the reader has opened, by purpose. Guides start closed; pages unmount
 * when you leave them, so without this an opened guide would close on every visit.
 */
const openGuides = new Set<string>();

/**
 * What a page is for, and how to use it.
 *
 * `purpose` is the page's one description and always shows, directly under the
 * page title. The steps start closed and open on click.
 */
export function PageGuide({
  purpose,
  steps,
  goodLooksLike,
}: {
  purpose: string;
  steps: string[];
  goodLooksLike?: string;
}) {
  const [open, setOpen] = useState(openGuides.has(purpose));
  const bodyId = useId();

  function toggle(): void {
    if (open) openGuides.delete(purpose);
    else openGuides.add(purpose);
    setOpen(!open);
  }

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">{purpose}</p>

      <section className="rounded-lg border border-border bg-card">
        <Button
          type="button"
          variant="ghost"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={bodyId}
          className="h-auto w-full justify-start gap-2 rounded-lg px-4 py-2.5 text-sm"
        >
          <ChevronRight
            aria-hidden
            className={cn('text-muted-foreground transition-transform', open && 'rotate-90')}
          />
          How to use this page
        </Button>

        <div id={bodyId} hidden={!open} className="space-y-3 px-4 pb-4 pl-10 text-sm">
          <ol className="max-w-3xl list-decimal space-y-1.5 pl-4 leading-relaxed marker:text-muted-foreground">
            {steps.map((step) => (
              <li key={step} className="pl-1.5">
                {step}
              </li>
            ))}
          </ol>
          {goodLooksLike !== undefined && (
            <p className="flex max-w-3xl gap-2 leading-relaxed text-muted-foreground">
              <CircleCheck aria-hidden className="mt-1 size-4 shrink-0 text-ok-foreground" />
              <span>
                <span className="text-ok-foreground">A good result: </span>
                {goodLooksLike}
              </span>
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
