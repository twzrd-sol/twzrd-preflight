# twzrd-preflight

> **Status (2026-11-12): reference implementation.** This plugin is maintained as a
> worked example of a TWZRD seat (a `before_tool_call` hook plus a 402 fetch wrap over
> `twzrd-x402-gate`). Its gate pin is not bumped on each gate release; the live, maintained
> surface is the gate itself (`twzrd-x402-gate` in `twzrd-sol/twzrd-trust`). The plugin was
> frozen on 2026-10-23 after a 90-day usage review: every call it made to intel fell on its own
> release and test days, with no external host running it. 0.7.0 moves the gate dependency to
> `^0.30.0` (see [0.7.0](#070)); 0.6.0 had moved it to `^0.29.0`. The 402 wrap runs the steps
> of the gate's own wrapper (a copy: some of the gate's readers are not exports), with this
> plugin's defaults: fail-closed and `refuseWashFlagged` on. The hook copies the gate's
> readiness and wash rules, with the differences listed under [Gate rules](#gate-rules), and
> agrees with the gate on all 17 shared guard vectors.

OpenClaw plugin **0.7.0**: install = intercept. Depends on **`twzrd-x402-gate@^0.30.0`**
(0.30.0 or a later 0.30.x patch).

## 0.7.0

0.7.0 moves the gate dependency from `^0.29.0` to `^0.30.0`. Gate 0.30.0 turns allows into
refusals on the path the 402 wrap runs, so this is a minor release.

What the 402 wrap (`wrapFetchWithTwzrdPreflight`, `installTwzrdFetchWrap`) newly refuses, before
intel is asked and whatever `failMode` says:

- `max_validity_window_refused`: on any network that is not Solana, an offer whose
  `maxTimeoutSeconds` is missing, zero, negative, not a whole number, not a number, or above the
  cap. An offer's `maxTimeoutSeconds` sets how long the authorization the payer signs stays
  settleable, so the seller chose that window. The cap is 300 seconds by default. The new wrap
  option `maxValidityWindowSeconds` sets it; a value that is not a positive integer throws when
  the wrap is built, and a malformed window refuses whatever the option says. Solana is the gate's
  exact list (`solana`, `solana-devnet`, `solana-mainnet`, `solana-testnet`,
  `solana-mainnet-beta`, `solana:mainnet`, `solana:devnet`, and `solana:` followed by the
  mainnet, devnet or testnet reference). A look-alike such as `solana-evil`, a bare `devnet`, an
  empty network or no network is capped. A Circle Gateway batching offer keeps its 8-day rule
  (`gateway_timeout_refused`, 0.6.0) only when its scheme is `exact` and it signs EIP-3009
  (`extra.assetTransferMethod` absent or `eip3009`); a Gateway-named offer that asks for Permit2 is
  capped like any other. The check is the gate's exported `maxValidityWindowRefusal`, run in the
  order of the gate's own wrapper: after the field conflicts, before intel.
- Two `accepts` entries now count as one offer only when `scheme`, `maxTimeoutSeconds`, `extra`
  and the network as written agree, as well as recipient, amount and asset. Before, a 60 s entry
  and a one-year entry that differed only in their window counted as one, and only the first was
  checked. Such variants also count separately toward the eight-offer limit: a 402 that lists five
  offers with two windows each shows ten and is refused `too_many_payment_options`. The gate's
  offer key is not a package export, so the wrap mirrors it: values are compared as plain data,
  key order inside `extra` does not split one offer in two, and an `extra` that is not plain data
  (a class instance, a getter, a `toJSON` method, a cycle, or one too large to read) never counts
  as the same offer as another entry.

A host that pays EVM sellers whose 402s carry no `maxTimeoutSeconds`, or a window above 300 s, is
refused after the upgrade. Raise `maxValidityWindowSeconds` only for windows you knowingly accept.

Tests T27k and T27l cover each item. The T27k refusal tests fail on 0.6.0, which hands those
offers on. The T27l tests fail if the offer key leaves out the scheme, `maxTimeoutSeconds`,
`extra` or the network as written, reads 60 and `"60"` or 0 and -0 as one window, or does not sort
the keys inside `extra`. They also fail if the key leaves out the field-conflict column, keys
all `extra` values past a bound to one shared fallback, moves a bound (32 levels, a 10,000-entry
array, 100,000 values, 1,000,000 characters), counts sibling objects toward the depth bound, or
reads a getter, a class instance, a `toJSON` method, a BigInt or an array with a hole or a named
property as plain data, lets a throwing Proxy trap escape, or skips a non-enumerable field. A 402
parsed from text is always plain data, so those last cases use a fetch whose Response-like
`json()` returns built objects. Three T27g cases, T27h and T29 now give their EVM offers a 60 s
window, so each still reaches the refusal it tests.

The tool-call hook's decisions do not change. It gates a call that names a seller and a price and
never sees an offer's `maxTimeoutSeconds`, so the window cap does not apply to it: a payment tool
that signs from a 402 belongs behind the 402 wrap or one of the gate's guarded entries.
`fetchMerchantCard`, `applyWashFlaggedPolicy` and the four rules the hook copies are unchanged
from 0.29.0 to 0.30.0. Their function bodies are identical, and so are the files holding them,
except `wash-default.js`, where only the gate's own payment hook and paying client changed
(`mapWashRequirements`, `evaluateWashOnlyBeforePayment`, `createTwzrdWashBeforePaymentHook` and
`createTwzrdPayingClient` now carry the window and apply the cap). It still agrees with the gate
on all 17 shared guard vectors; the vendored fixture is unchanged.

The other gate 0.30.0 changes do not change what this plugin decides: the same cap in
`createGuardedX402Fetch`, `createBuyerFetch`, `safeFetch`, `withTwzrdGuard`,
`createTwzrdPayingFetch`, `createTwzrdPolicyFetch`, the official-client, pay-kit and x402-solana
hooks, the MCP hook, the wash seat and `twzrd-x402-gate/cloudflare-base`, and spend-ledger
accounting. This plugin calls none of them.

## 0.6.0

0.6.0 moves the gate dependency from `^0.20.2` to `^0.29.0`. On a 0.x version `^0.20.2` stops at
0.20.x, so 0.5.1 never received gate 0.21.0 to 0.29.0. Some of those releases turn an allow into a
refusal on the path the 402 wrap calls, so this is a minor release.

What the 402 wrap (`wrapFetchWithTwzrdPreflight`, `installTwzrdFetchWrap`) newly refuses, each
before intel is asked unless noted:

- An undecodable `PAYMENT-REQUIRED` header now includes any spelling that is not canonical
  RFC 4648 base64: base64url characters, missing `=` padding, whitespace or other characters, or
  unused bits set (gate 0.22.0). The gate's reader is not a package export, so the wrap mirrors
  it, as it mirrors the gate's header and offer readers. `@x402/core` and `x402-solana` write
  canonical base64. Refused with `failMode: "open"` as well.
- `auth_capture_refused`: an offer with the `auth-capture` scheme, on any network (gate 0.24.0).
- `svm_upto_refused`: an `upto` offer on Solana (gate 0.24.0).
- `gateway_verifying_contract_refused`, `gateway_version_refused`, `gateway_timeout_refused`: a
  Circle Gateway batching offer (`extra.name: "GatewayWalletBatched"`) whose `verifyingContract` is
  not one of Gateway's wallet contracts, whose `version` is set to anything but `"1"` or `"2"` (a
  missing version reads as `"1"`), or whose `maxTimeoutSeconds` is negative, not an integer, or
  above 8 days (gate 0.26.0).
- `intel_recommended_cap_exceeded`: a USDC offer whose amount is above the card's
  `maximum_recommended_spend_usdc`, even when intel's decision is `allow` (gate 0.28.0, in the offer
  loop of the gate's own wrapper). Decided after preflight, compared in exact base units. An amount
  above `recommended_cap_usdc` was already refused by the approval itself (on a scored card
  `twzrd_over_recommended_cap_<price>_gt_<cap>`, for an unevaluated seller a `twzrd_unevaluated_*`
  reason) and still is. A cap that is not a 6-decimal amount (`1e-7`) refuses the offer too, as in
  the gate. The gate does this in
  `firstRefusedOffer`, which is not a package export, so the wrap runs the same check with the
  gate's `isUsdcRequirement` and `toMicroUsd`.
- `network_malformed` now also covers an `eip155:` id whose chain reference is not a plain
  decimal (`eip155:08453`, `eip155:0x2105`) (gate 0.25.1).
- On a network TWZRD does not score (Arc, Base Sepolia, Polygon and others), in the default
  `observe` mode:
  - `twzrd_non_usdc_asset` for an asset the gate's USDC table does not list for that network
    (gate 0.26.0). Before, only Solana labels were checked.
  - `twzrd_over_unscored_cap_<price>_gt_<cap>` above 0.10 USDC per offer, and
    `twzrd_unscored_price_unknown` when the price cannot be read (gate 0.26.0). The plugin passes
    no option for this ceiling, so `TWZRD_UNSCORED_MAX_USDC` on the host sets it. Arc USDC is
    priced from gate 0.25.0, so the ceiling applies to it.
  - `twzrd_card_unreachable_fail_closed` when the payee's merchant card does not answer, under the
    default `failMode: "closed"` (gate 0.25.1). This one is decided after the card is asked.
    `failMode: "open"` keeps the allow.

Tests T27e to T27i cover each item. Each gate refusal test fails when the plugin runs on gate
0.20.2, the header tests fail on the 0.5.1 decoder, and the two `intel_recommended_cap_exceeded`
cases fail without the wrap's cap check.

One gap 0.5.1 had is closed: while `.kill` is present or `.pause` is in force, a 402 with no
`PAYMENT-REQUIRED` header and no JSON body is now refused (`twzrd_kill_switch`,
`twzrd_payment_paused`, `twzrd_pause_corrupt`), as the gate's own wrapper refuses it in 0.20.2 and
0.29.0. It was handed back. With no halt file it is still handed back: the x402 payer cannot pay
it, and the gate's wrapper passes it on too. Tests T27j. A well-formed offer on a scored network
is decided as before.

The tool-call hook's decisions do not change: `fetchMerchantCard` and `applyWashFlaggedPolicy` are
the same in 0.29.0 as in 0.20.2, and so are the four rules the hook copies (`isUnevaluatedCard`,
`evaluateReadinessCard`, `washEvidenceFromCard`, `decisionFromApproval`). It still agrees with
the gate on all 17 shared guard vectors.

The other gate changes in the range do not change what this plugin decides:

- 0.21.0: `routerProfile`, and the options `withTwzrdGuard` and `evaluate_x402_resource` pass
  through. This plugin calls neither. `washMaxUsdc: null` now means no soft cap; the plugin
  passes no `washMaxUsdc`, so `TWZRD_WASH_MAX_USDC` applies as before.
- 0.22.0: the bound-transaction instruction allowlist (`requireOfferBinding`) and the
  `requireLogInclusion` receipt check. This plugin sets neither option.
- 0.22.1: route templates in discovery, directory rows and `onWarnUpsell`. Not called or set.
- 0.23.0, 0.24.0 (other than the two schemes above), 0.27.0, 0.28.0 (other than the cap above)
  and 0.28.1: spend ledgers,
  `createTwzrdPolicyFetch`, `createTwzrdPayingFetch` and its fallback route, EVM recipient case,
  bound transactions, `createBuyerFetch`, `createGuardedX402Fetch` and MPP spend accounting. This
  plugin calls none of them.
- 0.25.0: the `AbortSignal` fix in `createGuardedX402Fetch`. Not called.
- 0.26.0: `safeFetch` now checks every offer. Not called; the wrap has checked every offer since
  0.4.0.
- 0.29.0: the `createBuyerFetch` first-buyer opt-in. Not called.

## 0.5.1 (security release)

0.5.1 moves the gate dependency from an exact 0.13.0 to `^0.20.2`.

`twzrd-preflight` 0.5.0 and earlier read a 402 through `twzrd-x402-gate` 0.13.0 or older.
That gate read a `payTo`, `asset` or `network` of the wrong type as absent, or coerced it,
while a payment client used the raw value, and it took a devnet label at its word for a
mainnet mint. So the 402 wrap could pass on an offer whose recipient, mint or cluster it had
not checked. Those releases pinned the gate at an exact version, so the plugin installed its
own copy of the gate: upgrading `twzrd-x402-gate` in the host did not change the copy the
plugin called. Upgrade the plugin (`npm install twzrd-preflight@0.6.0` or later: 0.5.1 depends on a 0.20.x gate, which npm now marks deprecated).

0.5.1 depends on `twzrd-x402-gate@^0.20.2` instead of an exact version. A later 0.20.x gate
patch reaches the plugin on a reinstall without a plugin release, and npm can share the
host's copy of the gate when the host is on 0.20.2 or a later 0.20.x. Run
`npm ls twzrd-x402-gate` to see which copy is installed. The tool-call hook's copied rules
are those of gate 0.20.2: a refusal a later gate patch adds applies to the 402 wrap at once,
and to the hook when this plugin is updated.

What the 402 wrap (`wrapFetchWithTwzrdPreflight`, `installTwzrdFetchWrap`) newly refuses,
each before intel is asked and with `failMode: "open"` as well:

- `payto_malformed`, `asset_malformed`, `network_malformed`: a `payTo`, `asset` or `network`
  that is present and is not a string (gate 0.20.2).
- `amount_malformed` now also covers an amount sent as an array (gate 0.20.2). A numeric
  amount still reads.
- `twzrd_non_usdc_asset` now also covers an offer labeled devnet, testnet or localnet that
  names a mint other than that cluster's own USDC (gate 0.20.2). A devnet offer that names
  devnet USDC, or no asset, is decided as before.
- `batch_settlement_refused`: an offer with the `batch-settlement` scheme (gate 0.20.2).
- `svm_splits_refused`: a Solana `exact` offer that carries `extra.splits` (gate 0.18.0).
- `twzrd_kill_switch`, `twzrd_payment_paused`, `twzrd_pause_corrupt`: a `.kill` file, a
  `.pause` file in force, or an unreadable `.pause` file in the gate's state directory
  (`TWZRD_STATE_DIR`, default `./data`) (gate 0.20.0).

A well-formed offer is decided as before. The tool-call hook's decisions do not change: the
gate functions it calls (`fetchMerchantCard`, `applyWashFlaggedPolicy`) and the rules it
copies are the same in 0.20.2, and it does not read `.kill` or `.pause`.

The other gate releases in the range do not change what this plugin decides:

- 0.13.1 is types and docs only (`TwzrdReadinessBasisEntry`). This plugin does not read `basis`.
- 0.14.0 and 0.15.0 add Demand Desk authorization entry points
  (`verifyDemandDeskAuthorization`, `createDemandDeskWallet`). This plugin does not call them.
- 0.16.0 lets a Foundation `@solana/mpp` solana/charge reach preflight instead of throwing
  `MALFORMED_CHALLENGE`. This plugin does not call `mppChallengeToIntent`.
- 0.16.1 adds opt-in `createDemandDeskWallet({ replayGuard })`. Without that option, nothing
  changes. This plugin does not call `createDemandDeskWallet`.
- 0.16.2 makes the MPP seat (`installTwzrdAutoGate("mpp")`) score the seller by default. This
  plugin does not install it.
- 0.17.0 and 0.17.1 add Tempo `charge` evaluation and the MPP decision and fulfillment ledger.
  This plugin does not call them.
- 0.19.0 keeps `extra` in `mapX402SolanaRequirements`. This plugin does not call it.
- 0.20.1 stops the `twzrd-cold-start` and `twzrd-bounty-preflight` probes following redirects.
  This plugin does not run them.

0.5.0 moves the gate pin from 0.12.5 to 0.13.0, and it changes what this plugin refuses by
default:

- **The `before_tool_call` hook** applies the readiness and wash rules of gate 0.13.0. 0.4.3
  refused only `decision: "block"` and `wash_flagged: true`. See [Gate rules](#gate-rules) for
  what now refuses and the three opt-outs (`refuseUncappedWarn`, `refuseUnevaluated`,
  `refuseWashUnknown`). The rules are copied into the hook, with the differences listed there.
- **The hook refuses a payment-shaped call whose payee it cannot read**, where 0.4.3 let it run
  unchecked. See [What it covers](#what-it-covers-honest). Opt out with
  `refuseUnparsedPayments: false`.
- **The 402 wrap** gets gate 0.13.0's defaults through `resolveConfig`: a `warn` with no cap, a
  seller intel never evaluated, and a merchant card without full, fresh wash coverage now
  refuse. It takes the same three options as the hook. Unset, each one follows the gate's
  `TWZRD_REFUSE_*` env var, else it is on. The hook ignores those env vars. Tests T30, T31 and
  T49 pin both.
- **`onDecision`** reports each hook outcome as a `twzrd.payment_decision.v1` decision and
  reason code (see [Configuration](#configuration)).
- **The shared guard vectors** agree on 17 of 17 (see [Test](#test)).

0.4.3 moves the gate pin from 0.12.0 to 0.12.5. By default nothing this plugin
decides changes:

- 0.12.1 through 0.12.4 add opt-in buyer-fetch and fulfillment options. This plugin
  does not call `createBuyerFetch` or pass `onFulfillment` / `expectedAmount`.
- 0.12.5 refuses a Solana devnet or testnet named only by its CAIP-2 genesis id when
  `unsupportedNetworkMode` is `strict`. The default stays `observe`. This plugin does
  not set the option. The 402 wrap builds config with `resolveConfig`, so
  `TWZRD_UNSUPPORTED_NETWORK_MODE=strict` reaches that wrap. It does not reach the
  `before_tool_call` hook.
- `refuseWashUnknown` stays opt-in until 0.13.0. This plugin passes no such option.
  `TWZRD_REFUSE_WASH_UNKNOWN=1` still reaches the 402 wrap through `resolveConfig`,
  and not the tool hook.

0.4.2 moved the gate pin from 0.11.4 to 0.12.0. By default nothing that release
decided changed:

- 0.12.0 adds an opt-in `refuseWashUnknown`, off in 0.12.x. Opted in, a merchant
  card that answered without full wash coverage (partial or unknown confidence,
  ring not evaluated, stale) refuses with `twzrd_wash_unknown`. This plugin passes
  no such option, so it stays off. The gate's environment switch
  `TWZRD_REFUSE_WASH_UNKNOWN=1` does reach the 402 wrap, because the wrap builds its
  config with the gate's `resolveConfig`. It does not reach the `before_tool_call`
  hook, which applies wash policy itself. The gate
  plans to turn the option on by default in 0.13.0, which this exact pin will not
  pick up on its own.
- The gate's own `wrapFetchWithTwzrdGate`, which the 402 wrap here mirrors, is the
  same in 0.11.4 and 0.12.0. 0.12.0's shorter wash-seat timeout applies to
  `createTwzrdWashBeforePaymentHook`, which this plugin does not use.
- 0.11.5 raised the gate's `x402-solana` peer floor to 3.0.1. This plugin does not
  install x402-solana.

0.4.1 moved the pin from 0.11.2, which npm marks deprecated, to 0.11.4 (tests T28
and T29).

`wrapFetchWithTwzrdPreflight` runs TWZRD preflight + merchant_card **wash refuse**
on every HTTP **402** before a signer can attach payment. Defaults: **enforce**,
**fail-closed**, **refuseWashFlagged on**, gate 0.29.0's `refuseWashUnknown`,
`refuseUncappedWarn` and `refuseUnevaluated` on, and gate 0.30.0's 300 s validity-window cap
(`maxValidityWindowSeconds`). Shadow / fail-open / each opt-out are opt-in.

Since 0.4.0 it reads a 402 the way the payer does and checks every offer the payer
could pick, matching the gate's own wrapper (`twzrd-x402-gate@0.30.0`):

- x402 v2 requirements are read from the `PAYMENT-REQUIRED` header (base64 JSON)
  before the body. An undecodable header is refused. 0.3.0 refused every
  header-only v2 402 as `twzrd_unidentifiable_payment_recipient`.
- **Every** distinct `accepts[]` entry must pass, not just the first. More than 8
  distinct entries are refused (`too_many_payment_options`).
- An offer naming a non-USDC asset on Solana or Base is refused before intel
  (`twzrd_non_usdc_asset`). So is an amount that is not an ASCII base-unit integer
  (`amount_malformed`) and an offer with two different prices or recipients.
- A seller intel has never evaluated is allowed up to the card's cap (currently
  $0.10), per the gate's 0.11.0 policy.

Also gates payment-shaped OpenClaw tool calls (`before_tool_call`).

**Check the seller before you pay:** free ReadinessCard first, then buy a portable signed V7
trust receipt only when you need deeper evidence.

```bash
npx twzrd-preflight <wallet-or-x402-url>
```

## Paid escalation ($0.05 signed V7 receipt)

The free card is a corpus teaser. When the decision is `warn` and you need the full renorm
score plus a portable signed receipt, the card prints the paid route:

- `GET https://intel.twzrd.xyz/v1/intel/trust/{wallet}` — 0.05 USDC via x402 (Solana mainnet):
  full intel + signed V7 receipt (V5 and V6 receipts still verify).
- `GET https://intel.twzrd.xyz/v1/intel/quick/{wallet}` — 0.001 USDC quick tier: score only,
  no receipt.

Any x402-capable client can settle these; every free card includes the exact paid URL for the
wallet it scored.

## How this fits with the rest of TWZRD

This table is maintained in [twzrd-trust](https://github.com/twzrd-sol/twzrd-trust/blob/main/docs/ECOSYSTEM.md) and copied here unchanged, so every TWZRD repository describes the same pieces the same way.

<!-- twzrd:ecosystem:begin (generated by scripts/render-ecosystem.mjs from docs/ecosystem.json; edit that file) -->
**Pre-spend trust for AI agents that pay x402 sellers: check the seller and resource before paying.**

| You are | Free | Paid |
|---|---|---|
| an agent about to pay an x402 seller | Readiness card (allow, warn or block), wash flags, seller reputation, offline receipt check. | $0.001 `quickCheck` (seller wash risk, tier and score, no receipt); optional $0.05 trust receipt, a signed V7 receipt when you pay on Solana. |

Each piece below works alone. Plugged into the hosted checks, they form one pre-spend path.

| Piece | On its own | Plugged in | Install |
|---|---|---|---|
| [Hosted checks](https://intel.twzrd.xyz/llms.txt) | Free checks with nothing to install: is this x402 seller safe to pay, by its payTo or by the resource URL. | The pieces below that screen a payment call it; it is where the decisions and the signed receipts come from. The receipt verifier needs no server. | Add `https://intel.twzrd.xyz/mcp` to an MCP client |
| [`twzrd-x402-gate`](https://www.npmjs.com/package/twzrd-x402-gate) | Wraps an x402 client's pay path: asks the hosted checks about the seller before your signer runs, refuses a block (the signer is never invoked), enforces a spend cap, and can issue a `twzrd.payment_decision.v1` record from its decision, signed with your own signer. | Decisions come from the hosted checks; pairs with `x402-solana` or `@x402/fetch` as the payer. | `npm install twzrd-x402-gate` |
| [`twzrd-preflight`](https://github.com/twzrd-sol/twzrd-preflight) | OpenClaw plugin: assign its wrapped fetch to the client and every 402 that passes through it is checked before a signer can attach payment (enforce and fail-closed by default). | Matches the gate's wrapper and adds OpenClaw tool-call gating, against the hosted checks. Payments outside the wrapped fetch (a ClawRouter proxy, unparsed exec or curl) are not covered. | `npm install twzrd-preflight` |
| [`twzrd-receipt-verifier`](https://github.com/twzrd-sol/twzrd-receipt-verifier) | Verifies a TWZRD receipt offline against a published Ed25519 key: no wallet, no API key, no trust in TWZRD's server. | Checks the signed receipts that the hosted checks issue. | `npx twzrd-receipt-verifier` or `pip install twzrd-receipt-verifier` |
| [`twzrd-mcp-server`](https://www.npmjs.com/package/twzrd-mcp-server) / [`twzrd-mcp`](https://pypi.org/project/twzrd-mcp/) | A local MCP client with 6 tools that pays the $0.001 and $0.05 calls itself under a spend cap (a wallet only if you enable paid calls). | Calls the hosted checks; use the hosted MCP directly for the free checks. | `npx -y twzrd-mcp-server` or `pip install twzrd-mcp` |
| [`@wzrd_sol/plugin-trustgate`](https://www.npmjs.com/package/@wzrd_sol/plugin-trustgate), [`@wzrd_sol/eliza-plugin`](https://www.npmjs.com/package/@wzrd_sol/eliza-plugin) | Framework seats: a settle hook for facilitators (see [docs](https://github.com/twzrd-sol/twzrd-trust/blob/main/docs/facilitator-trust-in-3-lines.md)), a Faremeter payer chooser, and elizaOS actions. | Each seat calls the hosted checks from inside its framework. | `npm install @wzrd_sol/plugin-trustgate` |
| [`twzrd-agent-intel`](https://pypi.org/project/twzrd-agent-intel/) | The server package behind the hosted checks. Run it yourself behind a firewall; a local run serves a small static snapshot, not live data. | Point a self-hosted instance at live data with its environment variables. | `pip install twzrd-agent-intel`, then `twzrd-agent-intel-mcp` |

**Put them together**

- **Refuse before signing:** gate (or preflight) + hosted checks. A blocked seller never reaches your signer. Prove it with no wallet and no spend: `curl -fsS https://intel.twzrd.xyz/v1/intel/demo-gate`.
- **Keep proof of what you paid for:** paid trust receipt + receipt verifier. A signed receipt you or anyone else can verify offline.
- **Screen every settlement you broker:** plugin-trustgate settle hook + hosted checks. A facilitator aborts a settle to a blocked seller before the transfer.

**What TWZRD does not claim**

- TWZRD scores observed wallet and payment behavior. It does not prove a person, company, or agent identity.
- `authorizes_spend` is always false: a check is evidence for your own spend policy, never permission to spend.
- Not a wallet. Not a payment network.
<!-- twzrd:ecosystem:end -->

## Install

```bash
npm install twzrd-preflight
# depends on twzrd-x402-gate@^0.30.0
```

Register in your OpenClaw config:

```json
{
  "plugins": ["twzrd-preflight"]
}
```

HTTP 402 wrap (OpenClaw has no global-fetch hook — assign this on the client's fetch):

```js
import { wrapFetchWithTwzrdPreflight } from "twzrd-preflight";
const fetch = wrapFetchWithTwzrdPreflight(globalThis.fetch);
```

A wash-flagged `payTo` **throws** `TwzrdPaymentBlockedError` with
`error.refuse.schema === "twzrd.gate_eval_refuse.v1"` (`signer_invocation_count: 0`,
`usdc_spent: 0`, `closes_external_adoption_metric: false`). Mechanism / harness
proof, not an EXTERNAL_RUN. No invented ALLOW txs.

## Configuration

| Key | Default | Description |
|-----|---------|-------------|
| `mode` | `"enforce"` | `off` / `shadow` (opt-in log-only) / `enforce` |
| `failMode` | `"closed"` | `closed` (block on intel outage) or `open` (opt-in allow) |
| `refuseWashFlagged` | `true` | Refuse when merchant_card.wash_flagged; opt out with `false` |
| `refuseWashUnknown` | `true` | Tool-call hook: refuse when the merchant card does not show full, fresh wash coverage. Read only while `refuseWashFlagged` is on; opt out with `false` |
| `refuseUncappedWarn` | `true` | Tool-call hook: refuse a `warn` with no `recommended_cap_usdc`, or a call naming no price; opt out with `false` |
| `refuseUnevaluated` | `true` | Tool-call hook: refuse a seller intel never evaluated; `false` pays it within the card's cap at a known price |
| `refuseUnparsedPayments` | `true` | Refuse a payment-shaped tool call whose payee cannot be read (see below); opt out with `false` |
| `timeoutMs` | `5000` | Preflight HTTP timeout in ms |
| `maxPriceUsdc` | `null` | Local price ceiling — blocks above this USDC amount without API call |
| `endpoint` | `"https://intel.twzrd.xyz"` | TWZRD intel API base URL |
| `allowWallets` | `[]` | Always-allow seller wallet addresses (no API call) |
| `denyWallets` | `[]` | Always-block seller wallet addresses (no API call) |
| `cacheTtlMs` | `3600000` | TTL for per-seller decision and 402 origin cache (1 hour) |
| `matchers` | `[]` | Custom tool matchers for coverage beyond built-in rails |

`wrapFetchWithTwzrdPreflight(fetch, opts)` takes `endpoint`, `failMode`, `refuseWashFlagged`,
`refuseWashUnknown`, `refuseUncappedWarn` and `refuseUnevaluated` as well. Unset, the last three
follow the gate's `TWZRD_REFUSE_WASH_UNKNOWN`, `TWZRD_REFUSE_UNCAPPED_WARN` and
`TWZRD_REFUSE_UNEVALUATED`, and they are on when those are unset. It also takes
`maxValidityWindowSeconds` (0.7.0): the longest `maxTimeoutSeconds` it lets through on a network
that is not Solana, 300 by default; a value that is not a positive integer throws when the wrap is
built. The plugin JSON config drives the hook only.

`createGate(config, logger)` also takes `onDecision`, a function, which is not plugin JSON
config. The hook calls it once for every outcome intel decided (not for the local allow, deny
and price lists) with `{ decision, reason_code, twzrd_reason, pays, payee }`. `decision` and
`reason_code` are `twzrd.payment_decision.v1` values: `allow`/`ALLOW`, `warn`/`INTEL_WARN`,
`warn`/`UNKNOWN_UNDER_LIMIT`, `block`/`INTEL_BLOCK`, `block`/`WASH_FLAGGED`,
`block`/`UNKNOWN_ABOVE_LIMIT`, or `unavailable`/`INTEL_UNAVAILABLE` (an outage, refused or let
through by `failMode: "open"`). `pays` is whether the call ran, so a `shadow` would-block reports
`block` with `pays: true`. A callback that throws or rejects never changes the verdict.

Example opt-in (legacy shadow / fail-open / wash-off). Setting `refuseUncappedWarn`,
`refuseUnevaluated` and `refuseWashUnknown` to `false` as well comes closest to the 0.4.3 tool
hook, but a missing card and a price above the card's cap still refuse:

```json
{
  "plugins": [
    {
      "name": "twzrd-preflight",
      "config": {
        "mode": "shadow",
        "failMode": "open",
        "refuseWashFlagged": false
      }
    }
  ]
}
```

## Custom matchers

Built-in coverage: AgentCash MCP tools + exec/curl x402 payments. For other payment tools:

```json
{
  "matchers": [
    {
      "tool": "payment_send",
      "walletParam": "recipient",
      "priceParam": "amount_usdc",
      "resourceParam": "memo"
    }
  ]
}
```

| Key | Required | Description |
|-----|----------|-------------|
| `tool` | yes | Tool name substring to match (case-insensitive) |
| `walletParam` | no | Param key whose value is the seller wallet (Solana base58) |
| `urlParam` | no | Param key whose value is a URL; origin used as `resource_url` |
| `priceParam` | no | Param key for payment amount in USDC |
| `resourceParam` | no | Param key for a human-readable resource name |

## What it covers (honest)

- **MCP payment tools** (AgentCash `fetch`/`bridge` style): counterparty = `origin`/`url`
  param, upgraded to the real Solana `payTo` wallet once a 402 envelope has been observed
  (`after_tool_call` cache).
- **exec/curl x402 payments**: regex extraction of `seller_wallet`/`payTo`/`price_usdc`/
  `resource_name` from the command string. A curl or wget command that sends a signed
  `PAYMENT-SIGNATURE` or `X-PAYMENT` header (`-H` / `--header`) with no seller wallet is
  checked against the `payTo` this gate saw in that origin's 402 (`after_tool_call` cache).
- **Custom matchers**: operator-defined tool + param mappings for any other payment rail.
- **A payment it cannot read is refused** (`refuseUnparsedPayments`, default on). Two shapes:
  - an exec command sending a signed payment header to a URL, with no seller wallet and no
    observed 402 for its origin. The header was signed before the hook ran, so the refusal
    stops the payment being sent, not the signing, and carries no refuse transcript;
  - a payment-named tool that carries a URL outside the `origin`/`url` params. Payment-named
    means `agentcash` or `x402` anywhere in the name, or `pay`, `pays`, `payment` or
    `payments` as a whole word (not `payload` or `taxpayer`). The tool does not run, so
    neither does its signer.

  A refusal applies whatever `failMode` says (it is not an outage), and `shadow` logs it as a
  would-block. A read-only tool in a payment-named family, such as one whose `resource_url`
  param is not read, is refused too; a custom matcher for it turns the refusal into a check.
- **NOT covered**: ClawRouter proxy settlements (sign inside localhost:8402, invisible to tool
  hooks — needs ClawRouter's upstream `onBeforePayment` hook). An exec that pays inside another
  CLI, with no payment header on its command line, is not seen. A payee named inside the
  header payload is not decoded. A signed-header command checked against a cached `payTo`
  carries no price, so `maxPriceUsdc` and the card's cap do not apply to it; a `warn` payee
  there is refused instead (`twzrd_warn_unknown_price`).
- **Wash checks need a wallet.** A payee known only by its origin (an AgentCash call before
  its 402 is seen) has no merchant card to read, so `refuseWashFlagged` and
  `refuseWashUnknown` do not apply to it. The readiness rules do.

## Gate rules

The tool-call hook's rules copy `twzrd-x402-gate` 0.30.0 (`evaluateReadinessCard` and the
merchant-card wash check), with the gate's reason strings. They run in the gate's order:

| Refuses | Reason | Opt-out |
|---|---|---|
| A card that says `block` | `twzrd_decision_block` | `allowWallets` |
| No readiness card, or a decision other than `allow`, `warn` or `block` | `twzrd_decision_<decision>` (`undefined` when missing) | `allowWallets` |
| A seller intel never evaluated (`null_reason` set, or `score: null`) | `twzrd_unevaluated_subject_<null_reason>` (`score_null` when no reason) | `refuseUnevaluated: false` |
| With that opt-out: no cap, no price, or a price over the cap | `twzrd_unevaluated_no_cap_<nr>`, `_unknown_price_<nr>`, `_over_cap_<p>_gt_<c>` | `allowWallets` |
| A `warn` with no `recommended_cap_usdc` | `twzrd_warn_no_cap` | `refuseUncappedWarn: false` |
| A `warn` on a call naming no price | `twzrd_warn_unknown_price` | `refuseUncappedWarn: false` |
| A price above an approved card's cap (`allow` or `warn`) | `twzrd_over_recommended_cap_<p>_gt_<c>` | `allowWallets` |
| A wash-flagged payTo | `twzrd_wash_flagged` | `refuseWashFlagged: false` |
| A merchant card without full, fresh coverage (or none) | `twzrd_wash_unknown` | `refuseWashUnknown: false` |

Each refusal's `blockReason` names the reason and its opt-out. Within its cap, an unevaluated
seller paid under `refuseUnevaluated: false` reports `warn`/`UNKNOWN_UNDER_LIMIT`.

Differences from the gate:

- This plugin has no minimum trust score and no `gateOnCanSpend`, so a low `trust_score` or
  `can_spend: false` alone never refuses.
- The gate reads a card with no decision as `warn` and refuses it on its minimum score; this
  plugin refuses that card by name.
- The gate approves a decision string it does not know as `allow`; this plugin refuses it.
- The gate records a payment let through by `failMode: "open"` after a merchant card outage
  with the readiness card's verdict; this plugin records it as `unavailable`/`INTEL_UNAVAILABLE`.

- Never gates on `can_spend` alone.
- `shadow` mode: evaluates + logs would-blocks, never blocks.
- Fail-closed by default: trust API unreachable = block (`failMode: "open"` is opt-in allow).
- A payment-shaped call with no readable payee = block, in either `failMode`
  (`refuseUnparsedPayments: false` is opt-in skip).
- Local policy (denylist, allowlist, price cap) runs without any API call.
- Loop guard: calls to the trust API itself are never gated.

## Privacy

In `shadow` and `enforce` modes, payment-shaped tool metadata is sent to `intel.twzrd.xyz`:
seller wallet, origin, price, resource name, and an `agent_intent` marker. No payload content
or full params are forwarded. The endpoint is configurable.

## Test

```bash
npm test                          # offline: intel stubbed at fetch, no network
TWZRD_PREFLIGHT_LIVE=1 npm test   # the same tests against the LIVE free preflight (no auth, no payments)
```

Offline, the stub answers only for the two sellers the harness records (one `block`, one
`warn`, each with a clean merchant card), and the run fails on any other intel request. The
`Test` workflow runs it offline on Node 20, 22 and 24; the openclaw contract checks (T10c,
T10e) run on 24 only, because openclaw needs Node >=24.16.

`npm test` also runs `test/guard-vectors.test.mjs`: the shared guard vectors from
[twzrd-trust](https://github.com/twzrd-sol/twzrd-trust/tree/main/docs/vectors), vendored in
`test/fixtures` with the commit and sha256 they were copied from, played through the
`before_tool_call` hook, both as an exec curl and as a payment-named tool. The hook agrees on
17 of 17, and the test's `KNOWN_DIVERGENCE` list is empty. Each outcome is read from
`onDecision`, which must fire exactly once and match what the hook did.

Verified against OpenClaw **2026.7.1-2** (`openclaw.build.openclawVersion` + T10c).
Gate dependency: `twzrd-x402-gate@^0.30.0`; the tests run on 0.30.0, the locked version. Refuse-bin spawn without `@x402/*` peers is a
missing-peer fail (exit 2), not a live dogfood EXTERNAL_RUN.

## CLI

```bash
npx twzrd-preflight <solana-wallet-or-x402-url>
npx twzrd-preflight <wallet> --json
npx twzrd-preflight <url> --strict
```

Exits 0 on allow/warn, 1 on block. Useful for scripts and one-off checks. Sends the same X-Twzrd-Caller header.

## Attribution

All preflight calls (plugin and CLI) now include:

```
X-Twzrd-Caller: twzrd-preflight/<version>
```

This lets the intel surface attribute seats and free-card usage back to this integration for scoreboard / distribution tracking.
