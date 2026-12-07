import "server-only";

const operatorName = process.env.LEGAL_OPERATOR_NAME?.trim();
const contactEmail = process.env.LEGAL_CONTACT_EMAIL?.trim();
const operatorAddress = process.env.LEGAL_OPERATOR_ADDRESS?.trim();

/** Legal identity shown on the public Terms and Privacy pages. */
export const legal = {
  operatorName: operatorName || "[Legal operator name]",
  contactEmail: contactEmail || "[Legal contact email]",
  operatorAddress: operatorAddress || "[Legal operator address]",
  configured: Boolean(operatorName && contactEmail && operatorAddress),
};
