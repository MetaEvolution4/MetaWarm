import React, { useEffect, useState } from 'react';
import {
  Flame,
  Users,
  Smartphone,
  DollarSign,
  ShieldAlert,
  RefreshCw,
  LogOut,
  CheckCircle2,
  Ban,
  Settings,
  FileText,
  ArrowLeft,
} from 'lucide-react';
import { apiFetch } from '../lib/api';

interface AdminDashboardProps {
  onLogout: () => void;
  onSwitchToClient?: () => void;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({ onLogout, onSwitchToClient }) => {
  const [tab, setTab] = useState<'tenants' | 'invoices' | 'audit' | 'settings'>('tenants');
  const [kpi, setKpi] = useState<any>(null);
  const [tenants, setTenants] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [jobs, setJobs] = useState<any[]>([]);
  const [settings, setSettings] = useState<any[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  const loadAll = async () => {
    const [d, t, i, a, j, s] = await Promise.all([
      apiFetch('/admin/dashboard'),
      apiFetch('/admin/tenants'),
      apiFetch('/admin/invoices'),
      apiFetch('/admin/audit-logs'),
      apiFetch('/admin/jobs'),
      apiFetch('/admin/settings'),
    ]);
    setKpi(d);
    setTenants(t);
    setInvoices(i);
    setAuditLogs(a);
    setJobs(j);
    setSettings(s);
  };

  useEffect(() => {
    loadAll();
  }, []);

  const suspendTenant = async (id: string) => {
    const reason = prompt('Informe o motivo do bloqueio/suspensão:');
    if (!reason) return;
    await apiFetch(`/admin/tenants/${id}/suspend`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
    setMsg('Cliente suspenso com registro de auditoria.');
    loadAll();
  };

  const reactivateTenant = async (id: string) => {
    await apiFetch(`/admin/tenants/${id}/reactivate`, { method: 'POST' });
    setMsg('Cliente reativado com sucesso.');
    loadAll();
  };

  const manualPay = async (invoiceId: string) => {
    await apiFetch(`/admin/invoices/${invoiceId}/manual-pay`, {
      method: 'POST',
      body: JSON.stringify({ method: 'PIX' }),
    });
    setMsg('Pagamento manual registrado e cliente regularizado.');
    loadAll();
  };

  const runDelinquency = async () => {
    const res = await apiFetch('/admin/billing/run-delinquency', { method: 'POST' });
    setMsg(`Verificação executada: ${res.checked} faturas analisadas, ${res.suspendedCount} suspensões aplicadas.`);
    loadAll();
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-zinc-950 p-4 md:p-8">
      <div className="max-w-6xl mx-auto space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-5">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-brand-600/10 flex items-center justify-center">
              <Flame className="h-6 w-6 text-brand-600" />
            </div>
            <div>
              <h1 className="text-lg font-bold">MetaWarm — Painel Administrativo Geral</h1>
              <p className="text-xs text-slate-500">Gestão multiempresa, faturamento, auditoria e infraestrutura</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {onSwitchToClient && (
              <button
                onClick={onSwitchToClient}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-zinc-700 px-3 py-2 text-xs font-medium"
              >
                <ArrowLeft className="h-4 w-4" /> Painel Cliente
              </button>
            )}
            <button
              onClick={loadAll}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-zinc-700 px-3 py-2 text-xs font-medium"
            >
              <RefreshCw className="h-4 w-4" /> Atualizar
            </button>
            <button
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 dark:bg-zinc-800 text-white px-3 py-2 text-xs font-medium"
            >
              <LogOut className="h-4 w-4" /> Sair
            </button>
          </div>
        </header>

        {msg && (
          <div className="rounded-xl bg-brand-50 dark:bg-brand-950/40 border border-brand-200 dark:border-brand-800 px-4 py-3 text-sm text-brand-700 dark:text-brand-300">
            {msg}
          </div>
        )}

        {kpi && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                <span>Clientes</span>
                <Users className="h-4 w-4 text-brand-600" />
              </div>
              <div className="text-2xl font-bold">{kpi.clients.total}</div>
              <p className="text-xs text-slate-500 mt-1">
                Ativos: {kpi.clients.active} · Trial: {kpi.clients.trial} · Inadimpl.: {kpi.clients.overdue}
              </p>
            </div>

            <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                <span>Números na Plataforma</span>
                <Smartphone className="h-4 w-4 text-emerald-600" />
              </div>
              <div className="text-2xl font-bold">{kpi.phones.total}</div>
              <p className="text-xs text-slate-500 mt-1">
                Conectados: {kpi.phones.connected} · Rede: {kpi.phones.activeInNetwork} · Susp.: {kpi.phones.suspended}
              </p>
            </div>

            <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                <span>MRR / Receita Recebida</span>
                <DollarSign className="h-4 w-4 text-brand-600" />
              </div>
              <div className="text-2xl font-bold text-emerald-600">R$ {kpi.revenue.mrr.toFixed(2)}</div>
              <p className="text-xs text-slate-500 mt-1">
                Recebida: R$ {kpi.revenue.received.toFixed(2)} · Atraso: R$ {kpi.revenue.overdue.toFixed(2)}
              </p>
            </div>

            <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                <span>Churn & Custo Operacional</span>
                <ShieldAlert className="h-4 w-4 text-amber-500" />
              </div>
              <div className="text-2xl font-bold">{kpi.revenue.churnRatePct}%</div>
              <p className="text-xs text-slate-500 mt-1">
                Custo/número: R$ {kpi.revenue.operationalCostPerNumber.toFixed(2)} (Total R$ {kpi.revenue.estimatedMonthlyCost.toFixed(2)})
              </p>
            </div>
          </div>
        )}

        <div className="flex gap-2 border-b border-slate-200 dark:border-zinc-800 pb-2">
          {[
            { id: 'tenants', label: 'Clientes' },
            { id: 'invoices', label: 'Cobranças & Inadimplência' },
            { id: 'audit', label: 'Auditoria & Filas' },
            { id: 'settings', label: 'Limites Operacionais' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id as any)}
              className={`px-4 py-2 rounded-xl text-sm font-medium transition ${
                tab === t.id
                  ? 'bg-brand-600 text-white'
                  : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'tenants' && (
          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-zinc-800/50 text-left text-xs text-slate-500">
                <tr>
                  <th className="p-4">Cliente</th>
                  <th className="p-4">Documento</th>
                  <th className="p-4">Números</th>
                  <th className="p-4">Financeiro</th>
                  <th className="p-4">Cadastro</th>
                  <th className="p-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                {tenants.map((t) => (
                  <tr key={t.id}>
                    <td className="p-4">
                      <div className="font-semibold">{t.legalName}</div>
                      <div className="text-xs text-slate-500">{t.email}</div>
                    </td>
                    <td className="p-4 text-xs">{t.documentType} {t.documentNumber}</td>
                    <td className="p-4 text-xs">{t.totalPhones} / {t.contractedNumbers} ({t.connectedPhones} conectados)</td>
                    <td className="p-4 text-xs font-medium">{t.financialStatus}</td>
                    <td className="p-4 text-xs font-medium">{t.registrationStatus}</td>
                    <td className="p-4 text-right space-x-2">
                      {t.financialStatus !== 'SUSPENDED' && t.registrationStatus !== 'BLOCKED' ? (
                        <button
                          onClick={() => suspendTenant(t.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-200 text-red-600 px-2.5 py-1 text-xs hover:bg-red-50"
                        >
                          <Ban className="h-3.5 w-3.5" /> Suspender
                        </button>
                      ) : (
                        <button
                          onClick={() => reactivateTenant(t.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 text-emerald-600 px-2.5 py-1 text-xs hover:bg-emerald-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Reativar
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {tenants.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-400">
                      Nenhum cliente cadastrado ainda.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'invoices' && (
          <div className="space-y-4">
            <div className="flex justify-end">
              <button
                onClick={runDelinquency}
                className="rounded-xl bg-brand-600 hover:bg-brand-700 text-white px-4 py-2 text-xs font-semibold"
              >
                Executar Verificação de Inadimplência Agora
              </button>
            </div>
            <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-zinc-800/50 text-left text-xs text-slate-500">
                  <tr>
                    <th className="p-4">Cliente</th>
                    <th className="p-4">Período</th>
                    <th className="p-4">Vencimento</th>
                    <th className="p-4">Valor</th>
                    <th className="p-4">Status</th>
                    <th className="p-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                  {invoices.map((row) => (
                    <tr key={row.invoice.id}>
                      <td className="p-4 font-medium">{row.tenantName}</td>
                      <td className="p-4 text-xs">{row.invoice.referencePeriod}</td>
                      <td className="p-4 text-xs">{row.invoice.dueDate}</td>
                      <td className="p-4 font-semibold">R$ {row.invoice.totalAmount}</td>
                      <td className="p-4 text-xs font-semibold">{row.invoice.status}</td>
                      <td className="p-4 text-right">
                        {row.invoice.status !== 'PAID' && (
                          <button
                            onClick={() => manualPay(row.invoice.id)}
                            className="rounded-lg bg-emerald-600 text-white px-3 py-1 text-xs font-medium"
                          >
                            Baixa Manual
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'audit' && (
          <div className="grid md:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-5">
              <h3 className="font-semibold text-sm flex items-center gap-2 mb-3">
                <FileText className="h-4 w-4 text-brand-600" /> Logs de Auditoria Recentes
              </h3>
              <div className="space-y-2 max-h-96 overflow-y-auto text-xs">
                {auditLogs.map((l) => (
                  <div key={l.id} className="border-b border-slate-100 dark:border-zinc-800 pb-2">
                    <div className="font-semibold text-slate-800 dark:text-zinc-200">{l.action}</div>
                    <div className="text-slate-500">
                      {l.entityType} · {new Date(l.createdAt).toLocaleString('pt-BR')}
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-5">
              <h3 className="font-semibold text-sm flex items-center gap-2 mb-3">
                <Settings className="h-4 w-4 text-brand-600" /> Execuções de Filas (BullMQ)
              </h3>
              <div className="space-y-2 max-h-96 overflow-y-auto text-xs">
                {jobs.map((j) => (
                  <div key={j.id} className="border-b border-slate-100 dark:border-zinc-800 pb-2">
                    <div className="font-semibold">
                      {j.queueName} · {j.jobName} ({j.status})
                    </div>
                    <div className="text-slate-500">
                      Tentativas: {j.attempts} · {new Date(j.startedAt).toLocaleString('pt-BR')}
                    </div>
                    {j.errorMessage && <div className="text-red-500">{j.errorMessage}</div>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === 'settings' && (
          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 space-y-4">
            <h3 className="font-semibold text-sm">Configurações Globais do Sistema</h3>
            {settings.map((s) => (
              <div key={s.id} className="rounded-xl border border-slate-200 dark:border-zinc-800 p-4">
                <div className="font-semibold text-sm">{s.key}</div>
                <p className="text-xs text-slate-500 mb-2">{s.description}</p>
                <pre className="text-xs bg-slate-50 dark:bg-zinc-950 p-3 rounded-lg overflow-x-auto">
                  {JSON.stringify(s.value, null, 2)}
                </pre>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
