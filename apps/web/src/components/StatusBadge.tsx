import React from 'react';

const STATUS_MAP: Record<string, { label: string; dot: string; badge: string }> = {
  CONNECTED: {
    label: 'Conectado',
    dot: 'bg-emerald-500',
    badge: 'text-emerald-700 bg-emerald-50 border-emerald-200 dark:text-emerald-400 dark:bg-emerald-950/50 dark:border-emerald-800',
  },
  CONNECTING: {
    label: 'Conectando',
    dot: 'bg-blue-500 animate-pulse',
    badge: 'text-blue-700 bg-blue-50 border-blue-200 dark:text-blue-400 dark:bg-blue-950/50 dark:border-blue-800',
  },
  AWAITING_CONNECTION: {
    label: 'Aguardando conexão',
    dot: 'bg-amber-500',
    badge: 'text-amber-700 bg-amber-50 border-amber-200 dark:text-amber-400 dark:bg-amber-950/50 dark:border-amber-800',
  },
  DISCONNECTED: {
    label: 'Desconectado',
    dot: 'bg-slate-400',
    badge: 'text-slate-600 bg-slate-100 border-slate-200 dark:text-zinc-400 dark:bg-zinc-800 dark:border-zinc-700',
  },
  PARTICIPATING: {
    label: 'Participando da rede',
    dot: 'bg-brand-600',
    badge: 'text-brand-700 bg-brand-50 border-brand-200 dark:text-brand-300 dark:bg-brand-950/50 dark:border-brand-800',
  },
  OUT_OF_NETWORK: {
    label: 'Fora da rede',
    dot: 'bg-slate-400',
    badge: 'text-slate-600 bg-slate-100 border-slate-200 dark:text-zinc-400 dark:bg-zinc-800 dark:border-zinc-700',
  },
  MAINTENANCE: {
    label: 'Em manutenção',
    dot: 'bg-purple-500',
    badge: 'text-purple-700 bg-purple-50 border-purple-200 dark:text-purple-300 dark:bg-purple-950/50 dark:border-purple-800',
  },
  CONNECTION_ERROR: {
    label: 'Erro de conexão',
    dot: 'bg-red-500',
    badge: 'text-red-700 bg-red-50 border-red-200 dark:text-red-400 dark:bg-red-950/50 dark:border-red-800',
  },
  SUSPENDED_DELINQUENCY: {
    label: 'Suspenso por inadimplência',
    dot: 'bg-red-600',
    badge: 'text-red-700 bg-red-50 border-red-200 dark:text-red-400 dark:bg-red-950/50 dark:border-red-800',
  },
  PROVIDER_RESTRICTED: {
    label: 'Restrito pelo provedor',
    dot: 'bg-red-600',
    badge: 'text-red-700 bg-red-50 border-red-200 dark:text-red-400 dark:bg-red-950/50 dark:border-red-800',
  },
};

export const StatusBadge: React.FC<{ status: string }> = ({ status }) => {
  const cfg = STATUS_MAP[status] || {
    label: status,
    dot: 'bg-slate-400',
    badge: 'text-slate-600 bg-slate-100 border-slate-200',
  };
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${cfg.badge}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${cfg.dot}`} />
      {cfg.label}
    </span>
  );
};

const HEALTH_MAP: Record<string, { label: string; cls: string }> = {
  EXCELLENT: { label: 'Excelente', cls: 'text-emerald-700 bg-emerald-50 border-emerald-200 dark:text-emerald-400 dark:bg-emerald-950/50 dark:border-emerald-800' },
  GOOD: { label: 'Boa', cls: 'text-teal-700 bg-teal-50 border-teal-200 dark:text-teal-400 dark:bg-teal-950/50 dark:border-teal-800' },
  REGULAR: { label: 'Regular', cls: 'text-amber-700 bg-amber-50 border-amber-200 dark:text-amber-400 dark:bg-amber-950/50 dark:border-amber-800' },
  UNSTABLE: { label: 'Instável', cls: 'text-orange-700 bg-orange-50 border-orange-200 dark:text-orange-400 dark:bg-orange-950/50 dark:border-orange-800' },
  CRITICAL: { label: 'Crítica', cls: 'text-red-700 bg-red-50 border-red-200 dark:text-red-400 dark:bg-red-950/50 dark:border-red-800' },
};

export const HealthBadge: React.FC<{ score: number; classification: string }> = ({ score, classification }) => {
  const cfg = HEALTH_MAP[classification] || HEALTH_MAP.REGULAR;
  return (
    <span
      title="Indicador operacional baseado apenas em métricas verificáveis (disponibilidade, entrega, desconexões e erros). Não representa probabilidade de banimento."
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${cfg.cls}`}
    >
      Saúde: {score}/100 ({cfg.label})
    </span>
  );
};
