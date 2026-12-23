import { Lock, Mail } from "lucide-react";
import { useEffect, useRef } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import AuthLayout from "../components/AuthLayout";
import FormAlert from "../components/FormAlert";
import Button from "../../../Shared_Components/Button";
import FormField from "../../../Shared_Components/FormField";
import { ROUTES } from "../../../constants/routes";
import useAuth from "../Hooks/useAuth";
import useAuthForm from "../Hooks/useAuthForm";
import { readEmailDraft, readReturnTo, rememberReturnTo, saveEmailDraft, takeReturnTo } from "../Services/authFlowSession";
import { emailValidationMessage } from "../Services/authValidation";

export default function LoginPage() {
  const { login, user, isAuthenticated, loading, sessionError } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const returnTarget = useRef(null);
  useEffect(() => rememberReturnTo(location.state?.from), [location.state]);

  const form = useAuthForm({
    initialValues: () => ({ email: readEmailDraft("login"), password: "", remember: false }),
    validateOnBlur: true,
    validate: ({ email, password }) => {
      const e = {};
      const emailError = emailValidationMessage(email);
      if (emailError) e.email = emailError;
      if (!password) e.password = "Enter your password.";
      else if (password.length > 72) e.password = "Password is too long.";
      return e;
    },
    onSubmit: async ({ email, password, remember }) => {
      returnTarget.current = readReturnTo();
      const result = await login({ email: email.trim(), password, remember });
      saveEmailDraft("login", "");
      if (result.requiresVerification) {
        // Unknown device: password OK, but the server wants an emailed code first.
        navigate(ROUTES.verifyLogin);
        return;
      }
      // Unverified accounts must enter the signup code before the dashboard.
      if (result.user.isEmailVerified) takeReturnTo();
      navigate(result.user.isEmailVerified ? returnTarget.current : ROUTES.verifyEmail, { replace: true });
    },
  });

  useEffect(() => saveEmailDraft("login", form.values.email), [form.values.email]);

  if (!loading && isAuthenticated) return <Navigate to={user?.isEmailVerified ? returnTarget.current || readReturnTo() : ROUTES.verifyEmail} replace />;

  return (
    <AuthLayout>
      <form className="auth-form" onSubmit={form.handleSubmit} noValidate>
        <header className="auth-form__head">
          <span className="auth-form__eyebrow">Secure access</span>
          <h1>Welcome back</h1>
          <p>Continue to your GTM command center.</p>
        </header>

        <FormAlert message={form.formError} />
        <FormAlert message={sessionError} />

        <FormField
          label="Work email"
          name="email"
          type="email"
          icon={Mail}
          placeholder="alex@company.com"
          autoComplete="email"
          value={form.values.email}
          onChange={form.handleChange}
          onBlur={form.handleBlur}
          error={form.errors.email}
        />

        <FormField
          label="Password"
          name="password"
          type="password"
          icon={Lock}
          placeholder="Enter your password"
          autoComplete="current-password"
          value={form.values.password}
          onChange={form.handleChange}
          onBlur={form.handleBlur}
          error={form.errors.password}
        />

        <div className="auth-form__row">
          <label className="check">
            <input
              type="checkbox"
              name="remember"
              checked={form.values.remember}
              onChange={form.handleChange}
            />
            <span>Remember me</span>
          </label>
          <Link to={ROUTES.forgotPassword} className="link">
            Forgot password?
          </Link>
        </div>

        <Button type="submit" size="lg" fullWidth arrow loading={form.submitting} disabled={loading}>
          Log in to workspace
        </Button>

        <p className="auth-form__switch">
          New to GTM? <Link to={ROUTES.signup}>Create an account</Link>
        </p>
      </form>
    </AuthLayout>
  );
}
