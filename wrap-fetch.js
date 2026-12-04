/**
 * HTTP 402 intercept for twzrd-preflight.
 *
 * Thin wrapper around twzrd-x402-gate@0.30.0 policy (a copy of the steps of the gate's
 * own wrapFetchWithTwzrdGate, with this plugin's refusal error and record): on 402, read
 * the requirements (v2 PAYMENT-REQUIRED header first, then the body) and approve EVERY
 * distinct accepts[] entry via preflight + merchant_card wash refuse. Denied 402s throw
 * before the caller can attach a payment / invoke a signer. Non-402 responses pass
 * through with no intel call.
 *
 * Public 0.30.0 APIs used here: isUsdcRequirement, maxValidityWindowRefusal,
 * priceUsdcFromAmountMicro, requirementAsset, resolveConfig, resolveRequirementFields, toMicroUsd,
 * twzrdApprovePayment, twzrdSentinelRefusal.
 * resolveRequirementFields reports `conflict` (amount_field_conflict,
 * amount_malformed, payto_field_conflict) and leaves the field undefined; that is
 * refused here, never resolved by precedence. The gate's paymentRequiredFromResponse
 * and distinctOffers are not package exports, so their logic is mirrored below (distinctOffers
 * with the 0.30.0 key), and so is the strict base64 reader the gate decodes the PAYMENT-REQUIRED
 * header with (gate 0.22.0).
 * createTwzrdBeforePaymentHook is the PayAI beforePayment seat, not this wrap.
 */
import {
  isUsdcRequirement,
  maxValidityWindowRefusal,
  priceUsdcFromAmountMicro,
  requirementAsset,
  resolveConfig,
  resolveRequirementFields,
  toMicroUsd,
  twzrdApprovePayment,
  twzrdSentinelRefusal,
} from "twzrd-x402-gate";

/** Same limits and reason code as the gate's own wrappers (twzrd-x402-gate 0.30.0). */
export const MAX_DISTINCT_OFFERS = 8;
export const TOO_MANY_PAYMENT_OPTIONS = "too_many_payment_options";

/** @type {object | null} */
let lastRefuse = null;

export function getLastRefuse() {
  return lastRefuse;
}

export function resetLastRefuse() {
  lastRefuse = null;
}

export function buildRefuse({
  payTo = null,
  url = null,
  reason = null,
  verdict = "block",
} = {}) {
  return {
    schema: "twzrd.gate_eval_refuse.v1",
    lineage: "twzrd-preflight-wrap-fetch",
    closes_external_adoption_metric: false,
    note: "Mechanism proof — not EXTERNAL_RUN. Foreign install + this wrap is the Path B seat.",
    pay_to: payTo,
    target_url: url,
    twzrd_decision: verdict,
    twzrd_reason: reason,
    signer_invocation_count: 0,
    usdc_spent: 0,
  };
}

export class TwzrdPaymentBlockedError extends Error {
  /**
   * @param {string} message
   * @param {object} refuse
   */
  constructor(message, refuse) {
    super(message);
    this.name = "TwzrdPaymentBlockedError";
    this.refuse = refuse;
  }
}

function requestUrl(input) {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/**
 * Map plugin opts onto twzrd-x402-gate resolveConfig.
 * Defaults: refuseWashFlagged on, fail-closed (failOpen false).
 * refuseWashUnknown, refuseUnevaluated and refuseUncappedWarn pass through when they are
 * booleans, so the plugin config that opts the tool-call hook out opts this wrap out too.
 * Unset, the gate decides: its TWZRD_REFUSE_* env var, else on (gate 0.30.0 defaults).
 * maxValidityWindowSeconds is the validity-window cap (gate 0.30.0; default 300). resolveConfig
 * throws a TypeError for a value that is not a positive integer, so a bad option fails when the
 * wrap is built, not at the first 402.
 */
export function gateConfigFromPluginOpts(opts = {}) {
  const fetchImpl = opts.fetch ?? globalThis.fetch.bind(globalThis);
  const failMode = opts.failMode ?? "closed";
  const refuseWashFlagged = opts.refuseWashFlagged ?? true;
  const flag = (v) => (typeof v === "boolean" ? v : undefined);
  return resolveConfig({
    intelBase: opts.endpoint ?? opts.intelBase,
    fetch: fetchImpl,
    failOpen: failMode === "open",
    refuseWashFlagged,
    refuseWashUnknown: flag(opts.refuseWashUnknown),
    refuseUnevaluated: flag(opts.refuseUnevaluated),
    refuseUncappedWarn: flag(opts.refuseUncappedWarn),
    maxValidityWindowSeconds: opts.maxValidityWindowSeconds,
    attribution: {
      integration: "twzrd-preflight",
      runId: opts.runId ?? `preflight-${Date.now().toString(16)}`,
    },
  });
}

/**
 * Wrap an injected (or real) fetch. Inner fetch is the resource client;
 * intel/merchant_card use `opts.fetch` (defaults to global fetch).
 *
 * Tests MUST inject both so the unit under test is this wrap, not a mock of it.
 *
 * @param {typeof fetch} innerFetch
 * @param {object} [opts]
 * @returns {typeof fetch}
 */
export function wrapFetchWithTwzrdPreflight(innerFetch, opts = {}) {
  if (typeof innerFetch !== "function") {
    throw new TypeError("wrapFetchWithTwzrdPreflight: innerFetch must be a function");
  }
  const cfg = gateConfigFromPluginOpts(opts);

  return async (input, init) => {
    const resp = await innerFetch(input, init);
    if (resp.status !== 402) return resp;
    const url = requestUrl(input);

    // x402 v2 puts the requirements in the PAYMENT-REQUIRED header (base64 JSON), and a v2
    // payer reads it before the body. Read it the same way, or a v2 402 has no offer here.
    let paymentRequired;
    try {
      paymentRequired = await paymentRequiredFrom(resp);
    } catch (err) {
      refuseAndThrow({ payTo: null, url, reason: err.message });
    }
    if (paymentRequired === null) {
      // No header and no JSON body: nothing an x402 payer can pay from and nothing to score, so
      // it is handed back. A payer speaking another dialect may still pay from it, so not while
      // .kill is present or .pause is in force: the gate's own wrapper refuses it then too.
      const halted = twzrdSentinelRefusal(cfg);
      if (halted !== undefined) refuseAndThrow({ payTo: null, url, reason: halted });
      return resp;
    }

    // The payer picks which accepts[] entry it pays, so every distinct entry must pass
    // before the payer sees the 402 (gate 0.11.2). One free approval per entry.
    const offers = distinctOffers(paymentRequired.accepts);
    if (offers.length === 0) {
      refuseAndThrow({ payTo: null, url, reason: "twzrd_unidentifiable_payment_recipient" });
    }
    if (offers.length > MAX_DISTINCT_OFFERS) {
      refuseAndThrow({ payTo: null, url, reason: TOO_MANY_PAYMENT_OPTIONS });
    }
    for (const offer of offers) {
      const f = resolveRequirementFields(offer);
      // amount vs maxAmountRequired or payTo vs pay_to disagree, or the amount is not an
      // ASCII base-unit integer: there is no single price/recipient. Refuse regardless of
      // failMode, never resolve by precedence.
      if (f.conflict) refuseAndThrow({ payTo: f.payTo ?? null, url, reason: f.conflict });
      // Same class as the conflict refusal, and in the gate's order (firstRefusedOffer, 0.30.0):
      // on any network that is not Solana, an offer whose maxTimeoutSeconds is missing, not a
      // positive integer, or above the cap is refused before intel, whatever failMode says: the
      // seller's maxTimeoutSeconds sets how long the signed authorization stays settleable. An
      // exact EIP-3009 Gateway batch keeps its own 8-day rule and Solana offers are skipped,
      // inside the gate's check.
      const windowRefusal = maxValidityWindowRefusal(offer, cfg.maxValidityWindowSeconds);
      if (windowRefusal) refuseAndThrow({ payTo: f.payTo ?? null, url, reason: windowRefusal });
      const approval = await twzrdApprovePayment(
        {
          resourceUrl: offer.resource ?? url,
          payTo: f.payTo,
          // With the requirement, a non-USDC asset has no USD price (gate 0.11.1).
          priceUsdc: priceUsdcFromAmountMicro(f.amount, offer),
          agentIntent: "twzrd-preflight-wrapFetch_402_gate",
          chain: offer.network,
          asset: requirementAsset(offer),
        },
        cfg,
      );
      if (!approval.approved) {
        refuseAndThrow({
          payTo: f.payTo ?? null,
          url,
          reason: approval.reason,
          verdict: approval.verdict ?? "block",
        });
      }
      // Intel's spend ceiling binds an approved USDC offer too (gate 0.28.0; the gate's own
      // wrapper runs this in firstRefusedOffer, which is not a package export): an amount above
      // the card's maximum_recommended_spend_usdc, else its recommended_cap_usdc, is refused,
      // compared in exact base units.
      if (isUsdcRequirement(offer) && f.amount !== undefined && /^\d+$/.test(f.amount)) {
        const card = approval.card ?? {};
        const cap = card.maximum_recommended_spend_usdc ?? card.recommended_cap_usdc;
        if (typeof cap === "number" && Number.isFinite(cap) && cap >= 0) {
          let capMicro;
          try {
            capMicro = toMicroUsd(String(cap));
          } catch (err) {
            // A cap that is not a 6-decimal amount (1e-7, 0.0000001, 1e21): the gate's wrapper
            // throws here too. Refuse with this plugin's error and record, not a bare Error.
            refuseAndThrow({ payTo: f.payTo ?? null, url, reason: err.message });
          }
          if (BigInt(f.amount) > capMicro) {
            refuseAndThrow({ payTo: f.payTo ?? null, url, reason: "intel_recommended_cap_exceeded" });
          }
        }
      }
    }
    return resp;
  };
}

function refuseAndThrow({ payTo, url, reason, verdict = "block" }) {
  const refuse = buildRefuse({ payTo, url, reason, verdict });
  lastRefuse = refuse;
  throw new TwzrdPaymentBlockedError(
    `[twzrd-preflight] payment blocked: ${reason} payTo=${payTo ?? undefined} url=${url}`,
    refuse,
  );
}

/**
 * The 402's payment requirements: the v2 PAYMENT-REQUIRED header first, then the JSON body.
 * Returns null when there is neither. An undecodable header is refused, not skipped.
 */
async function paymentRequiredFrom(resp) {
  const header = resp.headers.get("PAYMENT-REQUIRED");
  if (header) {
    let decoded;
    try {
      decoded = JSON.parse(base64ToUtf8Strict(header));
    } catch {
      throw new Error("undecodable PAYMENT-REQUIRED header");
    }
    if (!decoded || typeof decoded !== "object") {
      throw new Error("PAYMENT-REQUIRED header is not an object");
    }
    return decoded;
  }
  try {
    return await resp.clone().json();
  } catch {
    return null;
  }
}

const CANONICAL_BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/**
 * The UTF-8 text a PAYMENT-REQUIRED header encodes, read the way the gate reads it since 0.22.0
 * (its strict-base64.js, not a package export): RFC 4648 section 4 base64 in canonical form
 * only. That is the standard alphabet, `=` padding to a multiple of four, no whitespace or
 * other characters, and zero in the unused low bits, so each byte string has one accepted
 * text. Buffer alone also takes base64url, missing padding and stray characters, so a header
 * the gate refuses still read here. Throws on any other spelling.
 */
function base64ToUtf8Strict(text) {
  if (typeof text !== "string" || !CANONICAL_BASE64.test(text)) {
    throw new TypeError("not canonical RFC 4648 base64");
  }
  const bytes = Buffer.from(text, "base64");
  if (bytes.toString("base64") !== text) throw new TypeError("not canonical RFC 4648 base64");
  return bytes.toString("utf8");
}

/**
 * Deepest nesting, longest array, most values, and most characters of strings and property
 * names a key part reads before it gives up (twzrd-x402-gate 0.30.0 all-offers).
 */
const MAX_KEY_DEPTH = 32;
const MAX_KEY_ARRAY = 10_000;
const MAX_KEY_VALUES = 100_000;
const MAX_KEY_CHARS = 1_000_000;
let opaqueOffers = 0;

/**
 * A value as canonical text, or undefined when it is not plain data: what JSON.parse returns,
 * that is null, booleans, numbers, strings, arrays with no hole and no named property, and
 * objects whose prototype is Object.prototype or null holding only data properties. Values are
 * tagged by type, so 60 and "60" differ, and so do 0 and -0; object keys are sorted, so key
 * order does not split one offer in two. Nothing here calls toJSON or an accessor. A copy of
 * the gate 0.30.0 `canonical` (all-offers, not a package export).
 */
function canonical(value, ancestors, budget) {
  if (--budget.values < 0) return undefined;
  if (value === undefined) return "u";
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return "n:" + (Object.is(value, -0) ? "-0" : String(value));
  if (typeof value === "string") {
    budget.chars -= value.length;
    return budget.chars < 0 ? undefined : "s:" + JSON.stringify(value);
  }
  if (typeof value !== "object") return undefined; // a BigInt, a symbol, a function
  const isArray = Array.isArray(value);
  const proto = Object.getPrototypeOf(value);
  if (isArray ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) return undefined;
  if (ancestors.has(value) || ancestors.size >= MAX_KEY_DEPTH) return undefined; // a cycle, or too deep
  ancestors.add(value);
  try {
    const length = isArray ? value.length : 0;
    if (length > MAX_KEY_ARRAY) return undefined;
    const names = Object.getOwnPropertyNames(value);
    if (names.length > budget.values) return undefined;
    // A dense array's own names are its indices and "length"; any other name is a named property.
    if (isArray && names.length !== length + 1) return undefined;
    const keys = isArray ? Array.from({ length }, (_, i) => String(i)) : names.sort();
    const parts = [];
    for (const k of keys) {
      if (!isArray) {
        budget.chars -= k.length;
        if (budget.chars < 0) return undefined;
      }
      const d = Object.getOwnPropertyDescriptor(value, k);
      if (d === undefined) return undefined; // a hole, or a name a Proxy listed and then denied
      if (!("value" in d)) return undefined; // a getter or a setter
      const part = canonical(d.value, ancestors, budget);
      if (part === undefined) return undefined;
      parts.push(isArray ? part : JSON.stringify(k) + ":" + part);
    }
    return isArray ? "[" + parts.join(",") + "]" : "{" + parts.join(",") + "}";
  } finally {
    ancestors.delete(value);
  }
}

/** One offer field as a key part. A value that is not plain data never matches another entry. */
function keyPart(value) {
  let part;
  try {
    part = canonical(value, new Set(), { values: MAX_KEY_VALUES, chars: MAX_KEY_CHARS });
  } catch {
    part = undefined; // a Proxy trap threw
  }
  if (part !== undefined) return part;
  opaqueOffers += 1;
  return "opaque:" + opaqueOffers;
}

/**
 * Distinct offer objects, keyed the way the gate 0.30.0 keys them: recipient, amount, asset and
 * conflict, and also scheme, maxTimeoutSeconds, extra and the network as written (0.29.0 keyed
 * on the first four with the network lower-cased). Two entries that differ only in their window
 * are two offers, so a 60 s entry the payer passes over cannot stand in for a one-year entry it
 * signs, and both count toward MAX_DISTINCT_OFFERS.
 */
function distinctOffers(accepts) {
  if (!Array.isArray(accepts)) return [];
  const seen = new Set();
  const out = [];
  for (const e of accepts) {
    if (e === null || typeof e !== "object" || Array.isArray(e)) continue;
    const f = resolveRequirementFields(e);
    const key = JSON.stringify([
      f.payTo ?? String(e.payTo ?? e.pay_to ?? ""),
      f.amount ?? String(e.amount ?? e.maxAmountRequired ?? ""),
      String(e.asset ?? ""),
      keyPart(e.network),
      f.conflict ?? "",
      keyPart(e.scheme),
      keyPart(e.maxTimeoutSeconds),
      keyPart(e.extra),
    ]);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

/**
 * Optional operator one-liner when OpenClaw has no HTTP hook:
 * `globalThis.fetch = installTwzrdFetchWrap(opts)` — still not a silent monkeypatch
 * of the gateway; the operator assigns it.
 */
export function installTwzrdFetchWrap(opts = {}) {
  const inner = (opts.innerFetch ?? globalThis.fetch).bind(globalThis);
  return wrapFetchWithTwzrdPreflight(inner, opts);
}
