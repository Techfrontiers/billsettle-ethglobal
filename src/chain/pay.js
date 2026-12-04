// src/chain/pay.js — REAL Hedera testnet payment (written Dec 4, Day 2-ready).
//
// The module owns ONLY the payment mechanic. It never holds, reads, or
// asks for a private key: the Hedera Client is passed in, and the Client
// is built by the Signing Service (the only component that ever touches
// the operator key) from its own environment. The Agent Loop calls this
// only after the Policy Engine approved AND the Signing Service
// authorized; this module does not decide anything.
//
// Flow: build the transfer -> submit -> wait for receipt -> fetch the
// transaction RECORD and verify the actual transfers match exactly what
// was approved (right seller wallet, right amount, right direction).
// A receipt with status SUCCESS alone is not enough: VERIFIED means the
// record proves the money moved as approved. Anything else throws and
// the purchase stays UNVERIFIED (never claim success).
//
// Live run is Day 2 (needs the operator key on the box). Until then this
// is verified build-only: buildTransfer and verifyRecord are pure and
// covered by test/chain.test.js with no network and no key.

import { TransferTransaction, Hbar, AccountId, Status } from '@hashgraph/sdk';

const HASHSCAN_TX = 'https://hashscan.io/testnet/transaction/';
const MEMO_PREFIX = 'billsettle ';

// Pure: build the exact transfer the policy approved.
// operator pays `amountHbar` to `sellerWallet`. Nothing else moves.
export function buildTransfer({ operatorId, sellerWallet, amountHbar, purchaseId }) {
  if (!operatorId || !sellerWallet) throw new Error('PAY_MISSING_WALLET');
  if (!Number.isFinite(amountHbar) || amountHbar <= 0) throw new Error('PAY_BAD_AMOUNT');
  const tx = new TransferTransaction()
    .addHbarTransfer(AccountId.fromString(operatorId), new Hbar(-amountHbar))
    .addHbarTransfer(AccountId.fromString(sellerWallet), new Hbar(amountHbar));
  if (purchaseId) {
    // Memo max 100 bytes; keep it short so it never throws on long ids.
    tx.setTransactionMemo((MEMO_PREFIX + purchaseId).slice(0, 100));
  }
  return tx;
}

// Pure: verify a transaction record against the approved purchase.
// Throws on the first mismatch; returns true only on an exact match.
// `record` is a @hashgraph/sdk TransactionRecord (or a test double with
// the same shape: { receipt: { status }, transfers: [{ accountId, amount }] }).
export function verifyRecord({ record, operatorId, sellerWallet, amountHbar }) {
  if (!record || !record.receipt) throw new Error('PAY_NO_RECORD');
  if (String(record.receipt.status) !== String(Status.Success)) {
    throw new Error(`PAY_RECEIPT_${record.receipt.status}`);
  }
  // The record's transfer list is the NET movement per account, and the
  // operator also pays the transaction fee out of the same account — so
  // the operator's entry is -(principal + fee), never exactly -principal.
  // (Real record: operator -1,200,643 = 1,000,000 principal + 200,643 fee;
  // seller +1,000,000 exactly; fee account +200,643.) The seller pays no
  // fee, so its entry must be exactly +principal. Verify: receipt SUCCESS,
  // seller got exactly the approved amount, and the operator paid at least
  // the principal (the rest is the network fee).
  const tinybars = Math.round(amountHbar * 100_000_000);
  const transfers = record.transfers || [];
  const find = (accountId) =>
    transfers.find((t) => String(t.accountId) === String(accountId));
  const out = find(operatorId);
  const into = find(sellerWallet);
  const amountOf = (t) =>
    t && t.amount && typeof t.amount.toTinybars === 'function'
      ? Number(t.amount.toTinybars().toString())
      : Number(t && t.amount);
  if (!into || amountOf(into) !== tinybars) throw new Error('PAY_RECORD_SELLER_MISMATCH');
  if (!out || amountOf(out) > -tinybars) throw new Error('PAY_RECORD_OPERATOR_MISMATCH');
  return true;
}

// Real: execute the approved payment through the Signing Service's client.
// `purchase` is the policy-approved purchase { id, sellerWallet, priceHbar }.
// Returns { txId, hashscanUrl, amountHbar, sellerWallet, status: 'VERIFIED' }.
export async function executePayment({ client, operatorId, purchase, authId }) {
  if (!client) throw new Error('PAY_NO_CLIENT');
  if (!operatorId || !purchase || !purchase.sellerWallet) throw new Error('PAY_MISSING_WALLET');
  if (!Number.isFinite(purchase.priceHbar) || purchase.priceHbar <= 0) {
    throw new Error('PAY_BAD_AMOUNT');
  }
  const tx = buildTransfer({
    operatorId,
    sellerWallet: purchase.sellerWallet,
    amountHbar: purchase.priceHbar,
    purchaseId: purchase.id,
  });
  const txResponse = await tx.execute(client);
  const txId = txResponse.transactionId.toString();
  const receipt = await txResponse.getReceipt(client);
  if (String(receipt.status) !== String(Status.Success)) {
    throw new Error(`PAY_RECEIPT_${receipt.status}`);
  }
  const record = await txResponse.getRecord(client);
  verifyRecord({
    record,
    operatorId,
    sellerWallet: purchase.sellerWallet,
    amountHbar: purchase.priceHbar,
  });
  return {
    txId,
    hashscanUrl: HASHSCAN_TX + txId,
    amountHbar: purchase.priceHbar,
    sellerWallet: purchase.sellerWallet,
    status: 'VERIFIED',
    authId: authId || null,
  };
}
