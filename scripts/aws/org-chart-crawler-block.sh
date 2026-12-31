#!/usr/bin/env bash
# Temporary crawler block: AWS WAF CAPTCHA on arxena.com org chart pages.
# Does not look at user agent or IP, because the crawlers rotate both.
# Verified bots (Googlebot, Bingbot, ...) skip the CAPTCHA.
# Usage: AWS_PROFILE=arxmukti ./scripts/aws/org-chart-crawler-block.sh on|off

set -euo pipefail

export AWS_PROFILE="${AWS_PROFILE:-arxmukti}"
export AWS_REGION=us-east-1 # CloudFront WAF only exists here
DISTRIBUTION_ID=EBBO9OCCU9TPA
ACL_NAME=arxena-org-chart-crawler-block
RULES="$(cd "$(dirname "$0")" && pwd)/org-chart-crawler-block-rules.json"

find_acl() {
  aws wafv2 list-web-acls --scope CLOUDFRONT --output json |
    jq -r --arg name "$ACL_NAME" '.WebACLs[] | select(.Name == $name) | .ARN'
}

case "${1:-}" in
  on)
    ACL_ARN="$(find_acl)"
    if [ -z "$ACL_ARN" ]; then
      ACL_ARN="$(aws wafv2 create-web-acl --scope CLOUDFRONT --name "$ACL_NAME" \
        --default-action Allow={} --rules "file://$RULES" \
        --cli-binary-format raw-in-base64-out \
        --visibility-config "SampledRequestsEnabled=true,CloudWatchMetricsEnabled=true,MetricName=$ACL_NAME" \
        --query Summary.ARN --output text)"
    fi
    ;;
  off) ACL_ARN="" ;;
  *) echo "Usage: $0 on|off" >&2; exit 1 ;;
esac

CURRENT="$(aws cloudfront get-distribution-config --id "$DISTRIBUTION_ID" --output json)"
ATTACHED="$(jq -r .DistributionConfig.WebACLId <<<"$CURRENT")"
if [ -n "$ATTACHED" ] && [[ "$ATTACHED" != *"/$ACL_NAME/"* ]]; then
  echo "Another WAF is attached, not touching it: $ATTACHED" >&2
  exit 1
fi

aws cloudfront update-distribution --id "$DISTRIBUTION_ID" \
  --if-match "$(jq -r .ETag <<<"$CURRENT")" \
  --distribution-config "$(jq --arg acl "$ACL_ARN" '.DistributionConfig | .WebACLId = $acl' <<<"$CURRENT")" \
  --query Distribution.Status --output text
echo "Crawler block is $1; CloudFront takes a few minutes to roll it out."
