# DeepSeek web feasibility spike

Date: 2026-09-18
Branch: `spike/deepseek-web`
Status: product-readiness blocked; authenticated generation not tested.

## Question

Can WorkAsis generate greetings or retrospectives from approved Markdown
context through the consumer DeepSeek website while the user's computer is on?

This is a disposable feasibility investigation, not a production adapter.
No personal Markdown, credentials, browser profiles, or account sessions were
read. No model prompts were submitted, and no dependencies were installed.

## Observations

1. Fetching `https://chat.deepseek.com/` returned a JavaScript-driven page whose
   extracted text was only `DeepSeek`. This does not prove browser automation
   works or fails; it provides no authenticated generation evidence.
2. Neither `playwright`, `@playwright/test`, nor `puppeteer` resolved from the
   current project using Node's module resolution. This is only a local project
   dependency check, not a claim that no browser tooling exists on the machine.
3. The official Chinese user agreement was fetched successfully. It states an
   update and effective date of 2025-09-05. Section 3.5(3) includes restrictions
   on scraping or copying service content using robots, crawlers, and other
   automatic mechanisms. An adapter automatically extracting answers appears
   to conflict with this wording and requires provider clarification or
   authorization before being offered as a supported open-source integration.
4. Section 4.3 states inputs and outputs may be used for model improvement under
   the conditions described there, and describes an in-product opt-out. A local
   browser execution path is therefore not equivalent to local inference or to
   keeping Markdown context exclusively on the user's computer.

Source: https://cdn.deepseek.com/policies/zh-CN/deepseek-terms-of-use.html
Accessed: 2026-09-18. This is an engineering release assessment, not legal advice.

## Decision for this spike

Do not present consumer-web automation as supported or verified. Stop before
account login and automated generation pending clarification of permitted use.
There is no technical impossibility finding: login persistence, browser control,
answer extraction, cancellation, and generation quality remain untested.

No authentication or challenge bypass, private endpoint reverse engineering,
or extraction of a user's existing browser cookies was attempted.

## Paths forward

- If the provider confirms an authorized automation path, test one synthetic
  Markdown prompt in an isolated browser session with user-controlled login.
  Verify complete-answer detection, timeout, login expiry, cancellation, and
  no duplicate submission before trying scheduled work.
- Evaluate supported programmatic model access or local inference separately;
  neither is evidence that consumer-web access is free or interchangeable.
- A user-mediated workflow can prepare a minimal approved prompt for manual
  submission and let the user review/import the answer. This does not satisfy
  unattended generation and must be labeled accordingly.

The existing harness and optional-module design need not depend on this spike.
Keep a text-generation seam separate from tool execution; an authorized web
adapter would only need the former for greetings and retrospectives.
