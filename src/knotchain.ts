/**
 * Knotchain bridge for Edgework agents
 *
 * Anchor inference results and register agent identities on-chain.
 */

import type { KnotchainClient, SubmitReceipt } from '@a0n/knotchain-sdk';
import type { Wallet } from '@a0n/knotchain-sdk';
import type { DataAnchorPayload, IdentityRegisterPayload } from '@a0n/knotchain-sdk';

export interface InferenceResult {
  modelId: string;
  promptHash: string;
  outputHash: string;
  latencyMs: number;
}

export async function anchorInferenceResult(
  client: KnotchainClient,
  wallet: Wallet,
  result: InferenceResult
): Promise<SubmitReceipt> {
  const payload: DataAnchorPayload = {
    type: 'data.anchor',
    contentHash: result.outputHash,
    contentType: 'application/vnd.forkjoin.inference-result+json',
    metadata: {
      modelId: result.modelId,
      latencyMs: result.latencyMs,
      anchoredAt: new Date().toISOString(),
    },
  };
  return client.submit(wallet, { payload });
}

export async function registerAgentIdentity(
  client: KnotchainClient,
  wallet: Wallet
): Promise<SubmitReceipt> {
  const payload: IdentityRegisterPayload = {
    type: 'identity.register',
    did: wallet.did,
    publicKeyHex: wallet.publicKeyHex,
  };
  return client.submit(wallet, { payload });
}
