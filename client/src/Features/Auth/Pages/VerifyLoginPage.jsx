import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import AuthLayout from "../components/AuthLayout";
import FormAlert from "../components/FormAlert";
import Button from "../../../Shared_Components/Button";
import OtpInput from "../../../Shared_Components/OtpInput";
import { ROUTES } from "../../../constants/routes";
import useAuth from "../Hooks/useAuth";
import { authService } from "../Services/auth.service";
import { readReturnTo, takeReturnTo } from "../Services/authFlowSession";

export default function VerifyLoginPage() {
  const { user, loading, verifyLogin } = useAuth();
  const navigate = useNavigate();
  const returnTarget = useRef(null);
  const [status, setStatus] = useState(null);
  const [code, setCode] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [checking, setChecking] = useState(true);
  const [expired, setExpired] = useState(false);
  const [deadline, setDeadline] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [retry, setRetry] = useState(0);

  const applyStatus = useCallback((next) => {
    setStatus(next);
    setNow(Date.now());
    setDeadline(Date.now() + Number(next.resendAfterSeconds || 0) * 1000);
    setExpired(false);
  }, []);

  useEffect(() => {
    let active = true;
    let timer;
    async function check() {
      setChecking(true);
      try {
        const next = await authService.loginVerificationStatus();
        if (!active) return;
        applyStatus(next);
        setFormError("");
      } catch (error) {
        if (!active) return;
        setFormError(error.message || "Could not check the login code.");
        if (error.status === 401) setExpired(true);
        else timer = window.setTimeout(check, 3000);
      } finally {
        if (active) setChecking(false);
      }
    }
    if (!user && !loading) check();
    return () => { active = false; window.clearTimeout(timer); };
  }, [user, loading, retry, applyStatus]);

  const cooldown = Math.max(0, Math.ceil((deadline - now) / 1000));
  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown > 0]);

  async function handleVerify(event) {
    event.preventDefault();
    if (submitting || resending || checking || expired || !status?.email) return;
    if (!/^\d{6}$/.test(code)) {
      setFormError("Enter the 6-digit code from your email.");
      return;
    }
    setSubmitting(true);
    setFormError("");
    try {
      returnTarget.current = readReturnTo();
      const loggedIn = await verifyLogin({ email: status.email, code });
      if (loggedIn.isEmailVerified) takeReturnTo();
      navigate(loggedIn.isEmailVerified ? returnTarget.current : ROUTES.verifyEmail, { replace: true });
    } catch (error) {
      setFormError(error.message || "Could not verify the code.");
      if (error.status === 401) setExpired(true);
      if (error.status === 429) {
        try { applyStatus(await authService.loginVerificationStatus()); } catch { /* preserve the error */ }
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResend() {
    if (cooldown || submitting || resending || checking || expired || !status?.email) return;
    setResending(true);
    setFormError("");
    setNotice("");
    try {
      applyStatus(await authService.resendLoginCode({ email: status.email }));
      setCode("");
      setNotice("A new code was sent. Check your inbox.");
    } catch (error) {
      setFormError(error.message || "Could not resend the code.");
      if (error.status === 401) setExpired(true);
      else try { applyStatus(await authService.loginVerificationStatus()); } catch { /* preserve the error */ }
    } finally {
      setResending(false);
    }
  }

  if (user) return <Navigate to={user.isEmailVerified ? returnTarget.current || readReturnTo() : ROUTES.verifyEmail} replace />;

  return (
    <AuthLayout backTo={ROUTES.login} backLabel="Back to log in">
      <form className="auth-form" onSubmit={handleVerify} noValidate>
        <header className="auth-form__head">
          <span className="auth-form__eyebrow">Security check</span>
          <h1>Confirm it&rsquo;s you</h1>
          <p>{status?.email ? <>Enter the 6-digit security code sent to <strong>{status.email}</strong>.</>
            : "Checking your pending login."}</p>
        </header>
        <FormAlert message={formError} />
        <FormAlert message={notice} tone="success" />
        {expired ? <Button to={ROUTES.login} fullWidth>Log in again</Button> : <>
          {status ? <>
            {!status.hasActiveCode && !notice && <p className="auth-form__hint-text">Request a new code to continue.</p>}
            <OtpInput value={code} onChange={(value) => { setCode(value); setFormError(""); }} autoFocus />
            <Button type="submit" size="lg" fullWidth arrow loading={submitting} disabled={checking || resending}>Confirm &amp; log in</Button>
            <div className="auth-form__row">
              <span className="auth-form__hint-text">Check spam, or resend below.</span>
              <button type="button" className="link" onClick={handleResend} disabled={cooldown > 0 || checking || resending || submitting}>
                {resending ? "Sending..." : cooldown > 0 ? `Resend in ${cooldown}s` : "Resend code"}
              </button>
            </div>
          </> : <Button type="button" fullWidth loading={checking} onClick={() => setRetry((value) => value + 1)}>Retry check</Button>}
        </>}
        <p className="auth-form__switch">Not you? <Link to={ROUTES.login}>Log in with another account</Link></p>
      </form>
    </AuthLayout>
  );
}
