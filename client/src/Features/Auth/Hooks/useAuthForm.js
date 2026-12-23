import { useRef, useState } from "react";

/**
 * Tiny form helper: values, per-field errors, a server error and a submitting flag.
 * `validate(values)` must return an object of { field: "message" } (empty = valid).
 * `onSubmit(values)` may throw an ApiError, its message / fieldErrors are shown in the form.
 */
export default function useAuthForm({ initialValues, validate, onSubmit, validateOnBlur = false }) {
  const [values, setValues] = useState(initialValues);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const setValue = (name, value) => {
    const nextValues = { ...values, [name]: value };
    setValues((v) => ({ ...v, [name]: value }));
    setErrors((e) => {
      if (!e[name]) return e;
      const message = validateOnBlur && validate ? validate(nextValues)[name] : undefined;
      return { ...e, [name]: message };
    });
    setFormError("");
  };

  const handleChange = (e) => {
    const { name, type, checked, value } = e.target;
    setValue(name, type === "checkbox" ? checked : value);
  };

  const handleBlur = (e) => {
    if (!validateOnBlur || !validate) return;
    const { name } = e.target;
    setErrors((previous) => ({ ...previous, [name]: validate(values)[name] }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submittingRef.current) return;
    const found = validate ? validate(values) : {};
    setErrors(found);
    if (Object.keys(found).length) {
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setFormError("");
    try {
      await onSubmit(values);
    } catch (err) {
      if (err.fieldErrors && Object.keys(err.fieldErrors).length) setErrors(err.fieldErrors);
      setFormError(err.message || "Something went wrong.");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  /** Replace all values (e.g. after async data loads) and clear messages. */
  const reset = (nextValues) => {
    setValues(nextValues);
    setErrors({});
    setFormError("");
    setSubmitting(false);
  };

  return { values, errors, formError, submitting, setValue, handleChange, handleBlur, handleSubmit, reset };
}
