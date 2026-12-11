import assert from "node:assert/strict";
import tls from "node:tls";
import { test } from "node:test";
import { HYBRID_TLS_GROUPS } from "../tls-groups.js";

test("loading the plugin groups offers the hybrid first and keeps classical groups", () => {
  assert.equal(HYBRID_TLS_GROUPS, "?X25519MLKEM768:X25519:P-256");
  assert.equal(tls.DEFAULT_ECDH_CURVE, HYBRID_TLS_GROUPS);
});
