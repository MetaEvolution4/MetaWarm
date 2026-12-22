import { ConnectionStatus, HealthClassification, NetworkStatus, FinancialStatus } from './enums';

/**
 * Valid transitions for WhatsApp Connection Status
 */
export const ALLOWED_CONNECTION_TRANSITIONS: Record<ConnectionStatus, ConnectionStatus[]> = {
  [ConnectionStatus.AWAITING_CONNECTION]: [
    ConnectionStatus.CONNECTING,
    ConnectionStatus.MAINTENANCE,
  ],
  [ConnectionStatus.CONNECTING]: [
    ConnectionStatus.CONNECTED,
    ConnectionStatus.CONNECTION_ERROR,
    ConnectionStatus.DISCONNECTED,
    ConnectionStatus.PROVIDER_RESTRICTED,
  ],
  [ConnectionStatus.CONNECTED]: [
    ConnectionStatus.DISCONNECTED,
    ConnectionStatus.CONNECTION_ERROR,
    ConnectionStatus.MAINTENANCE,
    ConnectionStatus.PROVIDER_RESTRICTED,
  ],
  [ConnectionStatus.DISCONNECTED]: [
    ConnectionStatus.CONNECTING,
    ConnectionStatus.MAINTENANCE,
  ],
  [ConnectionStatus.CONNECTION_ERROR]: [
    ConnectionStatus.CONNECTING,
    ConnectionStatus.DISCONNECTED,
    ConnectionStatus.MAINTENANCE,
  ],
  [ConnectionStatus.MAINTENANCE]: [
    ConnectionStatus.CONNECTING,
    ConnectionStatus.DISCONNECTED,
  ],
  [ConnectionStatus.PROVIDER_RESTRICTED]: [
    ConnectionStatus.CONNECTING,
    ConnectionStatus.DISCONNECTED,
  ],
};

export function canTransitionConnection(from: ConnectionStatus, to: ConnectionStatus): boolean {
  if (from === to) return true;
  return ALLOWED_CONNECTION_TRANSITIONS[from]?.includes(to) ?? false;
}

export function canJoinNetwork(params: {
  connectionStatus: ConnectionStatus;
  financialStatus: FinancialStatus;
  hasActiveConsent: boolean;
}): { allowed: boolean; reason?: string } {
  if (params.financialStatus === FinancialStatus.SUSPENDED) {
    return { allowed: false, reason: 'Conta suspensa por inadimplência' };
  }
  if (params.connectionStatus === ConnectionStatus.PROVIDER_RESTRICTED) {
    return { allowed: false, reason: 'Número restrito pelo provedor' };
  }
  if (params.connectionStatus !== ConnectionStatus.CONNECTED) {
    return { allowed: false, reason: 'Número precisa estar conectado ao WhatsApp' };
  }
  if (!params.hasActiveConsent) {
    return { allowed: false, reason: 'Consentimento de participação na rede é obrigatório' };
  }
  return { allowed: true };
}

export function deriveNetworkStatusOnConnectionChange(
  newConnectionStatus: ConnectionStatus,
  currentNetworkStatus: NetworkStatus,
): NetworkStatus {
  if (currentNetworkStatus === NetworkStatus.SUSPENDED_DELINQUENCY) {
    return NetworkStatus.SUSPENDED_DELINQUENCY;
  }
  if (newConnectionStatus === ConnectionStatus.PROVIDER_RESTRICTED) {
    return NetworkStatus.PROVIDER_RESTRICTED;
  }
  if (newConnectionStatus !== ConnectionStatus.CONNECTED && currentNetworkStatus === NetworkStatus.PARTICIPATING) {
    return NetworkStatus.OUT_OF_NETWORK;
  }
  return currentNetworkStatus;
}

export interface HealthMetricsInput {
  availabilityPct: number; // 0..100
  deliveryRatePct: number; // 0..100
  recentDisconnections: number;
  integrationErrors: number;
  hasProviderRestriction: boolean;
}

/**
 * Operational health score (0..100) based exclusively on verifiable metrics.
 * Does NOT represent ban probability or account safety guarantee.
 */
export function calculateOperationalHealth(input: HealthMetricsInput): {
  score: number;
  classification: HealthClassification;
} {
  const availability = Math.max(0, Math.min(100, input.availabilityPct));
  const delivery = Math.max(0, Math.min(100, input.deliveryRatePct));

  // Weighted base: 45% availability, 40% delivery, 15% stability
  let score = availability * 0.45 + delivery * 0.4 + 15;

  // Verifiable penalties
  score -= Math.min(20, input.recentDisconnections * 4);
  score -= Math.min(25, input.integrationErrors * 5);
  if (input.hasProviderRestriction) {
    score = Math.min(score, 25);
  }

  const finalScore = Math.round(Math.max(0, Math.min(100, score)));

  let classification: HealthClassification;
  if (finalScore < 30) classification = HealthClassification.CRITICAL;
  else if (finalScore < 50) classification = HealthClassification.UNSTABLE;
  else if (finalScore < 70) classification = HealthClassification.REGULAR;
  else if (finalScore < 85) classification = HealthClassification.GOOD;
  else classification = HealthClassification.EXCELLENT;

  return { score: finalScore, classification };
}

const CONTACT_FIRST_NAMES = [
  'Carlos', 'Ana', 'Roberto', 'Juliana', 'Marcos', 'Fernanda', 'Lucas', 'Camila',
  'Rafael', 'Beatriz', 'Bruno', 'Larissa', 'Diego', 'Mariana', 'Thiago', 'Patricia',
  'Eduardo', 'Renata', 'Gabriel', 'Aline', 'Felipe', 'Vanessa', 'Rodrigo', 'Tatiana',
  'Gustavo', 'Daniela', 'Andre', 'Leticia', 'Ricardo', 'Carolina',
];

/**
 * Generates a persistent internal test identifier strictly prefixed with `me_`.
 * Example: me_Carlos_001
 */
export function generateContactAlias(sequenceNumber: number): string {
  const name = CONTACT_FIRST_NAMES[(Math.max(1, sequenceNumber) - 1) % CONTACT_FIRST_NAMES.length];
  const padded = String(Math.max(1, sequenceNumber)).padStart(3, '0');
  return `me_${name}_${padded}`;
}

export const MAX_GROUPS_PER_PHONE = 3;
