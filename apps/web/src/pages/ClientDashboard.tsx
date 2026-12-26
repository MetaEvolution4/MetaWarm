import React, { useCallback, useEffect, useState } from 'react';
import {
  Flame,
  Power,
  Smartphone,
  Plus,
  Plug,
  Unplug,
  RefreshCw,
  Trash2,
  Settings,
  Activity,
  Users,
  BarChart3,
  CreditCard,
  HelpCircle,
  Bell,
  Sun,
  Moon,
  LogOut,
  Shield,
  Download,
  Send,
  CheckCircle2,
  AlertTriangle,
  Play,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { AuthSession, apiFetch, downloadFile } from '../lib/api';
import { connectRealtime, disconnectRealtime } from '../lib/socket';
import { StatusBadge, HealthBadge } from '../components/StatusBadge';

interface ClientDashboardProps {
  session: AuthSession;
  onLogout: () => void;
  onOpenAdmin?: () => void;
}

type TabKey = 'chips' | 'groups' | 'activity' | 'stats' | 'billing' | 'howto' | 'settings';

export const ClientDashboard: React.FC<ClientDashboardProps> = ({
  session,
  onLogout,
  onOpenAdmin,
}) => {
  const [tab, setTab] = useState<TabKey>('chips');
  const [dark, setDark] = useState(() => localStorage.getItem('metawarm_theme') === 'dark');
  const [kpi, setKpi] = useState<any>(null);
  const [phones, setPhones] = useState<any[]>([]);
  const [groups, setGroups] = useState<any[]>([]);
  const [contacts, setContacts] = useState<any[]>([]);
  const [testSessions, setTestSessions] = useState<any[]>([]);
  const [liveMessages, setLiveMessages] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [showNotifs, setShowNotifs] = useState(false);
  const [billing, setBilling] = useState<any>(null);
  const [plans, setPlans] = useState<any[]>([]);
  const [report, setReport] = useState<any>(null);
  const [reportPreset, setReportPreset] = useState('7d');
  const [reportPhoneId, setReportPhoneId] = useState('');
  const [notifPrefs, setNotifPrefs] = useState<any[]>([]);
  const [activeSessionsList, setActiveSessionsList] = useState<any[]>([]);
  const [profile, setProfile] = useState<any>(null);

  // Modals & forms
  const [showAddPhone, setShowAddPhone] = useState(false);
  const [newPhone, setNewPhone] = useState({
    phoneE164: '',
    accountName: '',
    providerType: 'SANDBOX',
    providerPhoneNumberId: '',
    providerAccessToken: '',
  });
  const [selectedActivity, setSelectedActivity] = useState<{ phone: any; data: any } | null>(null);
  const [newGroup, setNewGroup] = useState({ name: '', description: '' });
  const [joinConsent, setJoinConsent] = useState(true);
  const [testForm, setTestForm] = useState({ initiatorPhoneId: '', scenarioType: 'GREETING', customMessage: '' });
  const [twoFaQr, setTwoFaQr] = useState<{ qrCodeDataUrl: string; secret: string } | null>(null);
  const [twoFaCode, setTwoFaCode] = useState('');
  const [billingMethod, setBillingMethod] = useState<'PIX' | 'PIX_AUTO' | 'BOLETO' | 'CARD'>('PIX');
  const [couponCode, setCouponCode] = useState('');
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [qrByPhone, setQrByPhone] = useState<Record<string, string | null>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const notifyUser = (text: string, type: 'ok' | 'err' = 'ok') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 5000);
  };

  const loadCore = useCallback(async () => {
    try {
      const [d, p, n] = await Promise.all([
        apiFetch('/analytics/dashboard'),
        apiFetch('/phones'),
        apiFetch('/notifications'),
      ]);
      setKpi(d);
      setPhones(p);
      setNotifications(n);
      if (p.length > 0 && !testForm.initiatorPhoneId) {
        setTestForm((prev) => ({ ...prev, initiatorPhoneId: p[0].id }));
      }
    } catch (err) {
      notifyUser((err as Error).message, 'err');
    }
  }, [testForm.initiatorPhoneId]);

  const loadTabData = useCallback(async () => {
    try {
      if (tab === 'groups') {
        setGroups(await apiFetch('/groups'));
      } else if (tab === 'activity') {
        const [c, s, m] = await Promise.all([
          apiFetch('/network/contacts'),
          apiFetch('/network/sessions'),
          apiFetch('/network/messages'),
        ]);
        setContacts(c);
        setTestSessions(s);
        setLiveMessages(m);
      } else if (tab === 'stats') {
        const qs = new URLSearchParams({ preset: reportPreset, ...(reportPhoneId ? { phoneAccountId: reportPhoneId } : {}) });
        setReport(await apiFetch(`/analytics/report?${qs.toString()}`));
      } else if (tab === 'billing') {
        const [b, pl] = await Promise.all([apiFetch('/billing/overview'), apiFetch('/billing/plans')]);
        setBilling(b);
        setPlans(pl);
      } else if (tab === 'settings') {
        const [pr, sess, prefs] = await Promise.all([
          apiFetch('/auth/me'),
          apiFetch('/auth/sessions'),
          apiFetch('/notifications/preferences'),
        ]);
        setProfile(pr);
        setActiveSessionsList(sess);
        setNotifPrefs(prefs);
      }
    } catch (err) {
      notifyUser((err as Error).message, 'err');
    }
  }, [tab, reportPreset, reportPhoneId]);

  useEffect(() => {
    loadCore();
    connectRealtime((event, data: any) => {
      if (event === 'phone:qr' && data?.phoneAccountId) {
        setQrByPhone((prev) => ({ ...prev, [data.phoneAccountId]: data.qrCodeDataUrl ?? null }));
        if (data.connected) {
          notifyUser('WhatsApp pareado via QR Code com sucesso!');
        }
      }
      loadCore();
      loadTabData();
    });
    return () => disconnectRealtime();
  }, [loadCore, loadTabData]);

  useEffect(() => {
    loadTabData();
  }, [loadTabData]);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    localStorage.setItem('metawarm_theme', next ? 'dark' : 'light');
    document.documentElement.classList.toggle('dark', next);
  };

  const toggleMasterNetwork = async () => {
    if (busyKey) return;
    setBusyKey('master');
    try {
      const next = !kpi?.networkMasterEnabled;
      await apiFetch('/phones/network/master', {
        method: 'POST',
        body: JSON.stringify({ enabled: next }),
      });
      notifyUser(next ? 'Rede compartilhada ligada!' : 'Rede compartilhada desligada.');
      loadCore();
    } catch (err) {
      notifyUser((err as Error).message, 'err');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/phones', {
        method: 'POST',
        body: JSON.stringify({
          phoneE164: newPhone.phoneE164,
          accountName: newPhone.accountName,
          providerType: newPhone.providerType,
          ...(newPhone.providerType === 'META_CLOUD' && newPhone.providerPhoneNumberId
            ? { providerPhoneNumberId: newPhone.providerPhoneNumberId }
            : {}),
          ...(newPhone.providerType === 'META_CLOUD' && newPhone.providerAccessToken
            ? { providerAccessToken: newPhone.providerAccessToken }
            : {}),
        }),
      });
      setShowAddPhone(false);
      setNewPhone({
        phoneE164: '',
        accountName: '',
        providerType: 'SANDBOX',
        providerPhoneNumberId: '',
        providerAccessToken: '',
      });
      notifyUser('Número cadastrado com sucesso!');
      loadCore();
    } catch (err) {
      notifyUser((err as Error).message, 'err');
    }
  };

  const phoneAction = async (id: string, action: 'connect' | 'disconnect' | 'reconnect') => {
    if (busyKey) return;
    setBusyKey(`${id}:${action}`);
    try {
      const res = await apiFetch(`/phones/${id}/${action}`, { method: 'POST' });
      if (res?.awaitingQrScan) {
        if (res.qrCodeDataUrl) {
          setQrByPhone((prev) => ({ ...prev, [id]: res.qrCodeDataUrl }));
        }
        notifyUser('Escaneie o QR Code no WhatsApp do seu celular para concluir a conexão.');
      } else {
        setQrByPhone((prev) => ({ ...prev, [id]: null }));
        notifyUser(`Ação "${action}" executada.`);
      }
      loadCore();
    } catch (err) {
      notifyUser((err as Error).message, 'err');
    } finally {
      setBusyKey(null);
    }
  };

  const togglePhoneNetwork = async (phone: any) => {
    try {
      const next = phone.networkStatus !== 'PARTICIPATING';
      await apiFetch(`/phones/${phone.id}/network`, {
        method: 'POST',
        body: JSON.stringify({ participate: next, consentAccepted: true }),
      });
      notifyUser(next ? `${phone.accountName} agora participa da rede.` : `${phone.accountName} saiu da rede.`);
      loadCore();
    } catch (err) {
      notifyUser((err as Error).message, 'err');
    }
  };

  const removePhone = async (phone: any) => {
    if (!confirm(`Remover o número ${phone.accountName} (${phone.phoneE164})?`)) return;
    try {
      await apiFetch(`/phones/${phone.id}`, { method: 'DELETE' });
      notifyUser('Número removido.');
      loadCore();
    } catch (err) {
      notifyUser((err as Error).message, 'err');
    }
  };

  const openActivity = async (phone: any) => {
    try {
      const data = await apiFetch(`/phones/${phone.id}/activity`);
      setSelectedActivity({ phone, data });
    } catch (err) {
      notifyUser((err as Error).message, 'err');
    }
  };

  const handleStartTest = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/network/tests/start', {
        method: 'POST',
        body: JSON.stringify({
          initiatorPhoneId: testForm.initiatorPhoneId,
          scenarioType: testForm.scenarioType,
          ...(testForm.customMessage ? { customMessage: testForm.customMessage } : {}),
        }),
      });
      notifyUser('Sessão de teste autorizada iniciada! Resposta automática em processamento.');
      setTestForm((prev) => ({ ...prev, customMessage: '' }));
      setTimeout(() => {
        loadCore();
        loadTabData();
      }, 800);
    } catch (err) {
      notifyUser((err as Error).message, 'err');
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/groups', { method: 'POST', body: JSON.stringify(newGroup) });
      setNewGroup({ name: '', description: '' });
      notifyUser('Grupo autorizado cadastrado.');
      loadTabData();
    } catch (err) {
      notifyUser((err as Error).message, 'err');
    }
  };

  const handleJoinGroup = async (groupId: string, phoneAccountId: string) => {
    try {
      await apiFetch(`/groups/${groupId}/join`, {
        method: 'POST',
        body: JSON.stringify({ phoneAccountId, consentAccepted: joinConsent }),
      });
      notifyUser('Número associado ao grupo com consentimento registrado.');
      loadTabData();
    } catch (err) {
      notifyUser((err as Error).message, 'err');
    }
  };

  const handleLeaveGroup = async (groupId: string, phoneAccountId: string) => {
    try {
      await apiFetch(`/groups/${groupId}/leave`, {
        method: 'POST',
        body: JSON.stringify({ phoneAccountId }),
      });
      notifyUser('Número removido do grupo.');
      loadTabData();
    } catch (err) {
      notifyUser((err as Error).message, 'err');
    }
  };

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 pb-16">
      <div className="max-w-5xl mx-auto px-4 pt-6 space-y-5">
        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-2xl bg-brand-600/10 border border-brand-200 dark:border-brand-800 flex items-center justify-center">
              <Flame className="h-6 w-6 text-brand-600" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight">MetaWarm</h1>
              <p className="text-xs text-slate-500 dark:text-zinc-400">Gerenciamento de conexões</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-3 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" /> Tempo real
            </span>

            {onOpenAdmin && (
              <button
                onClick={onOpenAdmin}
                className="rounded-xl border border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-950/40 text-brand-700 dark:text-brand-300 px-3 py-2 text-xs font-semibold"
              >
                Admin Geral
              </button>
            )}

            <div className="relative">
              <button
                onClick={() => setShowNotifs(!showNotifs)}
                className="relative rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-2 hover:bg-slate-50"
                title="Notificações"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 h-4 w-4 rounded-full bg-brand-600 text-white text-[10px] flex items-center justify-center font-bold">
                    {unreadCount}
                  </span>
                )}
              </button>
              {showNotifs && (
                <div className="absolute right-0 mt-2 w-80 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 shadow-lg p-4 z-50">
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-sm font-semibold">Notificações</span>
                    <button
                      onClick={async () => {
                        await apiFetch('/notifications/read-all', { method: 'POST' });
                        loadCore();
                      }}
                      className="text-xs text-brand-600 hover:underline"
                    >
                      Marcar todas lidas
                    </button>
                  </div>
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {notifications.map((n) => (
                      <div
                        key={n.id}
                        className={`p-2.5 rounded-xl text-xs border ${n.isRead ? 'border-slate-100 dark:border-zinc-800 opacity-70' : 'border-brand-200 bg-brand-50/40 dark:bg-brand-950/20'}`}
                      >
                        <div className="font-semibold">{n.title}</div>
                        <div className="text-slate-500 dark:text-zinc-400 mt-0.5">{n.body}</div>
                      </div>
                    ))}
                    {notifications.length === 0 && (
                      <p className="text-xs text-slate-400 text-center py-4">Sem notificações.</p>
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              onClick={toggleTheme}
              className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-2"
              title="Alternar tema claro/escuro"
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              onClick={onLogout}
              className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-2 text-slate-600 dark:text-zinc-300"
              title={`Sair (${session.user.email})`}
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>

        {toast && (
          <div
            className={`rounded-xl px-4 py-3 text-sm border flex items-center gap-2 ${
              toast.type === 'err'
                ? 'bg-red-50 border-red-200 text-red-700 dark:bg-red-950/40 dark:border-red-800 dark:text-red-300'
                : 'bg-brand-50 border-brand-200 text-brand-700 dark:bg-brand-950/40 dark:border-brand-800 dark:text-brand-300'
            }`}
          >
            {toast.type === 'err' ? <AlertTriangle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
            {toast.text}
          </div>
        )}

        {/* Delinquency Banner */}
        {kpi?.financialStatus === 'SUSPENDED' && (
          <div className="rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-red-800 dark:text-red-300">
              <strong>Serviços MetaWarm suspensos por inadimplência.</strong> Sua conta pessoal do WhatsApp não é afetada. Regularize na aba Financeiro para reativação automática.
            </div>
            <button
              onClick={() => setTab('billing')}
              className="rounded-xl bg-red-600 text-white px-4 py-2 text-xs font-semibold"
            >
              Regularizar agora
            </button>
          </div>
        )}

        {/* Network Master Control Bar */}
        {(() => {
          const isNetworkActive = Boolean(kpi?.networkMasterEnabled || (kpi?.myActiveInNetwork ?? 0) > 0);
          return (
            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 flex flex-wrap items-center justify-between gap-4 shadow-sm">
              <div>
                <h2 className="text-base font-bold flex items-center gap-2">
                  <span className={`h-2.5 w-2.5 rounded-full ${isNetworkActive ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
                  {isNetworkActive ? 'Rede ligada' : 'Rede desligada'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  {isNetworkActive
                    ? 'Participação autorizada ativa continuamente na rede compartilhada MetaWarm'
                    : 'Ative a rede para permitir sessões técnicas com seus números conectados'}
                </p>
              </div>
              <button
                onClick={toggleMasterNetwork}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
                  isNetworkActive
                    ? 'border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800 hover:bg-slate-100'
                    : 'bg-brand-600 hover:bg-brand-700 text-white'
                }`}
              >
                <Power className="h-4 w-4" />
                {isNetworkActive ? 'Desligar rede' : 'Ligar rede'}
              </button>
            </div>
          );
        })()}

        {/* KPI Cards Grid (Section 10 + Section 23) */}
        {kpi && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-4 shadow-sm">
              <div className="text-xs text-slate-500 dark:text-zinc-400">Online na rede</div>
              <div className="text-3xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">
                {kpi.onlineInNetwork}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Participantes ativos reais</div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-4 shadow-sm">
              <div className="text-xs text-slate-500 dark:text-zinc-400">Meus chips ativos</div>
              <div className="text-3xl font-bold mt-1">
                {kpi.myActiveInNetwork} <span className="text-slate-400 text-xl">/ {kpi.myRegisteredNumbers}</span>
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                {kpi.myConnectedNumbers} conectados · Cota: {kpi.contractedNumbers}
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-4 shadow-sm">
              <div className="text-xs text-slate-500 dark:text-zinc-400">Mensagens enviadas</div>
              <div className="text-3xl font-bold mt-1">{kpi.messagesSentToday}</div>
              <div className="text-[11px] text-slate-400 mt-1">Hoje · {kpi.activeSessions} sessões ativas</div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-4 shadow-sm">
              <div className="text-xs text-slate-500 dark:text-zinc-400">Mensagens recebidas</div>
              <div className="text-3xl font-bold mt-1">{kpi.messagesReceivedToday}</div>
              <div className="text-[11px] text-slate-400 mt-1">
                Desconectados: {kpi.disconnectedNumbers} · Restritos: {kpi.restrictedNumbers}
              </div>
            </div>

            {/* Section 23 Mandatory Auto-Reply SLA Bar */}
            <div className="col-span-2 md:col-span-4 rounded-2xl bg-white dark:bg-zinc-900 border border-brand-200/70 dark:border-brand-900/60 p-4 flex flex-wrap items-center justify-between gap-4 shadow-sm">
              <div>
                <div className="text-xs font-semibold text-brand-700 dark:text-brand-400">
                  Auto-Resposta Obrigatória (Sessões de Testes Autorizadas)
                </div>
                <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Mensagens particulares externas nunca são respondidas automaticamente.
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <div>Recebidas: <strong>{kpi.autoReply.received}</strong></div>
                <div className="text-emerald-600">Respondidas: <strong>{kpi.autoReply.replied}</strong></div>
                <div className="text-amber-600">Pendentes: <strong>{kpi.autoReply.pending}</strong></div>
                <div className="text-red-600">Falhas: <strong>{kpi.autoReply.failed}</strong></div>
                <div className="rounded-full bg-brand-600 text-white px-3 py-1 font-bold">
                  {kpi.autoReply.replyRatePct}% respondidas
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 7 Tabs Navigation */}
        <nav className="flex flex-wrap gap-1.5 border-b border-slate-200 dark:border-zinc-800 pb-2">
          {[
            { id: 'chips', label: 'Chips', icon: Smartphone },
            { id: 'groups', label: 'Grupos', icon: Users },
            { id: 'activity', label: 'Atividade', icon: Activity },
            { id: 'stats', label: 'Estatísticas', icon: BarChart3 },
            { id: 'billing', label: 'Financeiro', icon: CreditCard },
            { id: 'howto', label: 'Ajuda', icon: HelpCircle },
            { id: 'settings', label: 'Configurações', icon: Settings },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id as TabKey)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium transition ${
                  active
                    ? 'bg-brand-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-200/60 dark:hover:bg-zinc-800'
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* TAB 1: CHIPS */}
        {tab === 'chips' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-600 dark:text-zinc-400">
                Meus Números ({phones.length} / {kpi?.contractedNumbers ?? 0})
              </h3>
              <button
                onClick={() => setShowAddPhone(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white px-4 py-2 text-xs font-semibold"
              >
                <Plus className="h-4 w-4" /> Cadastrar Número
              </button>
            </div>

            {showAddPhone && (
              <form
                onSubmit={handleAddPhone}
                className="rounded-2xl bg-white dark:bg-zinc-900 border border-brand-200 dark:border-brand-800 p-5 space-y-3 shadow-sm"
              >
                <h4 className="font-semibold text-sm">Novo Número WhatsApp</h4>
                <div className="grid md:grid-cols-3 gap-3">
                  <input
                    required
                    placeholder="Nome da conta (ex: Conta 01)"
                    value={newPhone.accountName}
                    onChange={(e) => setNewPhone({ ...newPhone, accountName: e.target.value })}
                    className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm"
                  />
                  <input
                    required
                    placeholder="+5511988881201"
                    value={newPhone.phoneE164}
                    onChange={(e) => setNewPhone({ ...newPhone, phoneE164: e.target.value })}
                    className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm"
                  />
                  <select
                    value={newPhone.providerType}
                    onChange={(e) => setNewPhone({ ...newPhone, providerType: e.target.value })}
                    className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm"
                  >
                    <option value="BAILEYS">Baileys (WhatsApp Web / QR Code)</option>
                    <option value="META_CLOUD">Meta WhatsApp Cloud API (Oficial)</option>
                    <option value="SANDBOX">Sandbox Oficial de Testes</option>
                  </select>
                </div>
                {newPhone.providerType === 'META_CLOUD' && (
                  <div className="grid md:grid-cols-2 gap-3 pt-1">
                    <input
                      required
                      placeholder="Phone Number ID (Meta for Developers)"
                      value={newPhone.providerPhoneNumberId}
                      onChange={(e) => setNewPhone({ ...newPhone, providerPhoneNumberId: e.target.value })}
                      className="rounded-xl border border-brand-200 dark:border-brand-800 bg-white dark:bg-zinc-950 px-3 py-2 text-sm"
                    />
                    <input
                      type="password"
                      required
                      placeholder="Access Token permanente ou temporário da Meta"
                      value={newPhone.providerAccessToken}
                      onChange={(e) => setNewPhone({ ...newPhone, providerAccessToken: e.target.value })}
                      className="rounded-xl border border-brand-200 dark:border-brand-800 bg-white dark:bg-zinc-950 px-3 py-2 text-sm"
                    />
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddPhone(false)}
                    className="rounded-xl border border-slate-200 dark:border-zinc-700 px-3 py-1.5 text-xs"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="rounded-xl bg-brand-600 text-white px-4 py-1.5 text-xs font-semibold"
                  >
                    Salvar Número
                  </button>
                </div>
              </form>
            )}

            <div className="space-y-3">
              {phones.map((phone) => {
                const isConnected = phone.connectionStatus === 'CONNECTED';
                const isParticipating = phone.networkStatus === 'PARTICIPATING';
                return (
                  <div
                    key={phone.id}
                    className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 space-y-4 shadow-sm"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="h-10 w-10 rounded-xl bg-slate-100 dark:bg-zinc-800 flex items-center justify-center">
                          <Smartphone className="h-5 w-5 text-slate-600 dark:text-zinc-300" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-sm">{phone.accountName}</span>
                            {phone.contactAlias && (
                              <span className="text-[11px] font-mono rounded-md bg-brand-50 dark:bg-brand-950/60 text-brand-700 dark:text-brand-300 px-2 py-0.5">
                                {phone.contactAlias}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-zinc-400">
                            {phone.phoneE164} · {phone.providerType} · Grupos: {phone.activeGroupsCount}/3
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={phone.connectionStatus} />
                        <StatusBadge status={phone.networkStatus} />
                        {phone.health && (
                          <HealthBadge score={phone.health.score} classification={phone.health.classification} />
                        )}
                      </div>
                    </div>

                    {/* Baileys QR Code Pairing Box */}
                    {phone.providerType === 'BAILEYS' && !isConnected && (qrByPhone[phone.id] || phone.connectionStatus === 'CONNECTING') && (
                      <div className="rounded-xl bg-brand-50/60 dark:bg-brand-950/30 border border-brand-200 dark:border-brand-800 p-4 flex flex-col sm:flex-row items-center gap-4">
                        {qrByPhone[phone.id] ? (
                          <img
                            src={qrByPhone[phone.id]!}
                            alt="QR Code WhatsApp Baileys"
                            className="h-44 w-44 rounded-xl bg-white p-2 border border-slate-200 shadow-sm"
                          />
                        ) : (
                          <div className="h-44 w-44 rounded-xl bg-white dark:bg-zinc-900 border border-dashed border-brand-300 flex items-center justify-center text-xs text-slate-500 text-center p-3">
                            Gerando QR Code do WhatsApp...
                          </div>
                        )}
                        <div className="space-y-2 text-xs">
                          <div className="font-bold text-sm text-brand-700 dark:text-brand-300">
                            Pareamento WhatsApp via Baileys (QR Code)
                          </div>
                          <ol className="list-decimal pl-4 space-y-1 text-slate-600 dark:text-zinc-300">
                            <li>Abra o <strong>WhatsApp</strong> no seu celular.</li>
                            <li>Toque em <strong>Aparelhos conectados → Conectar um aparelho</strong>.</li>
                            <li>Aponte a câmera para o QR Code ao lado.</li>
                          </ol>
                          <button
                            type="button"
                            onClick={async () => {
                              const q = await apiFetch(`/phones/${phone.id}/qr`);
                              if (q?.qrCodeDataUrl) {
                                setQrByPhone((prev) => ({ ...prev, [phone.id]: q.qrCodeDataUrl }));
                              } else {
                                phoneAction(phone.id, 'connect');
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-brand-600 text-white px-3 py-1.5 font-semibold"
                          >
                            <RefreshCw className="h-3.5 w-3.5" /> Atualizar QR Code
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Network Participation Toggle (clearly separated from WhatsApp connection) */}
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-sm text-slate-600 dark:text-zinc-300">Participar da rede</span>
                      <button
                        type="button"
                        onClick={() => togglePhoneNetwork(phone)}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition ${
                          isParticipating ? 'bg-brand-600' : 'bg-slate-300 dark:bg-zinc-700'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white transition ${
                            isParticipating ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>

                    {/* Sent / Received Boxes */}
                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-100 dark:border-zinc-800 p-3">
                        <div className="text-xs text-slate-500">Enviadas</div>
                        <div className="text-xl font-bold mt-0.5">{phone.totalMessagesSent}</div>
                      </div>
                      <div className="rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-100 dark:border-zinc-800 p-3">
                        <div className="text-xs text-slate-500">Recebidas</div>
                        <div className="text-xl font-bold mt-0.5">{phone.totalMessagesReceived}</div>
                      </div>
                    </div>

                    {/* Individual Controls */}
                    <div className="flex flex-wrap items-center gap-2">
                      {isConnected ? (
                        <button
                          onClick={() => phoneAction(phone.id, 'disconnect')}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-zinc-700 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800"
                        >
                          <Unplug className="h-3.5 w-3.5" /> Desconectar
                        </button>
                      ) : (
                        <button
                          onClick={() => phoneAction(phone.id, 'connect')}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white py-2 text-xs font-semibold"
                        >
                          <Plug className="h-3.5 w-3.5" /> Conectar
                        </button>
                      )}
                      <button
                        onClick={() => phoneAction(phone.id, 'reconnect')}
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-zinc-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-zinc-800"
                        title="Reconectar"
                      >
                        <RefreshCw className="h-3.5 w-3.5" /> Reconectar
                      </button>
                      <button
                        onClick={() => openActivity(phone)}
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-zinc-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-zinc-800"
                      >
                        <Activity className="h-3.5 w-3.5" /> Atividade
                      </button>
                      <button
                        onClick={() => removePhone(phone)}
                        className="inline-flex items-center gap-1 rounded-xl border border-red-200 dark:border-red-900 text-red-600 px-3 py-2 text-xs font-medium hover:bg-red-50 dark:hover:bg-red-950/30"
                        title="Remover número"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}

              {phones.length === 0 && (
                <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-dashed border-slate-300 dark:border-zinc-700 p-10 text-center">
                  <Smartphone className="h-8 w-8 mx-auto text-slate-400 mb-2" />
                  <p className="text-sm font-medium">Nenhum número cadastrado ainda</p>
                  <p className="text-xs text-slate-500 mt-1">
                    Clique em "Cadastrar Número" para adicionar seu primeiro chip WhatsApp.
                  </p>
                </div>
              )}
            </div>

            {selectedActivity && (
              <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-brand-200 dark:border-brand-800 p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-sm">
                    Atividade recente — {selectedActivity.phone.accountName}
                  </h4>
                  <button
                    onClick={() => setSelectedActivity(null)}
                    className="text-xs text-slate-500 hover:underline"
                  >
                    Fechar
                  </button>
                </div>
                <div className="space-y-2 max-h-64 overflow-y-auto text-xs">
                  {selectedActivity.data.recentMessages.map((m: any) => (
                    <div key={m.id} className="p-2.5 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-100 dark:border-zinc-800">
                      <div className="flex justify-between text-[11px] text-slate-500">
                        <span>{m.direction} · Entrega: {m.deliveryStatus} · Auto-Resposta: {m.replyStatus}</span>
                        <span>{new Date(m.createdAt).toLocaleString('pt-BR')}</span>
                      </div>
                      <div className="mt-1">{m.body}</div>
                    </div>
                  ))}
                  {selectedActivity.data.recentMessages.length === 0 && (
                    <p className="text-slate-400">Nenhuma mensagem registrada para este número.</p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: GROUPS */}
        {tab === 'groups' && (
          <div className="space-y-4">
            <form
              onSubmit={handleCreateGroup}
              className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 space-y-3"
            >
              <h3 className="font-semibold text-sm">Cadastrar Grupo Autorizado (até 3 por número)</h3>
              <div className="grid md:grid-cols-3 gap-3">
                <input
                  required
                  placeholder="Nome do grupo autorizado"
                  value={newGroup.name}
                  onChange={(e) => setNewGroup({ ...newGroup, name: e.target.value })}
                  className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm"
                />
                <input
                  placeholder="Descrição"
                  value={newGroup.description}
                  onChange={(e) => setNewGroup({ ...newGroup, description: e.target.value })}
                  className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  className="rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold px-4 py-2"
                >
                  Criar Grupo Autorizado
                </button>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-zinc-400">
                <input
                  type="checkbox"
                  checked={joinConsent}
                  onChange={(e) => setJoinConsent(e.target.checked)}
                />
                Confirmo autorização expressa (consentimento) ao associar números a grupos.
              </label>
            </form>

            <div className="grid md:grid-cols-2 gap-4">
              {groups.map((g) => (
                <div
                  key={g.id}
                  className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 space-y-3"
                >
                  <div className="flex justify-between items-start">
                    <div>
                      <h4 className="font-bold text-sm">{g.name}</h4>
                      <p className="text-xs text-slate-500">{g.description || 'Sem descrição'}</p>
                    </div>
                    <span className="text-xs rounded-full bg-slate-100 dark:bg-zinc-800 px-2.5 py-0.5">
                      {g.participantCount} participantes
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {phones.map((p) => {
                      const isMember = g.members?.some((m: any) => m.phoneAccountId === p.id);
                      return (
                        <div key={p.id} className="flex items-center justify-between text-xs py-1 border-t border-slate-100 dark:border-zinc-800">
                          <span>{p.accountName} ({p.phoneE164})</span>
                          {isMember ? (
                            <button
                              onClick={() => handleLeaveGroup(g.id, p.id)}
                              className="text-red-600 hover:underline font-medium"
                            >
                              Sair do grupo
                            </button>
                          ) : (
                            <button
                              onClick={() => handleJoinGroup(g.id, p.id)}
                              className="text-brand-600 hover:underline font-medium"
                            >
                              Entrar com consentimento
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 3: ACTIVITY & TEST ENGINE */}
        {tab === 'activity' && (
          <div className="space-y-4">
            {/* Continuous Random Conversation Status Banner */}
            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-brand-200 dark:border-brand-800 p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="font-bold text-sm flex items-center gap-2">
                  <span className={`h-2.5 w-2.5 rounded-full ${(kpi?.myActiveInNetwork ?? 0) >= 2 ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />
                  Conversação Automática Aleatória entre Todos os Chips Plugados
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                  {(kpi?.myActiveInNetwork ?? 0) >= 2
                    ? `Ativo continuamente: todos os ${kpi?.onlineInNetwork ?? 0} chips participantes da rede conversam entre si de forma aleatória (ida e volta com auto-resposta IA) até você clicar em "Desligar rede".`
                    : 'Conecte e ative pelo menos 2 chips na rede (aba Chips) para que eles conversem entre si automaticamente.'}
                </p>
              </div>
              <button
                type="button"
                onClick={toggleMasterNetwork}
                className={`rounded-xl px-4 py-2 text-xs font-semibold ${
                  (kpi?.myActiveInNetwork ?? 0) > 0
                    ? 'border border-red-200 text-red-600 hover:bg-red-50 dark:border-red-900 dark:hover:bg-red-950/30'
                    : 'bg-brand-600 hover:bg-brand-700 text-white'
                }`}
              >
                {(kpi?.myActiveInNetwork ?? 0) > 0 ? 'Parar Conversas (Desligar Rede)' : 'Iniciar Conversas (Ligar Rede)'}
              </button>
            </div>

            <form
              onSubmit={handleStartTest}
              className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 space-y-3"
            >
              <h3 className="font-semibold text-sm flex items-center gap-2">
                <Play className="h-4 w-4 text-brand-600" /> Disparar Sessão Manual Agora (Opcional)
              </h3>
              <div className="grid md:grid-cols-3 gap-3">
                <select
                  required
                  value={testForm.initiatorPhoneId}
                  onChange={(e) => setTestForm({ ...testForm, initiatorPhoneId: e.target.value })}
                  className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm"
                >
                  <option value="">Selecione o número de origem</option>
                  {phones.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.accountName} ({p.networkStatus})
                    </option>
                  ))}
                </select>
                <select
                  value={testForm.scenarioType}
                  onChange={(e) => setTestForm({ ...testForm, scenarioType: e.target.value })}
                  className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm"
                >
                  <option value="GREETING">Saudações</option>
                  <option value="COMMERCIAL_SUPPORT">Atendimento comercial</option>
                  <option value="QA">Perguntas e respostas</option>
                  <option value="PRODUCT_INFO">Informações sobre produtos</option>
                  <option value="SERVICE_CONFIRMATION">Confirmação de atendimento</option>
                  <option value="CONVERSATION_CLOSURE">Encerramento de conversa</option>
                  <option value="DELIVERY_TEST">Teste de entrega</option>
                  <option value="MEDIA_TEST">Teste de mídia</option>
                  <option value="FAILURE_TEST">Teste de falha controlada</option>
                </select>
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold px-4 py-2"
                >
                  <Send className="h-3.5 w-3.5" /> Executar Teste
                </button>
              </div>
              <input
                placeholder="Mensagem personalizada opcional (deixe vazio para usar a biblioteca de cenários)"
                value={testForm.customMessage}
                onChange={(e) => setTestForm({ ...testForm, customMessage: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm"
              />
            </form>

            <div className="grid md:grid-cols-2 gap-4">
              <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5">
                <h4 className="font-semibold text-sm mb-3">Sessões de Teste Recentes</h4>
                <div className="space-y-2 text-xs max-h-80 overflow-y-auto">
                  {testSessions.map((s) => (
                    <div key={s.id} className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-100 dark:border-zinc-800">
                      <div className="flex justify-between font-semibold">
                        <span>{s.scenarioType}</span>
                        <span className="text-brand-600">{s.status} ({s.turnCount}/{s.maxTurns} turnos)</span>
                      </div>
                      <div className="text-slate-500 mt-1">
                        Iniciada em {new Date(s.startedAt).toLocaleString('pt-BR')}
                      </div>
                    </div>
                  ))}
                  {testSessions.length === 0 && <p className="text-slate-400">Nenhuma sessão executada ainda.</p>}
                </div>
              </div>

              <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5">
                <h4 className="font-semibold text-sm mb-3">Catálogo de Contatos da Rede (Prefixo me_)</h4>
                <div className="space-y-2 text-xs max-h-80 overflow-y-auto">
                  {contacts.map((c) => (
                    <div key={c.id} className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-100 dark:border-zinc-800 flex justify-between">
                      <div>
                        <div className="font-mono font-semibold text-brand-700 dark:text-brand-300">{c.internalAlias}</div>
                        <div className="text-slate-500">{c.phoneE164}</div>
                      </div>
                      <div className="text-right">
                        <div className="font-semibold">{c.interactionCount} interações</div>
                        <div className="text-slate-400">{c.networkStatus}</div>
                      </div>
                    </div>
                  ))}
                  {contacts.length === 0 && <p className="text-slate-400">Nenhum contato registrado ainda.</p>}
                </div>
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5">
              <h4 className="font-semibold text-sm mb-3">Mensagens em Tempo Real (Envios e Auto-Respostas IA)</h4>
              <div className="space-y-2 text-xs max-h-96 overflow-y-auto">
                {liveMessages.map((m) => (
                  <div
                    key={m.id}
                    className={`p-3 rounded-xl border ${
                      m.direction === 'OUTBOUND'
                        ? 'bg-brand-50/40 dark:bg-brand-950/20 border-brand-200/70 dark:border-brand-900'
                        : 'bg-emerald-50/40 dark:bg-emerald-950/20 border-emerald-200/70 dark:border-emerald-900'
                    }`}
                  >
                    <div className="flex flex-wrap justify-between gap-2 text-[11px] text-slate-500 mb-1">
                      <span className="font-semibold text-slate-700 dark:text-zinc-200">
                        {m.direction === 'OUTBOUND' ? '↗ Enviada' : '↙ Recebida'} · {m.accountName} ({m.phoneE164})
                      </span>
                      <span>
                        Entrega: <strong>{m.deliveryStatus}</strong> · Auto-Resposta: <strong>{m.replyStatus}</strong> ·{' '}
                        {new Date(m.createdAt).toLocaleTimeString('pt-BR')}
                      </span>
                    </div>
                    <div className="text-slate-800 dark:text-zinc-100">{m.body}</div>
                  </div>
                ))}
                {liveMessages.length === 0 && (
                  <p className="text-slate-400">Nenhuma mensagem registrada ainda.</p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: STATS & EXPORTS */}
        {tab === 'stats' && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {[
                  { id: 'today', label: 'Hoje' },
                  { id: 'yesterday', label: 'Ontem' },
                  { id: '7d', label: '7 dias' },
                  { id: '15d', label: '15 dias' },
                  { id: '30d', label: '30 dias' },
                ].map((p) => (
                  <button
                    key={p.id}
                    onClick={() => setReportPreset(p.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                      reportPreset === p.id ? 'bg-brand-600 text-white' : 'bg-slate-100 dark:bg-zinc-800'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
                <select
                  value={reportPhoneId}
                  onChange={(e) => setReportPhoneId(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2.5 py-1.5 text-xs"
                >
                  <option value="">Todos os números</option>
                  {phones.map((p) => (
                    <option key={p.id} value={p.id}>{p.accountName}</option>
                  ))}
                </select>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => downloadFile(`/analytics/export/csv?preset=${reportPreset}&phoneAccountId=${reportPhoneId}`, 'metawarm-relatorio.csv')}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-zinc-700 px-3 py-1.5 text-xs font-medium"
                >
                  <Download className="h-3.5 w-3.5" /> CSV
                </button>
                <button
                  onClick={() => downloadFile(`/analytics/export/excel?preset=${reportPreset}&phoneAccountId=${reportPhoneId}`, 'metawarm-relatorio.xlsx')}
                  className="inline-flex items-center gap-1 rounded-xl bg-brand-600 text-white px-3 py-1.5 text-xs font-medium"
                >
                  <Download className="h-3.5 w-3.5" /> Excel (.xlsx)
                </button>
              </div>
            </div>

            {report && (
              <>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-4">
                    <div className="text-xs text-slate-500">Enviadas no período</div>
                    <div className="text-2xl font-bold mt-1">{report.summary.sent}</div>
                  </div>
                  <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-4">
                    <div className="text-xs text-slate-500">Recebidas no período</div>
                    <div className="text-2xl font-bold mt-1">{report.summary.received}</div>
                  </div>
                  <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-4">
                    <div className="text-xs text-slate-500">Taxa de entrega</div>
                    <div className="text-2xl font-bold text-emerald-600 mt-1">{report.summary.deliveryRatePct}%</div>
                  </div>
                  <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-4">
                    <div className="text-xs text-slate-500">Taxa de falhas</div>
                    <div className="text-2xl font-bold text-red-600 mt-1">{report.summary.failureRatePct}%</div>
                  </div>
                </div>

                <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={report.dailySeries}>
                      <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                      <XAxis dataKey="day" fontSize={11} />
                      <YAxis fontSize={11} />
                      <Tooltip />
                      <Bar dataKey="sent" name="Enviadas" fill="#7c3aed" radius={[6, 6, 0, 0]} />
                      <Bar dataKey="received" name="Recebidas" fill="#10b981" radius={[6, 6, 0, 0]} />
                      <Bar dataKey="failed" name="Falhas" fill="#ef4444" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB 5: BILLING */}
        {tab === 'billing' && billing && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="text-xs text-slate-500">Plano Atual</div>
                <div className="text-lg font-bold">
                  {billing.plan?.name} — R$ {billing.plan?.pricePerNumber}/número
                </div>
                <div className="text-xs text-slate-500">
                  Cota: {billing.subscription?.quantityNumbers} número(s) · Status financeiro: <strong>{billing.tenant?.financialStatus}</strong>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={billingMethod}
                  onChange={(e) => setBillingMethod(e.target.value as any)}
                  className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-xs"
                >
                  <option value="PIX">Pix</option>
                  <option value="PIX_AUTO">Pix Automático</option>
                  <option value="BOLETO">Boleto Bancário</option>
                  <option value="CARD">Cartão de Crédito</option>
                </select>
                <input
                  placeholder="Cupom promocional"
                  value={couponCode}
                  onChange={(e) => setCouponCode(e.target.value)}
                  className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-xs w-36"
                />
                <button
                  onClick={async () => {
                    await apiFetch('/billing/invoices/generate', {
                      method: 'POST',
                      body: JSON.stringify({ method: billingMethod, couponCode: couponCode || undefined }),
                    });
                    notifyUser('Cobrança gerada com sucesso!');
                    loadTabData();
                  }}
                  className="rounded-xl bg-brand-600 hover:bg-brand-700 text-white px-4 py-2 text-xs font-semibold"
                >
                  Gerar Cobrança
                </button>
              </div>
            </div>

            <div className="grid md:grid-cols-3 gap-3">
              {plans.map((pl) => (
                <div key={pl.id} className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-4 space-y-2">
                  <div className="font-bold">{pl.name}</div>
                  <div className="text-xl font-bold text-brand-600">R$ {pl.pricePerNumber}<span className="text-xs text-slate-400">/chip/mês</span></div>
                  <p className="text-xs text-slate-500">{pl.description}</p>
                  <button
                    onClick={async () => {
                      const qty = Number(prompt('Quantidade desejada de números:', String(billing.subscription?.quantityNumbers || 4)));
                      if (!qty || qty < 1) return;
                      await apiFetch('/billing/subscription/change', {
                        method: 'POST',
                        body: JSON.stringify({ planCode: pl.code, quantityNumbers: qty }),
                      });
                      notifyUser('Plano atualizado com sucesso!');
                      loadCore();
                      loadTabData();
                    }}
                    className="w-full rounded-xl border border-brand-200 dark:border-brand-800 text-brand-700 dark:text-brand-300 py-1.5 text-xs font-semibold hover:bg-brand-50"
                  >
                    Selecionar Plano
                  </button>
                </div>
              ))}
            </div>

            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5">
              <h4 className="font-semibold text-sm mb-3">Histórico de Faturas</h4>
              <div className="space-y-2 text-xs">
                {billing.invoices?.map((inv: any) => (
                  <div key={inv.id} className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold">
                        Período {inv.referencePeriod} · R$ {inv.totalAmount} ({inv.paymentMethod})
                      </div>
                      <div className="text-slate-500">Vencimento: {inv.dueDate} · Status: <strong>{inv.status}</strong></div>
                      {inv.pixCopyPaste && inv.status !== 'PAID' && (
                        <div className="mt-1 font-mono text-[10px] text-slate-500 break-all">
                          Pix Copia e Cola: {inv.pixCopyPaste.slice(0, 72)}...
                        </div>
                      )}
                    </div>
                    {inv.status !== 'PAID' && (
                      <button
                        onClick={async () => {
                          await apiFetch(`/billing/invoices/${inv.id}/sandbox-pay`, { method: 'POST' });
                          notifyUser('Pagamento confirmado e assinatura regularizada!');
                          loadCore();
                          loadTabData();
                        }}
                        className="rounded-lg bg-emerald-600 text-white px-3 py-1.5 font-semibold"
                      >
                        Confirmar Pagamento (Sandbox)
                      </button>
                    )}
                  </div>
                ))}
                {(!billing.invoices || billing.invoices.length === 0) && (
                  <p className="text-slate-400">Nenhuma fatura gerada até o momento.</p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: HELP & HOW IT WORKS */}
        {tab === 'howto' && (
          <div className="space-y-4 text-sm">
            {/* Baileys QR Code Guide */}
            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-emerald-200 dark:border-emerald-800 p-6 space-y-3 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span className="inline-block rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 px-3 py-0.5 text-xs font-semibold mb-2">
                    Conexão Rápida por QR Code
                  </span>
                  <h3 className="text-base font-bold">
                    Conectar seu WhatsApp do celular via Baileys (QR Code)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                    Permite conectar um número de WhatsApp diretamente escaneando o QR Code (protocolo WhatsApp Web Multi-Device), enviando e recebendo mensagens reais no seu celular.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setTab('chips');
                    setShowAddPhone(true);
                    setNewPhone((prev) => ({ ...prev, providerType: 'BAILEYS' }));
                  }}
                  className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 text-xs font-semibold"
                >
                  Conectar com Baileys (QR Code)
                </button>
              </div>
              <ol className="list-decimal pl-5 space-y-1 text-xs text-slate-600 dark:text-zinc-300">
                <li>Na aba <strong>Chips</strong>, clique em <strong>Cadastrar Número</strong> e escolha <strong>Baileys (WhatsApp Web / QR Code)</strong>.</li>
                <li>Clique em <strong>Conectar</strong> no cartão do número para gerar o QR Code na tela.</li>
                <li>No celular, abra o WhatsApp → <strong>Aparelhos conectados → Conectar um aparelho</strong> e escaneie o QR Code.</li>
                <li>Assim que parear, o status muda automaticamente para <strong>Conectado</strong>. Mensagens particulares externas nunca recebem auto-resposta.</li>
              </ol>
            </div>

            {/* Step-by-step Meta Cloud API Configuration Guide */}
            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-brand-200 dark:border-brand-800 p-6 space-y-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span className="inline-block rounded-full bg-brand-50 dark:bg-brand-950/60 text-brand-700 dark:text-brand-300 px-3 py-0.5 text-xs font-semibold mb-2">
                    Guia de Configuração Oficial
                  </span>
                  <h3 className="text-base font-bold">
                    Como enviar mensagens reais para o WhatsApp (Meta Cloud API)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                    Números cadastrados em modo <strong>Sandbox Oficial de Testes</strong> trocam mensagens apenas no ambiente isolado do MetaWarm (não chegam ao celular). Para entregas reais no WhatsApp, siga os passos abaixo:
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setTab('chips');
                    setShowAddPhone(true);
                    setNewPhone((prev) => ({ ...prev, providerType: 'META_CLOUD' }));
                  }}
                  className="rounded-xl bg-brand-600 hover:bg-brand-700 text-white px-4 py-2 text-xs font-semibold"
                >
                  Cadastrar Número Cloud API
                </button>
              </div>

              <div className="grid md:grid-cols-3 gap-4">
                <div className="rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 p-4 space-y-2">
                  <div className="text-xs font-bold text-brand-600">PASSO 1 — Meta for Developers</div>
                  <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                    Acesse{' '}
                    <a
                      href="https://developers.facebook.com"
                      target="_blank"
                      rel="noreferrer"
                      className="text-brand-600 underline font-medium"
                    >
                      developers.facebook.com
                    </a>
                    , abra seu App e vá em <strong>WhatsApp → Configuração da API</strong>.
                  </p>
                  <ul className="list-disc pl-4 text-xs text-slate-500 dark:text-zinc-400 space-y-1">
                    <li>Copie o <strong>Phone Number ID</strong>.</li>
                    <li>Gere/copie o <strong>Access Token</strong> (permanente via Usuário do Sistema para produção).</li>
                    <li>Em modo de teste da Meta, cadastre o número do seu celular na lista de <strong>destinatários permitidos</strong>.</li>
                  </ul>
                </div>

                <div className="rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 p-4 space-y-2">
                  <div className="text-xs font-bold text-brand-600">PASSO 2 — Cadastrar no MetaWarm</div>
                  <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                    Vá na aba <strong>Chips → Cadastrar Número</strong> e selecione o provedor{' '}
                    <strong>Meta WhatsApp Cloud API</strong>.
                  </p>
                  <ul className="list-disc pl-4 text-xs text-slate-500 dark:text-zinc-400 space-y-1">
                    <li>Informe o número no formato E.164 (ex.: <code>+5511999990000</code>).</li>
                    <li>Preencha o <strong>Phone Number ID</strong> e o <strong>Access Token</strong> (salvos com criptografia AES-256-GCM).</li>
                    <li>Clique em <strong>Conectar</strong> para validar as credenciais direto na Graph API da Meta.</li>
                  </ul>
                </div>

                <div className="rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 p-4 space-y-2">
                  <div className="text-xs font-bold text-brand-600">PASSO 3 — Configurar Webhook</div>
                  <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                    No painel da Meta (<strong>WhatsApp → Configuração → Webhook</strong>), informe a URL HTTPS do seu servidor MetaWarm:
                  </p>
                  <div className="rounded-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 p-2 font-mono text-[11px] break-all">
                    {window.location.origin}/api/network/webhooks/whatsapp
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(`${window.location.origin}/api/network/webhooks/whatsapp`);
                      notifyUser('URL do webhook copiada!');
                    }}
                    className="text-xs text-brand-600 hover:underline font-medium"
                  >
                    Copiar URL do Webhook
                  </button>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                    Use o mesmo token definido em <code>META_WHATSAPP_VERIFY_TOKEN</code> no <code>.env</code> e assine o campo <code>messages</code>.
                  </p>
                </div>
              </div>

              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-3.5 text-xs text-amber-800 dark:text-amber-300">
                <strong>Importante sobre números na Cloud API oficial:</strong> o número configurado como <strong>remetente</strong> na Meta Cloud API opera via API oficial (não fica simultaneamente no aplicativo pessoal comum do celular, salvo com o recurso oficial de Coexistence da Meta). Já o número <strong>destinatário</strong> recebe as mensagens normalmente no WhatsApp do celular.
              </div>
            </div>

            {/* Platform Operating Rules */}
            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-6 space-y-4">
              <h3 className="text-base font-bold">Como funciona a plataforma MetaWarm</h3>
              <ul className="list-disc pl-5 space-y-2 text-slate-600 dark:text-zinc-300">
                <li>
                  <strong>Conexão WhatsApp vs. Participação na Rede:</strong> Um número pode estar conectado ao provedor autorizado sem participar da rede compartilhada. Você controla ambos os estados de forma independente.
                </li>
                <li>
                  <strong>Consentimento Obrigatório:</strong> A participação na rede compartilhada e a associação a grupos (até 3 por número, quando suportado pelo provedor) exigem consentimento auditável.
                </li>
                <li>
                  <strong>Identificadores Internos (me_*):</strong> Participantes da rede recebem aliases persistentes com prefixo <code>me_</code> para rastreamento técnico sem falsificar identidades reais.
                </li>
                <li>
                  <strong>Auto-Resposta Obrigatória em Testes:</strong> Todas as mensagens recebidas dentro de sessões de testes autorizadas são respondidas automaticamente por IA contextual com proteção anti-loop e sem duplicidade. Mensagens particulares externas nunca recebem auto-resposta.
                </li>
                <li>
                  <strong>Saúde Operacional (0–100):</strong> Calculada apenas com métricas verificáveis (disponibilidade, entrega, desconexões, erros e restrições do provedor). Não representa probabilidade de banimento.
                </li>
              </ul>
            </div>
          </div>
        )}

        {/* TAB 7: SETTINGS (2FA, SESSIONS, NOTIFICATIONS, LGPD) */}
        {tab === 'settings' && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 space-y-3">
              <h4 className="font-semibold text-sm flex items-center gap-2">
                <Shield className="h-4 w-4 text-brand-600" /> Autenticação em Dois Fatores (2FA - TOTP)
              </h4>
              <p className="text-xs text-slate-500">
                Status atual: <strong>{profile?.user?.twoFactorEnabled ? 'Ativo' : 'Desativado'}</strong>
              </p>
              {!profile?.user?.twoFactorEnabled ? (
                <div className="space-y-3">
                  <button
                    onClick={async () => {
                      const res = await apiFetch('/auth/2fa/setup', { method: 'POST' });
                      setTwoFaQr(res);
                    }}
                    className="rounded-xl bg-brand-600 text-white px-4 py-2 text-xs font-semibold"
                  >
                    Configurar 2FA
                  </button>
                  {twoFaQr && (
                    <div className="space-y-2 pt-2">
                      <img src={twoFaQr.qrCodeDataUrl} alt="QR Code 2FA" className="h-40 w-40 rounded-xl border" />
                      <div className="flex gap-2">
                        <input
                          placeholder="Código 6 dígitos"
                          value={twoFaCode}
                          onChange={(e) => setTwoFaCode(e.target.value)}
                          className="rounded-xl border border-slate-200 dark:border-zinc-700 px-3 py-1.5 text-xs"
                        />
                        <button
                          onClick={async () => {
                            await apiFetch('/auth/2fa/enable', {
                              method: 'POST',
                              body: JSON.stringify({ code: twoFaCode }),
                            });
                            setTwoFaQr(null);
                            setTwoFaCode('');
                            notifyUser('2FA ativado com sucesso!');
                            loadTabData();
                          }}
                          className="rounded-xl bg-emerald-600 text-white px-3 py-1.5 text-xs font-semibold"
                        >
                          Ativar 2FA
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex gap-2">
                  <input
                    placeholder="Código 6 dígitos para desativar"
                    value={twoFaCode}
                    onChange={(e) => setTwoFaCode(e.target.value)}
                    className="rounded-xl border border-slate-200 dark:border-zinc-700 px-3 py-1.5 text-xs"
                  />
                  <button
                    onClick={async () => {
                      await apiFetch('/auth/2fa/disable', {
                        method: 'POST',
                        body: JSON.stringify({ code: twoFaCode }),
                      });
                      setTwoFaCode('');
                      notifyUser('2FA desativado.');
                      loadTabData();
                    }}
                    className="rounded-xl border border-red-200 text-red-600 px-3 py-1.5 text-xs font-semibold"
                  >
                    Desativar 2FA
                  </button>
                </div>
              )}
            </div>

            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 space-y-3">
              <h4 className="font-semibold text-sm">Preferências de Notificação</h4>
              <div className="space-y-2 text-xs">
                {notifPrefs.map((pref) => (
                  <div key={pref.eventType} className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-zinc-800">
                    <span className="font-mono">{pref.eventType}</span>
                    <div className="flex gap-4">
                      <label className="inline-flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={pref.inAppEnabled}
                          onChange={async (e) => {
                            await apiFetch('/notifications/preferences', {
                              method: 'PATCH',
                              body: JSON.stringify({
                                eventType: pref.eventType,
                                inAppEnabled: e.target.checked,
                                emailEnabled: pref.emailEnabled,
                              }),
                            });
                            loadTabData();
                          }}
                        />
                        Painel
                      </label>
                      <label className="inline-flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={pref.emailEnabled}
                          onChange={async (e) => {
                            await apiFetch('/notifications/preferences', {
                              method: 'PATCH',
                              body: JSON.stringify({
                                eventType: pref.eventType,
                                inAppEnabled: pref.inAppEnabled,
                                emailEnabled: e.target.checked,
                              }),
                            });
                            loadTabData();
                          }}
                        />
                        E-mail
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 space-y-3">
              <h4 className="font-semibold text-sm">Sessões Ativas</h4>
              <div className="space-y-2 text-xs">
                {activeSessionsList.map((s) => (
                  <div key={s.id} className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-zinc-800">
                    <div>
                      <div className="font-medium">{s.userAgent?.slice(0, 60) || 'Navegador'}</div>
                      <div className="text-slate-500">IP: {s.ipAddress || 'local'} · {new Date(s.createdAt).toLocaleString('pt-BR')}</div>
                    </div>
                    <button
                      onClick={async () => {
                        await apiFetch(`/auth/sessions/${s.id}`, { method: 'DELETE' });
                        notifyUser('Sessão revogada.');
                        loadTabData();
                      }}
                      className="text-red-600 hover:underline"
                    >
                      Revogar
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
