'use client';

import { use } from 'react';
import { AccountLedger } from '@/components/account-ledger';

export default function ReceivableLedgerPage({ params }: { params: Promise<{ partyId: string }> }) {
  const { partyId } = use(params);
  return <AccountLedger partyId={partyId} kind="RECEIVABLE" />;
}
