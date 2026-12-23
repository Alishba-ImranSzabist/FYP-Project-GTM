import { useEffect, useRef, useState } from "react";
import { Building2, CheckCircle2, Mail, User } from "lucide-react";
import Button from "../../../Shared_Components/Button";
import FormField from "../../../Shared_Components/FormField";
import FormAlert from "../../Auth/components/FormAlert";
import useAuth from "../../Auth/Hooks/useAuth";
import useAuthForm from "../../Auth/Hooks/useAuthForm";
import { ROLE_PROFILE_CONFIG } from "../roleProfile";
import { profileService } from "../Services/profile.service";
import RoleProfileForm from "./RoleProfileForm";
import { fullNameValidationMessage, companyNameValidationMessage } from "../../Auth/Services/authValidation";
import { changedFields, clearProfileDraft, readProfileDraft, saveProfileDraft } from "../Services/profileDraft";

/** Max edge of the uploaded photo — the canvas resize keeps the data URL small. */
const MAX_EDGE = 400;

async function resizeToDataUrl(file) {
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error("That image could not be read. Try another file."));
      img.src = src;
    });
    if (!img.width || !img.height || img.width * img.height > 40_000_000) throw new Error("Choose an image smaller than 40 megapixels.");
    const scale = Math.min(1, MAX_EDGE / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not prepare the image. Try another file.");
    context.drawImage(img, 0, 0, w, h);
    const result = canvas.toDataURL("image/jpeg", 0.82);
    if (!result.startsWith("data:image/jpeg;base64,") || result.length > 600_000) throw new Error("Could not prepare the image. Try a smaller photo.");
    return result;
  } finally { URL.revokeObjectURL(src); }
}

const accountValues = (user) => ({ fullName: user.fullName || "", companyName: user.companyName || "" });

function profileErrors(error) {
  const fieldErrors = Object.fromEntries(Object.entries(error.fieldErrors || {}).map(([field, message]) => [field.split(".")[0], message]));
  return Object.assign(new Error(error.message), { fieldErrors });
}

/**
 * One unified edit form for the whole profile: account section (photo, name,
 * company, email) followed by the role-specific sections (business or service
 * provider — admin sees only the account part). A single Save updates the
 * account (PATCH /users/me) and the role profile (POST /profiles/me, idempotent).
 */
export default function ProfileEditCard({
  initialProfile = null,
  heading = "Edit profile",
  submitLabel = "Save profile",
  onCancel,
  onSaved,
}) {
  const { user, updateUser } = useAuth();
  const config = ROLE_PROFILE_CONFIG[user?.role];
  const fileRef = useRef(null);
  const photoRequest = useRef(0);
  const initialAvatar = user?.avatar ?? null;
  const baseline = { ...accountValues(user), ...(config ? config.fromProfile(initialProfile, { user }) : {}) };
  const [draft] = useState(() => readProfileDraft(user, baseline, initialAvatar));
  const [avatar, setAvatar] = useState(draft.avatar);
  const [photoError, setPhotoError] = useState("");
  const [photoLoading, setPhotoLoading] = useState(false);
  const [saved, setSaved] = useState(false);

  const initials = (user?.fullName || "U")
    .split(" ")
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  const form = useAuthForm({
    initialValues: draft.values,
    validateOnBlur: true,
    validate: (v) => {
      const e = {};
      const nameError = fullNameValidationMessage(v.fullName);
      if (nameError) e.fullName = nameError;
      if (config || v.companyName.trim()) {
        const companyError = companyNameValidationMessage(v.companyName);
        if (companyError) e.companyName = companyError;
      }
      if (config) Object.assign(e, config.validate(v));
      if (photoLoading) e.photo = "Wait for the photo to finish processing.";
      return e;
    },
    onSubmit: async (v) => {
      setSaved(false);
      const accountPayload = changedFields({ fullName: user.fullName, companyName: user.companyName || null, avatar: initialAvatar }, {
        fullName: v.fullName.trim(), companyName: v.companyName.trim() || null, avatar,
      });
      let savedAccount = user;
      let accountSaved = false;
      if (Object.keys(accountPayload).length) {
        try {
          const data = await profileService.updateProfile(accountPayload);
          savedAccount = data.user;
          updateUser(savedAccount);
          accountSaved = true;
        } catch (error) { throw profileErrors(error); }
      }
      let profile = initialProfile;
      if (config) {
        const payload = config.toPayload(v);
        try {
          if (!initialProfile) profile = (await profileService.saveRoleProfile(payload)).profile;
          else {
            const previous = config.toPayload(config.fromProfile(initialProfile, { user }));
            const changes = changedFields(previous, payload);
            if (Object.keys(changes).length) profile = (await profileService.updateRoleProfile(changes)).profile;
          }
        } catch (error) {
          const failure = profileErrors(error);
          if (accountSaved) failure.message = `Account details were saved. Could not save the ${config.roleLabel.toLowerCase()} profile: ${failure.message} Please retry.`;
          throw failure;
        }
      }
      clearProfileDraft(user);
      form.reset({ ...accountValues(savedAccount), ...(config ? config.fromProfile(profile, { user: savedAccount }) : {}) });
      setSaved(true);
      onSaved?.(profile);
    },
  });

  useEffect(() => {
    saveProfileDraft(user, baseline, form.values, initialAvatar, avatar);
  }, [user, initialProfile, config, form.values, avatar]);

  useEffect(() => () => { photoRequest.current += 1; }, []);

  const clearSaved = (e) => {
    setSaved(false);
    form.handleChange(e);
  };
  const formProps = { ...form, handleChange: clearSaved, setValue: (name, value) => { setSaved(false); form.setValue(name, value); } };

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow picking the same file again
    if (!file) return;
    const request = ++photoRequest.current;
    setPhotoLoading(false);
    setSaved(false);
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setPhotoError("Please choose a JPG, PNG or WebP image.");
      return;
    }
    if (!file.size || file.size > 5 * 1024 * 1024) {
      setPhotoError("Choose a non-empty image up to 5 MB.");
      return;
    }
    setPhotoError("");
    setPhotoLoading(true);
    try {
      const result = await resizeToDataUrl(file);
      if (request === photoRequest.current) setAvatar(result);
    } catch (error) {
      if (request === photoRequest.current) setPhotoError(error.message || "That image could not be read. Try another file.");
    } finally {
      if (request === photoRequest.current) setPhotoLoading(false);
    }
  };

  return (
    <section className="prof__card">
      <div className="prof__card-head">
        <div className="prof__card-head-text">
          <h2 className="prof__card-title">{heading}</h2>
          <p className="prof__card-intro">
            {config
              ? "Update your account details and everything below — one save updates your whole profile."
              : "Update your name, company and photo."}
          </p>
        </div>
      </div>

      <FormAlert message={form.formError} />
      {saved && !form.formError && (
        <p className="prof__ok" role="status">
          <CheckCircle2 size={16} aria-hidden="true" /> Profile saved — changes are stored in your
          account and will still be here after you log back in.
        </p>
      )}

      <form className="prof__form" onSubmit={form.handleSubmit} noValidate>
        <fieldset className="rpf__section" disabled={form.submitting}>
          <legend className="rpf__legend">Your account</legend>
          <p className="rpf__hint">Your name, company and photo appear across the workspace.</p>
          <div className="rpf__grid">
            <div className="rpf__cell rpf__cell--full">
              <div className="prof__photo">
                <span className="prof__avatar">
                  {avatar ? <img src={avatar} alt="Your profile" /> : initials}
                </span>
                <div className="prof__photo-actions">
                  <button
                    type="button"
                    className="prof__link"
                    onClick={() => fileRef.current?.click()}
                  >
                    Upload new photo
                  </button>
                  {avatar && (
                    <button
                      type="button"
                      className="prof__link prof__link--muted"
                      onClick={() => {
                        photoRequest.current += 1;
                        setPhotoLoading(false);
                        setPhotoError("");
                        setAvatar(null);
                        setSaved(false);
                      }}
                    >
                      Remove
                    </button>
                  )}
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    hidden
                    onChange={onFile}
                  />
                  <small>JPG, PNG or WebP · resized to {MAX_EDGE}px automatically.</small>
                  {photoLoading && <small role="status">Preparing photo...</small>}
                  {(photoError || (photoLoading && form.errors.photo)) && <small className="prof__error" role="alert">{photoError || form.errors.photo}</small>}
                </div>
              </div>
            </div>
            <div className="rpf__cell">
              <FormField
                label="Full name"
                name="fullName"
                icon={User}
                autoComplete="name"
                value={form.values.fullName}
                onChange={clearSaved}
                onBlur={form.handleBlur}
                error={form.errors.fullName}
                disabled={form.submitting}
              />
            </div>
            <div className="rpf__cell">
              <FormField
                label="Company name"
                name="companyName"
                icon={Building2}
                autoComplete="organization"
                placeholder="Northstar Growth"
                value={form.values.companyName}
                onChange={clearSaved}
                onBlur={form.handleBlur}
                error={form.errors.companyName}
                disabled={form.submitting}
              />
            </div>
            <div className="rpf__cell rpf__cell--full">
              <FormField
                label="Work email"
                name="email"
                type="email"
                icon={Mail}
                value={user?.email || ""}
                readOnly
                hint="Contact support to change your login email."
              />
            </div>
          </div>
        </fieldset>

        {config && <RoleProfileForm config={config} form={formProps} />}

        <div className="prof__actions">
          <Button type="submit" variant="primary" arrow loading={form.submitting} disabled={photoLoading}>
            {submitLabel}
          </Button>
          {onCancel && (
            <button
              type="button"
              className="prof__cancel"
              onClick={() => { clearProfileDraft(user); onCancel(); }}
              disabled={form.submitting}
            >
              Cancel
            </button>
          )}
        </div>
      </form>
    </section>
  );
}

