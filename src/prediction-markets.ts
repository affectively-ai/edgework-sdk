export interface EdgeworkPredictionMarketClientOptions {
  readonly baseUrl: string;
  readonly bearerToken?: string;
}

export interface SettlePredictionMarketRequest {
  readonly eventId: string;
  readonly resolvedOutcomeId: string;
  readonly resolverDid?: string;
  readonly payoutEdgework?: number;
  readonly contractTxHash?: string;
}

export interface SubmitPredictionMarketOrderRequest {
  readonly eventId: string;
  readonly orderId?: string;
  readonly outcomeId: string;
  readonly side: 'buy' | 'sell';
  readonly priceEdgework: number;
  readonly quantity: number;
  readonly expiresAt?: string;
  readonly idempotencyKey?: string;
}

export interface CancelPredictionMarketOrderRequest {
  readonly eventId: string;
  readonly orderId: string;
}

async function parseJson<T>(response: Response): Promise<T> {
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${response.status} ${text}`);
  }
  return JSON.parse(text) as T;
}

export class EdgeworkPredictionMarketClient {
  readonly #baseUrl: string;
  readonly #bearerToken?: string;

  constructor(options: EdgeworkPredictionMarketClientOptions) {
    this.#baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.#bearerToken = options.bearerToken;
  }

  async settle(request: SettlePredictionMarketRequest): Promise<unknown> {
    const response = await fetch(`${this.#baseUrl}/api/prediction-markets/settle`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        ...(this.#bearerToken ? { authorization: `Bearer ${this.#bearerToken}` } : {}),
      },
      body: JSON.stringify(request),
    });
    return parseJson<unknown>(response);
  }

  async submitOrder(request: SubmitPredictionMarketOrderRequest): Promise<unknown> {
    const response = await fetch(`${this.#baseUrl}/api/prediction-markets/orders`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        ...(this.#bearerToken ? { authorization: `Bearer ${this.#bearerToken}` } : {}),
      },
      body: JSON.stringify(request),
    });
    return parseJson<unknown>(response);
  }

  async cancelOrder(request: CancelPredictionMarketOrderRequest): Promise<unknown> {
    const response = await fetch(`${this.#baseUrl}/api/prediction-markets/orders/cancel`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        ...(this.#bearerToken ? { authorization: `Bearer ${this.#bearerToken}` } : {}),
      },
      body: JSON.stringify(request),
    });
    return parseJson<unknown>(response);
  }

  async book(eventId: string): Promise<unknown> {
    const response = await fetch(
      `${this.#baseUrl}/api/prediction-markets/book?eventId=${encodeURIComponent(eventId)}`,
      {
        headers: {
          accept: 'application/json',
          ...(this.#bearerToken ? { authorization: `Bearer ${this.#bearerToken}` } : {}),
        },
      }
    );
    return parseJson<unknown>(response);
  }

  async balances(): Promise<unknown> {
    const response = await fetch(`${this.#baseUrl}/api/prediction-markets/balances`, {
      headers: {
        accept: 'application/json',
        ...(this.#bearerToken ? { authorization: `Bearer ${this.#bearerToken}` } : {}),
      },
    });
    return parseJson<unknown>(response);
  }

  async reconciliation(eventId: string): Promise<unknown> {
    const response = await fetch(
      `${this.#baseUrl}/api/prediction-markets/reconciliation?eventId=${encodeURIComponent(eventId)}`,
      {
        headers: {
          accept: 'application/json',
          ...(this.#bearerToken ? { authorization: `Bearer ${this.#bearerToken}` } : {}),
        },
      }
    );
    return parseJson<unknown>(response);
  }

  async contract(): Promise<unknown> {
    const response = await fetch(`${this.#baseUrl}/api/prediction-markets/contract`, {
      headers: {
        accept: 'application/json',
        ...(this.#bearerToken ? { authorization: `Bearer ${this.#bearerToken}` } : {}),
      },
    });
    return parseJson<unknown>(response);
  }
}
