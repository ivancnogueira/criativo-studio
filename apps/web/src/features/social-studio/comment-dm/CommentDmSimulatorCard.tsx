import React, { useEffect, useState } from "react";
import type { AutomationTriggerType, CommentDmRule, DryRunSimulationResult } from "@criativo/contracts";
import { Play } from "lucide-react";
import { commentDmApi } from "../../../lib/comment-dm-api";
import { CommentDmSelect } from "./CommentDmSelect";

const TRIGGER_LABELS: Record<AutomationTriggerType, string> = {
  comment: "Comentário",
  story_reply: "Resposta de Story",
  story_mention: "Menção em Story",
  dm_keyword: "Palavra-chave no Direct",
  default_reply: "Resposta Padrão (DM)",
};

export const CommentDmSimulatorCard: React.FC<{
  rules: CommentDmRule[];
  defaultRuleId?: string;
}> = ({ rules, defaultRuleId }) => {
  const [selectedRuleId, setSelectedRuleId] = useState(defaultRuleId ?? rules[0]?.rule_id ?? "");
  const [simComment, setSimComment] = useState("Eu quero receber!");
  const [simClickButton, setSimClickButton] = useState(true);
  const [simIsReply, setSimIsReply] = useState(false);
  const [simIsLive, setSimIsLive] = useState(false);
  const [simResult, setSimResult] = useState<DryRunSimulationResult | null>(null);

  useEffect(() => {
    if (defaultRuleId) {
      setSelectedRuleId(defaultRuleId);
    }
  }, [defaultRuleId]);

  const effectiveRuleId = selectedRuleId || defaultRuleId || rules[0]?.rule_id || "";
  const selectedRule = rules.find((r) => r.rule_id === effectiveRuleId) ?? rules[0] ?? null;
  const effectiveTrigger: AutomationTriggerType = selectedRule?.trigger_type ?? "comment";
  const isCommentTrigger = effectiveTrigger === "comment";

  return (
    <div className="rounded-2xl border border-studio bg-studio-native-canvas p-5 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-studio-primary">Simulador Dry-Run (0 chamadas HTTP na Meta)</h2>
        {selectedRule && (
          <span className="rounded-full border border-studio-info/35 bg-studio-info/10 px-2.5 py-0.5 text-[10px] font-semibold text-studio-info">
            Gatilho: {TRIGGER_LABELS[effectiveTrigger]}
          </span>
        )}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <CommentDmSelect
          value={effectiveRuleId}
          onChange={(val) => {
            setSelectedRuleId(val);
            setSimResult(null);
          }}
          placeholder="Selecione uma regra para testar"
          options={rules.map((r) => ({
            value: r.rule_id,
            label: `${r.nome} (${TRIGGER_LABELS[r.trigger_type ?? "comment"]})`,
          }))}
        />
        <input
          value={simComment}
          onChange={(e) => setSimComment(e.target.value)}
          placeholder={
            isCommentTrigger
              ? "Comentário simulado do seguidor"
              : "Mensagem/resposta simulada no Direct ou Story"
          }
          className="rounded-lg border border-studio-strong bg-studio-inset px-3 py-2 text-studio-primary"
        />
      </div>

      {isCommentTrigger ? (
        <div className="flex flex-wrap gap-3 text-studio-secondary">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={simClickButton} onChange={(e) => setSimClickButton(e.target.checked)} />
            <span>Simular clique do seguidor no botão CTA (abre 24h)</span>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={simIsReply} onChange={(e) => setSimIsReply(e.target.checked)} />
            <span>É réplica de outro comentário</span>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={simIsLive} onChange={(e) => setSimIsLive(e.target.checked)} />
            <span>Comentário em Live</span>
          </label>
        </div>
      ) : (
        <p className="text-[11px] text-studio-muted">
          Gatilhos de Direct/Story abrem automaticamente a janela oficial de 24h quando o seguidor envia a interação.
        </p>
      )}

      <button
        type="button"
        disabled={!effectiveRuleId}
        onClick={async () => {
          if (!effectiveRuleId) return;
          const res = await commentDmApi.simulate({
            rule_id: effectiveRuleId,
            comment_text: simComment,
            trigger_type: effectiveTrigger,
            is_comment_reply: isCommentTrigger ? simIsReply : false,
            is_live_comment: isCommentTrigger ? simIsLive : false,
            simulated_button_clicks: isCommentTrigger && simClickButton ? ["open"] : [],
          });
          setSimResult(res);
        }}
        className="inline-flex items-center gap-1.5 rounded-xl bg-studio-info px-4 py-2 font-semibold text-white hover:opacity-90 disabled:opacity-50"
      >
        <Play className="h-3.5 w-3.5" /> Rodar Simulação Passo a Passo
      </button>

      {simResult && (
        <div className="rounded-xl border border-studio-strong bg-studio-frame p-3.5 space-y-2">
          <div className="font-semibold">
            {simResult.matched ? (
              <span className="text-studio-success">Disparou regra: {simResult.rule_name}</span>
            ) : (
              <span className="text-studio-warning">Pulada: {simResult.skip_reason}</span>
            )}
          </div>
          {simResult.trace.map((st) => (
            <div key={st.step} className="rounded border border-studio bg-studio-canvas px-3 py-2 text-studio-primary">
              <span className="font-mono text-[10px] text-studio-muted mr-2">
                #{st.step} [{st.window_required}]
              </span>
              <span>{st.description}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
