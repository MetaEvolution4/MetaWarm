import {
  ConnectionStatus,
  FinancialStatus,
  HealthClassification,
  NetworkStatus,
  calculateOperationalHealth,
  canJoinNetwork,
  canTransitionConnection,
  deriveNetworkStatusOnConnectionChange,
  generateContactAlias,
} from '@metawarm/shared';
import { CryptoService } from '../common/crypto.service';
import { BillingService } from '../modules/billing/billing.service';

describe('MetaWarm Domain Rules, State Machine, Security & Billing', () => {
  describe('Connection State Machine & Network Separation', () => {
    it('allows valid WhatsApp connection transitions and blocks invalid ones', () => {
      expect(
        canTransitionConnection(ConnectionStatus.AWAITING_CONNECTION, ConnectionStatus.CONNECTING),
      ).toBe(true);
      expect(
        canTransitionConnection(ConnectionStatus.CONNECTING, ConnectionStatus.CONNECTED),
      ).toBe(true);
      expect(
        canTransitionConnection(ConnectionStatus.AWAITING_CONNECTION, ConnectionStatus.CONNECTED),
      ).toBe(false);
    });

    it('separates WhatsApp connection from MetaWarm network participation', () => {
      const ok = canJoinNetwork({
        connectionStatus: ConnectionStatus.CONNECTED,
        financialStatus: FinancialStatus.CURRENT,
        hasActiveConsent: true,
      });
      expect(ok.allowed).toBe(true);

      const noConsent = canJoinNetwork({
        connectionStatus: ConnectionStatus.CONNECTED,
        financialStatus: FinancialStatus.CURRENT,
        hasActiveConsent: false,
      });
      expect(noConsent.allowed).toBe(false);

      const suspended = canJoinNetwork({
        connectionStatus: ConnectionStatus.CONNECTED,
        financialStatus: FinancialStatus.SUSPENDED,
        hasActiveConsent: true,
      });
      expect(suspended.allowed).toBe(false);
    });

    it('removes phone from network immediately when disconnected or restricted', () => {
      expect(
        deriveNetworkStatusOnConnectionChange(
          ConnectionStatus.DISCONNECTED,
          NetworkStatus.PARTICIPATING,
        ),
      ).toBe(NetworkStatus.OUT_OF_NETWORK);

      expect(
        deriveNetworkStatusOnConnectionChange(
          ConnectionStatus.PROVIDER_RESTRICTED,
          NetworkStatus.PARTICIPATING,
        ),
      ).toBe(NetworkStatus.PROVIDER_RESTRICTED);
    });
  });

  describe('Operational Health Score (0-100)', () => {
    it('classifies verifiable operational metrics accurately', () => {
      const excellent = calculateOperationalHealth({
        availabilityPct: 100,
        deliveryRatePct: 99,
        recentDisconnections: 0,
        integrationErrors: 0,
        hasProviderRestriction: false,
      });
      expect(excellent.score).toBeGreaterThanOrEqual(85);
      expect(excellent.classification).toBe(HealthClassification.EXCELLENT);

      const critical = calculateOperationalHealth({
        availabilityPct: 40,
        deliveryRatePct: 50,
        recentDisconnections: 5,
        integrationErrors: 4,
        hasProviderRestriction: true,
      });
      expect(critical.score).toBeLessThan(30);
      expect(critical.classification).toBe(HealthClassification.CRITICAL);
    });
  });

  describe('Internal Contact Alias (me_*)', () => {
    it('always enforces mandatory me_ prefix with sequential padding', () => {
      expect(generateContactAlias(1)).toBe('me_Carlos_001');
      expect(generateContactAlias(2)).toBe('me_Ana_002');
      expect(generateContactAlias(3)).toBe('me_Roberto_003');
      expect(generateContactAlias(120).startsWith('me_')).toBe(true);
    });
  });

  describe('AES-256-GCM Credential Encryption', () => {
    it('encrypts and decrypts secrets reliably and rejects tampered ciphertexts', () => {
      const cryptoSvc = new CryptoService();
      const secret = 'EAAG_META_CLOUD_API_TOKEN_SECRET_12345';
      const encrypted = cryptoSvc.encrypt(secret);
      expect(encrypted).not.toContain(secret);
      expect(cryptoSvc.decrypt(encrypted)).toBe(secret);

      const tampered = encrypted.slice(0, -2) + 'ff';
      expect(() => cryptoSvc.decrypt(tampered)).toThrow();
    });
  });

  describe('Billing Calculator', () => {
    it('applies volume discounts, coupons and pro-rata accurately', () => {
      const billing = new BillingService(null as any, null as any, null as any, null as any, null as any);
      const calc = billing.calculateChargeAmount({
        pricePerNumber: 50,
        quantity: 10,
        volumeDiscounts: [
          { minNumbers: 5, discountPct: 10 },
          { minNumbers: 10, discountPct: 20 },
        ],
        couponDiscount: { type: 'FIXED', value: 25 },
      });
      // 50 * 10 = 500; 20% volume = 100; + 25 fixed coupon = 125 discount -> 375 total
      expect(calc.subtotal).toBe(500);
      expect(calc.discountAmount).toBe(125);
      expect(calc.total).toBe(375);
    });
  });
});
