import { useEffect, useState } from "react";
import { profileService } from "../Services/profile.service";

export default function useRoleProfile(userId, enabled) {
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    if (!enabled) {
      setProfile(null);
      setLoading(false);
      setError("");
      return;
    }
    setLoading(true);
    setError("");
    profileService.getRoleProfile()
      .then((data) => { if (active) setProfile(data.profile ?? null); })
      .catch((error) => { if (active) setError(error.message || "Could not load your profile."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [userId, enabled, attempt]);

  return { profile, setProfile, loading, error, retry: () => setAttempt((value) => value + 1) };
}
