# Dependency Audit

**Date:** 11 December 2026 · **Lockfile:** `pnpm-lock.yaml` · **Installer contract:** `pnpm install --frozen-lockfile` in Render Blueprint.

## Findings

- Direct package manifests use many `latest` ranges while the lockfile resolves the installed dependency tree. Deploys are reproducible only when the committed lockfile is honored; keep frozen-lockfile installs in CI/deployment.
- `pnpm audit --audit-level=low` could not reach `registry.npmjs.org` (`ENOTFOUND`) after retries. This is **not** a clean vulnerability scan.
- No OSV-Scanner, Semgrep, SBOM generation, or dependency review tool was available. Transitive package advisories and install scripts were not independently evaluated.
- No dependency upgrade was attempted; broad upgrades are not justified without advisories and compatibility testing.

## Required follow-up

Run `pnpm audit` or OSV-Scanner in network-enabled CI against this exact lockfile; save JSON/SBOM, triage direct/transitive advisories, then update only affected packages and rerun build/tests. Protect the frozen lockfile and review dependency changes.
