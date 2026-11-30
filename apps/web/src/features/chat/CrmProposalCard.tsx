import React, { useState } from "react";
import type { CrmProposal } from "@criativo/contracts";
import { Briefcase, Check, X } from "lucide-react";

export const CrmProposalCard: React.FC<{
  proposal: CrmProposal;
  onDecide: (proposalId: string, approved: boolean) => Promise<void>;
}> = ({ proposal, onDecide }) => {
  const [busy, setBusy] = useState(false);

  const handle = async (approved: boolean) => {
    setBusy(true);
    try {
      await onDecide(proposal.proposalId, approved);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="crm-proposal-card"
      className="rounded-xl border border-studio-strong bg-studio-surface p-3.5 space-y-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-studio-primary">
          <Briefcase className="h-4 w-4 text-studio-success" />
          <span>Proposta de CRM (`crm_propose`)</span>
        </div>
        <span className="rounded-full bg-studio-warning/15 px-2 py-0.5 text-[10.5px] font-semibold text-studio-warning">
          {proposal.status}
        </span>
      </div>
      <p className="text-[12.5px] text-studio-secondary">{proposal.summary}</p>
      <pre className="rounded-lg bg-studio-native-canvas p-2 text-[11px] font-mono text-studio-muted overflow-x-auto">
        {JSON.stringify(proposal.diffJson, null, 2)}
      </pre>
      {proposal.status === "pending" && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handle(true)}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-[12px] font-semibold text-white"
          >
            <Check className="h-3.5 w-3.5" /> Confirmar CRM
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handle(false)}
            className="inline-flex items-center gap-1 rounded-lg bg-studio-control-active hover:bg-studio-control-hover px-3 py-1.5 text-[12px] text-studio-primary"
          >
            <X className="h-3.5 w-3.5" /> Rejeitar
          </button>
        </div>
      )}
    </div>
  );
};
