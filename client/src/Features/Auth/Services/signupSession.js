import { USER_ROLES } from "../../../constants/routes.js";

const draftKey = (role) => `gtm:signup:draft:${role}`;

export function readSignupDraft(role) {
  let draft;
  try {
    draft = role && JSON.parse(sessionStorage.getItem(draftKey(role)) || "null");
  } catch {
    // The signup form can still work when browser storage is unavailable.
  }
  return {
    fullName: typeof draft?.fullName === "string" ? draft.fullName : "",
    companyName: role !== USER_ROLES.admin && typeof draft?.companyName === "string" ? draft.companyName : "",
    email: typeof draft?.email === "string" ? draft.email : "",
    password: "",
    adminInviteCode: "",
  };
}

export function saveSignupDraft(role, { fullName, companyName, email }) {
  try {
    sessionStorage.setItem(draftKey(role), JSON.stringify({ fullName, companyName, email }));
  } catch {
    // Storage failures must not prevent account creation.
  }
}

export function clearSignupDrafts() {
  try {
    for (const role of Object.values(USER_ROLES)) sessionStorage.removeItem(draftKey(role));
  } catch {
    // Storage may be disabled by the browser.
  }
}
