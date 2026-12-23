const keyFor = (owner, role) => `gtm:${role === 'service_provider' ? 'service' : 'business'}-promo:workflow:${owner}`;

export function readBusinessPromoSession(owner, role = 'business') {
  try {
    const session = JSON.parse(localStorage.getItem(keyFor(owner, role)) || '{}');
    if (!session || ![0, 1, 2, 3].includes(session.step)) return {};
    if (session.step === 3 && !session.itemId) return {};
    if (session.step === 2 && !session.itemId && !session.generation?.requestId) return {};
    return session;
  } catch {
    return {};
  }
}

export function writeBusinessPromoSession(owner, session, role = 'business') {
  try {
    localStorage.setItem(keyFor(owner, role), JSON.stringify(session));
  } catch {
    // The current workflow can continue if browser storage is unavailable.
  }
}
