/** The module's assert messages, by the check that raises each. */
export const REASON = {
  identityKey: 'JubjubSchnorr: identity public key',
  smallOrderKey: 'JubjubSchnorr: small-order public key',
  nonCanonicalKey: 'JubjubSchnorr: non-canonical public key',
  identityNonce: 'JubjubSchnorr: identity nonce point',
  nonCanonicalNonce: 'JubjubSchnorr: non-canonical nonce point',
  challenge: 'JubjubSchnorr: challenge not below subgroup order',
  nonCanonicalS: 'JubjubSchnorr: non-canonical s',
  invalid: 'JubjubSchnorr: invalid signature',
} as const;

/**
 * The dry runtime's trap on a point outside the prime-order subgroup. Dry only:
 * live reports a runtime fault as `Error executing circuit`.
 */
export const CURVE_GADGET_TRAP = /^unreachable$/m;

/** The dry runtime's fault on a point it cannot decode. Dry only, as above. */
export const POINT_DECODE_FAULT =
  /failed to decode for built-in type EmbeddedGroupAffine/;
