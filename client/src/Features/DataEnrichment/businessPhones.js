function phoneKey(number) {
  const digits = number.replace(/\D/g, "").replace(/^00/, "");
  return /^0\d{9,10}$/.test(digits) ? `92${digits.slice(1)}` : digits;
}

export function businessPhones(lead) {
  const contact = lead.apollo;
  const phones = [
    { number: lead.sourcePhone, source: lead.sourcePhoneLabel || "Public business listing", type: "public" },
    { number: contact?.phone, source: contact?.phoneSource || "Apollo", type: "office" },
    { number: contact?.mobile, source: contact?.mobileSource || "FullEnrich", type: "direct", status: contact?.mobileStatus },
    ...(contact?.apolloDirectPhones ?? []).map(({ number, status }) => ({ number, status, source: "Apollo", type: "direct" })),
  ];
  const unique = new Map();
  for (const phone of phones) {
    if (!phone.number) continue;
    const key = phoneKey(phone.number);
    if (key && !unique.has(key)) unique.set(key, { ...phone, key });
  }
  return [...unique.values()];
}
