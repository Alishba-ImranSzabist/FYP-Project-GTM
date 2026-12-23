import useAuth from "../Hooks/useAuth";
import FormAlert from "./FormAlert";
import Button from "../../../Shared_Components/Button";

export default function SessionRecovery() {
  const { sessionError, retrySession } = useAuth();
  return <div className="auth-loading" role="status">
    <div className="auth-form">
      <FormAlert message={sessionError || "Checking your session..."} />
      <Button type="button" onClick={retrySession}>Retry session</Button>
    </div>
  </div>;
}
