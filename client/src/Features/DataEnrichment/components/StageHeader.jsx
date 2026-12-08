import { Check } from "lucide-react";

const STAGES = [
  [-1, "Saved history"], [0, "Set up"], [1, "Live progress"], [2, "Enriched leads"],
];

export default function StageHeader({ step, onStep, disabled }) {
  return (
    <div className="de-steps">
      {STAGES.map(([index, name]) => (
        <button
          key={name}
          type="button"
          className={`de-step ${step === index ? "is-active" : ""} ${step > index ? "is-done" : ""}`}
          disabled={disabled?.(index)}
          aria-current={step === index ? "step" : undefined}
          onClick={() => onStep(index)}
        >
          <span>{step > index ? <Check size={13} /> : index + 2}</span>
          {name}
        </button>
      ))}
    </div>
  );
}
