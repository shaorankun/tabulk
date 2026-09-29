"""Integration smoke — requires: backend (3000), Redis, a cached model.

Run:    python tests/integration_smoke.py
Flow:   create a tab via the API -> worker BLPOPs the job -> embed -> callback -> search returns the tab.
Not a pytest test (it demands a real environment); exit code 0 = PASS.
"""

import subprocess
import sys
import time

import requests

BACKEND = "http://localhost:3000"
EMAIL = f"smoke{int(time.time() * 1000)}@test.com"


def main() -> int:
    r = requests.post(f"{BACKEND}/auth/register",
                      json={"email": EMAIL, "password": "password123"}, timeout=10)
    r.raise_for_status()
    token = r.json()["accessToken"]
    headers = {"Authorization": f"Bearer {token}"}

    sess = requests.post(f"{BACKEND}/sessions", headers=headers,
                         json={"name": "Smoke"}, timeout=10).json()
    grp = requests.post(f"{BACKEND}/sessions/{sess['id']}/groups", headers=headers,
                        json={"name": "G"}, timeout=10).json()
    tab = requests.post(f"{BACKEND}/groups/{grp['id']}/tabs", headers=headers,
                        json={"title": "IntegrationSmokeTopic", "url": "https://smoke.example.com"},
                        timeout=10).json()

    proc = subprocess.run([sys.executable, "worker.py", "--max-jobs", "1"],
                          capture_output=True, text=True, timeout=300)
    print(proc.stdout.strip().splitlines()[-1])

    for _ in range(5):
        time.sleep(1)
        s = requests.get(f"{BACKEND}/sessions/{sess['id']}/search",
                         headers=headers, params={"q": "IntegrationSmokeTopic"}, timeout=10)
        if s.status_code == 200 and s.json():
            hit = s.json()[0]
            print(f"PASS: {hit['title']} distance={hit['distance']:.3f}")
            return 0
    print("FAIL: search không trả tab (embedding chưa lưu?)")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())