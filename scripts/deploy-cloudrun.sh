#!/usr/bin/env bash
set -euo pipefail

# Google Cloud Run Always-Free Tier deploy script for I'M SORRRY! Truck
# Usage: ./scripts/deploy-cloudrun.sh <GCP_PROJECT_ID> [REGION]

PROJECT_ID="${1:-}"
REGION="${2:-us-west1}"
SERVICE_NAME="im-sorry-truck"

if [[ -z "$PROJECT_ID" ]]; then
  echo "Usage: $0 <GCP_PROJECT_ID> [REGION]"
  echo "Example: $0 im-sorry-truck-2026 us-west1"
  exit 1
fi

echo "Deploying ${SERVICE_NAME} to project=${PROJECT_ID}, region=${REGION} (Always-Free guardrails)..."
gcloud run deploy "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --source=. \
  --allow-unauthenticated \
  --min-instances=0 \
  --max-instances=2 \
  --memory=256Mi \
  --cpu=1 \
  --set-env-vars="USE_FIRESTORE=true" \
  --quiet
