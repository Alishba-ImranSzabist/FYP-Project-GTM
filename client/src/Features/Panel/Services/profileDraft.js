const keyFor = (user) => `gtm:profile:draft:${user.role}:${user.id || user._id}`;

export function changedFields(baseline, values) {
  return Object.fromEntries(Object.entries(values).filter(([key, value]) =>
    JSON.stringify(value) !== JSON.stringify(baseline[key])));
}

export function readProfileDraft(user, baseline, avatar) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(keyFor(user)) || "null");
    const values = { ...baseline };
    for (const [name, original] of Object.entries(baseline)) {
      const value = saved?.values?.[name];
      const valid = Array.isArray(original)
        ? Array.isArray(value) && value.every((item) => typeof item === "string")
        : typeof original === typeof value;
      if (valid) values[name] = value;
    }
    const draftAvatar = saved?.avatar;
    return { values, avatar: draftAvatar === null || (typeof draftAvatar === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(draftAvatar)) ? draftAvatar : avatar };
  } catch {
    return { values: baseline, avatar };
  }
}

export function saveProfileDraft(user, baseline, values, originalAvatar, avatar) {
  const updates = changedFields(baseline, values);
  try {
    if (!Object.keys(updates).length && avatar === originalAvatar) sessionStorage.removeItem(keyFor(user));
    else sessionStorage.setItem(keyFor(user), JSON.stringify({ values: updates, ...(avatar !== originalAvatar && { avatar }) }));
  } catch { /* local drafts are optional */ }
}

export function clearProfileDraft(user) {
  try { sessionStorage.removeItem(keyFor(user)); } catch { /* local drafts are optional */ }
}
