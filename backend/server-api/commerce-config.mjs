// One public switch controls every new online checkout entry point. It is
// intentionally off by default so a deployment can keep account, redemption,
// and report functions available without exposing prices or payment buttons.
export const publicPaymentsEnabled = env => env.PAYMENTS_ENABLED === 'true';
