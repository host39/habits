#!/usr/bin/env bash
# Run against the locally built Habits image and disposable infrastructure.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
fixture=$(mktemp -d "${RUNNER_TEMP:-$PWD}/habits-recovery.XXXXXXXX")
suffix=${fixture##*.}
compose=(docker compose -p "habits-recovery-${suffix,,}" -f deploy/compose.yml -f "$fixture/compose.yml")
cleanup() {
  "${compose[@]}" down --volumes >/dev/null 2>&1 || true
  unlink "$fixture/compose.yml"
  rmdir "$fixture"
}
trap cleanup EXIT

cat > "$fixture/compose.yml" <<'YAML'
services:
  app:
    environment:
      ENVIRONMENT: local
    ports: !override
      - "127.0.0.1:3001:3000"
  mail:
    image: axllent/mailpit:v1.35.1@sha256:1f1a10999bb1ff72519f4d2693b1e08d878dd90f3beeb6abb5ecf1889f960721
    ports:
      - "127.0.0.1:38025:8025"
YAML

random_key() {
  node -p "require('node:crypto').randomBytes(32).toString('base64url')"
}

export POSTGRES_PASSWORD="$(random_key)" DB_PASSWORD="$(random_key)"
export AUTH_PUBLIC_URL=http://127.0.0.1:3001
export AUTH_ENCRYPTION_KEY="$(random_key)" AUTH_SETUP_TOKEN="$(random_key)"
export AUTH_OPAQUE_KEY="$(docker run --rm --log-driver=none habits:local opaque-setup)"
export AUTH_METHODS=password,email AUTH_MFA=true AUTH_MFA_KEY="$(random_key)" AUTH_MFA_TOTP_SKEW=2 AUTH_MFA_ADMIN_RESET=true
export AUTH_EMAIL_SECRET="$(openssl rand -base64 48)" AUTH_EMAIL_TTL_MINUTES=1 AUTH_EMAIL_CAPTCHA=true
export AUTH_EMAIL_PER_HOUR=12 AUTH_EMAIL_IP_PER_HOUR=12
export AUTH_EMAIL_LINK_URL="$AUTH_PUBLIC_URL/auth/email"
export AUTH_PASSWORD_RECOVERY_URL="$AUTH_PUBLIC_URL/auth/recover"
export AUTH_SMTP_URL=smtp://mail:1025 AUTH_SMTP_FROM=mail@example.test AUTH_SMTP_ALLOW_PLAIN=true

"${compose[@]}" up -d --wait
curl --retry 30 --retry-delay 1 --retry-connrefused -fsS -o /dev/null "$AUTH_PUBLIC_URL/health/ready"
RECOVERY_TEST_API="$AUTH_PUBLIC_URL" RECOVERY_TEST_WEB="$AUTH_PUBLIC_URL" \
  RECOVERY_TEST_MAILBOX=http://127.0.0.1:38025 RECOVERY_TEST_SETUP_TOKEN="$AUTH_SETUP_TOKEN" \
  node apps/web/conformance/recovery-scenarios.mjs
