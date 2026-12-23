import { ROUTES } from "../../../constants/routes.js";

function read(key) {
  try { return sessionStorage.getItem(`gtm:auth:${key}`) || ""; } catch { return ""; }
}

function write(key, value) {
  try {
    if (value) sessionStorage.setItem(`gtm:auth:${key}`, value);
    else sessionStorage.removeItem(`gtm:auth:${key}`);
  } catch { /* browser storage is optional */ }
}

export const readEmailDraft = (flow) => read(`${flow}:email`);
export const saveEmailDraft = (flow, email) => write(`${flow}:email`, email);

export function readCorrectionDraft(user) {
  try {
    const draft = JSON.parse(read("email-correction"));
    if (draft?.id === user.id && draft.originalEmail === user.email && typeof draft.email === "string") return draft.email;
  } catch { /* malformed or absent draft */ }
  return user.email;
}

export const saveCorrectionDraft = (user, email) => write("email-correction", JSON.stringify({ id: user.id, originalEmail: user.email, email }));
export const clearCorrectionDraft = () => write("email-correction", "");

export function rememberReturnTo(location) {
  if (!location) return;
  const path = `${location.pathname || ""}${location.search || ""}${location.hash || ""}`;
  if (path.startsWith("/") && !path.startsWith("//") && !path.includes("\\")) write("return-to", path);
}

export function readReturnTo() {
  const path = read("return-to");
  return path.startsWith("/") && !path.startsWith("//") && !path.includes("\\") ? path : ROUTES.dashboard;
}

export function takeReturnTo() {
  const path = readReturnTo();
  write("return-to", "");
  return path;
}

export function clearAuthFlowDrafts() {
  for (const flow of ["login", "forgot", "reset"]) saveEmailDraft(flow, "");
  write("return-to", "");
  clearCorrectionDraft();
}
