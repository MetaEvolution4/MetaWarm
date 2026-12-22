import http from 'k6/http';
import { check, sleep } from 'k6';

/**
 * MetaWarm Load Test Script (k6)
 * Usage: k6 run -e BASE_URL=http://localhost:3000 -e TOKEN=<jwt> docs/load-test.k6.js
 */
export const options = {
  stages: [
    { duration: '30s', target: 50 },
    { duration: '1m', target: 200 },
    { duration: '30s', target: 0 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<500'],
    http_req_failed: ['rate<0.01'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const TOKEN = __ENV.TOKEN || '';

export default function () {
  const healthRes = http.get(`${BASE_URL}/api/health`);
  check(healthRes, { 'health 200': (r) => r.status === 200 });

  if (TOKEN) {
    const dashRes = http.get(`${BASE_URL}/api/analytics/dashboard`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    check(dashRes, { 'dashboard 200': (r) => r.status === 200 });
  }

  sleep(1);
}
