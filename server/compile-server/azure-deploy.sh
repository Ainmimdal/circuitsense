#!/usr/bin/env bash
# Creates or updates the Elera compile server on Azure Container Apps.
# Run it in Azure Cloud Shell (Bash), which is already signed in:
#
#   curl -fsSL https://raw.githubusercontent.com/Ainmimdal/circuitsense/main/server/compile-server/azure-deploy.sh \
#     | bash -s -- https://your-site.workers.dev [region]
#
# The first argument becomes ALLOWED_ORIGINS (comma-separate several sites).
# The region defaults to southeastasia; the live app is in malaysiawest (Azure for Students allows only a few regions). Run it again after the image changes
# to start the new image. See docs/COMPILE_SERVER.md.
set -euo pipefail

ORIGINS="${1:?Give the site address, for example https://circuitsense.yourname.workers.dev}"
REGION="${2:-southeastasia}"
GROUP=elera-rg
ENVIRONMENT=elera-env
APP=elera-compile
IMAGE=ghcr.io/ainmimdal/elera-compile:latest

az config set extension.use_dynamic_install=yes_without_prompt --only-show-errors >/dev/null
az extension add --name containerapp --upgrade --only-show-errors >/dev/null

if az containerapp show -n "$APP" -g "$GROUP" --only-show-errors >/dev/null 2>&1; then
    echo "Updating $APP to the newest image..."
    # A new revision suffix makes Azure pull :latest again.
    az containerapp update -n "$APP" -g "$GROUP" --image "$IMAGE" \
        --set-env-vars "ALLOWED_ORIGINS=$ORIGINS" \
        --revision-suffix "r$(date +%s)" --only-show-errors >/dev/null
else
    echo "Registering the Container Apps service (takes a minute the first time)..."
    az provider register --namespace Microsoft.App --wait
    echo "Creating resource group $GROUP in $REGION..."
    az group create -n "$GROUP" -l "$REGION" --only-show-errors >/dev/null
    echo "Creating the Container Apps environment (2 to 4 minutes)..."
    # No Log Analytics workspace: it is billed separately and the app logs little.
    az containerapp env create -n "$ENVIRONMENT" -g "$GROUP" -l "$REGION" \
        --logs-destination none --only-show-errors >/dev/null
    echo "Creating $APP..."
    # Scales to zero when idle, so it only uses the free monthly allowance while students compile.
    # One replica: the server compiles one sketch at a time and rate-limits per address in memory.
    az containerapp create -n "$APP" -g "$GROUP" --environment "$ENVIRONMENT" \
        --image "$IMAGE" --target-port 8787 --ingress external \
        --cpu 1 --memory 2Gi --min-replicas 0 --max-replicas 1 \
        --env-vars "ALLOWED_ORIGINS=$ORIGINS" --only-show-errors >/dev/null
fi

URL="https://$(az containerapp show -n "$APP" -g "$GROUP" --query properties.configuration.ingress.fqdn -o tsv)"
echo
echo "Done. The compile server is at:"
echo "  $URL"
echo "Check it: open $URL/health (the first visit can take a minute while it wakes)."
echo "Then put this line in .env.production:"
echo "  VITE_COMPILE_URL=$URL"
