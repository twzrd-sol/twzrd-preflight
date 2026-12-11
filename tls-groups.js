import tls from "node:tls";

// Offered first on this process's outbound HTTPS, including calls the installed
// gate makes with global fetch. X25519 and P-256 stay. The leading ? drops the
// hybrid name on OpenSSL 3.0 instead of aborting the handshake.
export const HYBRID_TLS_GROUPS = "?X25519MLKEM768:X25519:P-256";

export function preferHybridTlsGroups() {
  tls.DEFAULT_ECDH_CURVE = HYBRID_TLS_GROUPS;
}

preferHybridTlsGroups();
