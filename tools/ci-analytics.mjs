#!/usr/bin/env node
/**
 * Resolve the analytics switches for a CI build from Repository Secrets.
 *
 * The workflow passes the Repository Secrets to this step only as environment
 * variables (never as command-line arguments, never echoed). This script does
 * not introduce a second configuration language: it only decides whether the
 * build may turn analytics on. The build itself (tools/config.mjs ->
 * tools/build.mjs) then reads, validates and embeds the values with exactly
 * the same rules as a local .env build.
 *
 * Rule: analytics is on only when RG_ANALYTICS_ENABLED is exactly "1" AND all
 * three public identifiers are present (51LA id, 51LA ck, Baidu site id).
 * Anything missing keeps EVERY provider off - never a half-enabled config.
 * A present but malformed value is not dropped here: the build fails on it,
 * so a wrong secret cannot quietly go live.
 *
 * Usage (workflow step):
 *   node tools/ci-analytics.mjs     # appends enabled=1|0 to $GITHUB_OUTPUT
 *
 * Output never contains a secret value - only the flag and, when something
 * is missing, the names of the secrets that are not set.
 */
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Secrets that must all be present before any provider may be enabled. */
export const IDENTIFIER_SECRETS = ['RG_51LA_ID', 'RG_51LA_CK', 'RG_BAIDU_SITE_ID'];

export function resolveAnalyticsSwitches(env) {
  const wanted = String(env.RG_ANALYTICS_ENABLED || '').trim() === '1';
  const missing = IDENTIFIER_SECRETS.filter((name) => String(env[name] || '').trim() === '');
  return { enabled: wanted && missing.length === 0 ? '1' : '0', wanted, missing };
}

function main() {
  const result = resolveAnalyticsSwitches(process.env);
  if (!result.wanted) {
    console.log('analytics: off (RG_ANALYTICS_ENABLED is not 1)');
  } else if (result.missing.length) {
    console.log(`analytics: off (Repository Secrets not set: ${result.missing.join(', ')})`);
  } else {
    console.log('analytics: on for 51LA and Baidu (the build validates the values)');
  }
  const out = `enabled=${result.enabled}\n`;
  const target = process.env.GITHUB_OUTPUT;
  if (target) appendFileSync(target, out);
  else process.stdout.write(out);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();