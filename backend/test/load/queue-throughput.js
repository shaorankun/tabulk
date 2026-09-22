import http from 'k6/http';
import { check, sleep } from 'k6';

const TOKEN = __ENV.TOKEN;
const GROUP_ID = __ENV.GROUP_ID;

export const options = {
  stages: [
    { duration: '10s', target: 100 },
    { duration: '30s', target: 1000 },
    { duration: '10s', target: 0 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<200'],
    http_req_failed: ['rate<0.01'],
  },
};

export default function () {
  const res = http.post(
    `http://localhost:3000/groups/${GROUP_ID}/tabs`,
    JSON.stringify({ title: `Tab ${Date.now()}`, url: 'https://example.com' }),
    { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` } },
  );
  check(res, { 'status 201': (r) => r.status === 201 });
  sleep(0.01);
}