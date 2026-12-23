import { useEffect, useState } from 'react';

import { api, asError } from '../api';
import type { LabExchange } from '../api';

import { ExchangeDetail } from './ExchangeDetail';
import { ErrorNotice, Loading } from './ui';

/**
 * One recorded request, fetched when it is opened.
 *
 * Give it `key={exchangeId}`: a new id is then a new panel, and a slow answer
 * for the previous one cannot land under the wrong row.
 */
export function ExchangePanel({ exchangeId }: { exchangeId: string }) {
  const [detail, setDetail] = useState<LabExchange | null>(null);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    let live = true;
    api
      .exchange(exchangeId)
      .then((exchange) => {
        if (live) setDetail(exchange);
      })
      .catch((err: unknown) => {
        if (live) setError(asError(err));
      });
    return () => {
      live = false;
    };
  }, [exchangeId]);

  if (error !== null) {
    return (
      <div className="p-4">
        <ErrorNotice error={error} title="Could not load this request" compact />
      </div>
    );
  }
  if (detail === null) return <Loading>Loading the request…</Loading>;
  return <ExchangeDetail exchange={detail} />;
}
