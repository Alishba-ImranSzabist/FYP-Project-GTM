/** HTTP calls for the logged-in user's profile (PATCH /users/me). */
const API_URL = import.meta.env.VITE_API_URL || "/api";

export class ApiError extends Error {
  constructor(message, { status, fieldErrors } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fieldErrors = fieldErrors || {};
  }
}

async function request(path, { method = "GET", body } = {}) {
  let res;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      credentials: "include", // sends / receives the httpOnly auth cookie
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    if (error.name === "TimeoutError") throw new ApiError("The profile request timed out. Please try again.");
    throw new ApiError("Cannot reach the server. Please check your connection and try again.");
  }

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(json.message || "Something went wrong.", {
      status: res.status,
      fieldErrors: json.errors,
    });
  }
  if (json.success !== true || !json.data || typeof json.data !== "object") {
    throw new ApiError("The server returned an invalid profile response. Please try again.");
  }
  return json.data;
}

async function requestProfile(options) {
  const data = await request("/profiles/me", options);
  if (!Object.hasOwn(data, "profile") || (data.profile === null ? Boolean(options?.method) : !data.profile?._id || !data.profile?.userId)) {
    throw new ApiError("The server returned an invalid profile response. Please try again.");
  }
  return data;
}

export const profileService = {
  async updateProfile(payload) {
    const data = await request("/users/me", { method: "PATCH", body: payload });
    if (!data.user?.id) throw new ApiError("The server returned an invalid account response. Please try again.");
    return data;
  },

  // Role-specific profile: GET /profiles/me returns { role, profile } (profile is
  // null until created); POST is an idempotent create-or-update save.
  getRoleProfile: () => requestProfile(),
  saveRoleProfile: (payload) => requestProfile({ method: "POST", body: payload }),
  updateRoleProfile: (payload) => requestProfile({ method: "PATCH", body: payload }),
};
