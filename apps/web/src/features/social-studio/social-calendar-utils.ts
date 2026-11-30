import React from "react";
import type { EditorialPostFormato, EditorialPostStatus } from "@criativo/contracts";
import { Film, Image as ImageIcon, Layers, Smartphone } from "lucide-react";

export const FORMAT_META: Record<
  EditorialPostFormato,
  { label: string; colorClass: string; Icon: React.FC<{ className?: string }> }
> = {
  feed_4_5: { label: "Feed 4:5", colorClass: "text-studio-info bg-studio-info/15", Icon: ImageIcon },
  carrossel: { label: "Carrossel", colorClass: "text-studio-success bg-studio-success/15", Icon: Layers },
  reels: { label: "Reels", colorClass: "text-[#B85738] dark:text-[#D97757] bg-[#D97757]/15", Icon: Film },
  story: { label: "Story", colorClass: "text-studio-warning bg-studio-warning/15", Icon: Smartphone },
};

export const STATUS_META: Record<EditorialPostStatus, { label: string; badgeClass: string }> = {
  ideia: { label: "Ideia", badgeClass: "bg-studio-control text-studio-secondary" },
  rascunho: { label: "Rascunho", badgeClass: "bg-studio-info/15 text-studio-info" },
  em_producao: { label: "Em produção", badgeClass: "bg-studio-warning/15 text-studio-warning" },
  aprovacao: { label: "Aprovação", badgeClass: "bg-violet-500/15 text-violet-700 dark:text-violet-300" },
  agendado: { label: "Agendado", badgeClass: "bg-studio-success/15 text-studio-success" },
  publicado: { label: "Publicado", badgeClass: "bg-studio-success/25 text-studio-success" },
};

export const WEEK_LABELS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

export function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function toYearMonth(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function getMondayOfWeek(d: Date): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = copy.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + diff);
  return copy;
}

export function buildMonthGrid(anchor: Date): Date[] {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const start = getMondayOfWeek(first);
  const days: Date[] = [];
  for (let i = 0; i < 42; i += 1) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    days.push(d);
  }
  return days;
}
