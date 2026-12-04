// test/chain.test.js — build-only verification of the real payment module.
// NO network, NO key, NO submission. A throwaway key is generated only to
// prove a Client can be built; it is never funded and never leaves the test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Hbar, AccountId, Client, PrivateKey, Status } from '@hashgraph/sdk';
import { buildTransfer, verifyRecord, executePayment } from '../src/chain/pay.js';

const OPERATOR = '0.0.11628718';
const SELLER = '0.0.1001';

test('buildTransfer builds the exact approved transfer (0.01 HBAR)', () => {
  const tx = buildTransfer({
    operatorId: OPERATOR,
    sellerWallet: SELLER,
    amountHbar: 0.01,
    purchaseId: 'PUR-20261204-001',
  });
  const legs = tx.hbarTransfers; // SDK transfer map — read via .get(AccountId)
  assert.equal(Number(legs.get(AccountId.fromString(OPERATOR)).toTinybars().toString()), -1000000);
  assert.equal(Number(legs.get(AccountId.fromString(SELLER)).toTinybars().toString()), 1000000);
});

test('buildTransfer rejects bad amounts and missing wallets', () => {
  assert.throws(() => buildTransfer({ operatorId: OPERATOR, sellerWallet: SELLER, amountHbar: 0 }), /PAY_BAD_AMOUNT/);
  assert.throws(() => buildTransfer({ operatorId: OPERATOR, sellerWallet: SELLER, amountHbar: -0.01 }), /PAY_BAD_AMOUNT/);
  assert.throws(() => buildTransfer({ operatorId: OPERATOR, sellerWallet: SELLER, amountHbar: NaN }), /PAY_BAD_AMOUNT/);
  assert.throws(() => buildTransfer({ operatorId: '', sellerWallet: SELLER, amountHbar: 0.01 }), /PAY_MISSING_WALLET/);
  assert.throws(() => buildTransfer({ operatorId: OPERATOR, sellerWallet: '', amountHbar: 0.01 }), /PAY_MISSING_WALLET/);
});

function fakeRecord({ status, sellerAmount = 1000000, operatorAmount = -1000000 } = {}) {
  return {
    receipt: { status: status || Status.Success },
    transfers: [
      { accountId: AccountId.fromString(OPERATOR), amount: Hbar.fromTinybars(operatorAmount) },
      { accountId: AccountId.fromString(SELLER), amount: Hbar.fromTinybars(sellerAmount) },
    ],
  };
}

test('verifyRecord passes on an exact record', () => {
  assert.equal(
    verifyRecord({ record: fakeRecord(), operatorId: OPERATOR, sellerWallet: SELLER, amountHbar: 0.01 }),
    true,
  );
});

test('verifyRecord passes on a real record (operator net includes the fee)', () => {
  // Real testnet record (diag 2026-12-04): seller got exactly 0.01 HBAR,
  // operator net is -(principal + fee), fee account got the fee.
  const record = {
    receipt: { status: Status.Success },
    transfers: [
      { accountId: AccountId.fromString('0.0.802'), amount: Hbar.fromTinybars(200643) },
      { accountId: AccountId.fromString(SELLER), amount: Hbar.fromTinybars(1000000) },
      { accountId: AccountId.fromString(OPERATOR), amount: Hbar.fromTinybars(-1200643) },
    ],
  };
  assert.equal(
    verifyRecord({ record, operatorId: OPERATOR, sellerWallet: SELLER, amountHbar: 0.01 }),
    true,
  );
});

test('verifyRecord throws on a wrong amount or wrong seller', () => {
  assert.throws(
    () => verifyRecord({ record: fakeRecord({ sellerAmount: 900000 }), operatorId: OPERATOR, sellerWallet: SELLER, amountHbar: 0.01 }),
    /PAY_RECORD_SELLER_MISMATCH/,
  );
  assert.throws(
    () => verifyRecord({ record: fakeRecord({ operatorAmount: -900000 }), operatorId: OPERATOR, sellerWallet: SELLER, amountHbar: 0.01 }),
    /PAY_RECORD_OPERATOR_MISMATCH/,
  );
});

test('verifyRecord throws when the receipt is not SUCCESS', () => {
  assert.throws(
    () => verifyRecord({ record: fakeRecord({ status: 'CONTRACT_REVERT_EXECUTED' }), operatorId: OPERATOR, sellerWallet: SELLER, amountHbar: 0.01 }),
    /PAY_RECEIPT_/,
  );
});

test('executePayment refuses to run without a client (no key, no network)', async () => {
  await assert.rejects(
    () => executePayment({
      client: null,
      operatorId: OPERATOR,
      purchase: { id: 'PUR-1', sellerWallet: SELLER, priceHbar: 0.01 },
    }),
    /PAY_NO_CLIENT/,
  );
});

test('a Client can be built with a throwaway key (build-only, never funded)', () => {
  const key = PrivateKey.generateED25519();
  const client = Client.forTestnet();
  client.setOperator(AccountId.fromString(OPERATOR), key);
  assert.equal(client.operatorAccountId.toString(), OPERATOR);
  client.close();
});
