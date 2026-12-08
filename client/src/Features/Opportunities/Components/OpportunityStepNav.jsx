import { Check } from "lucide-react";

const STEPS = [
  ["history", "Saved history"],
  ["setup", "Choose service"],
  ["scanning", "Discover"],
  ["results", "Opportunities"],
];

export default function OpportunityStepNav({ stage, onStep, hasRun = false }) {
  const activeIndex = STEPS.findIndex(([key]) => key === stage);
  return (
    <nav className="opp-steps" aria-label="Discovery steps">
      {STEPS.map(([key, label], index) => (
        <div key={key} className="opp-step-wrap">
          <button type="button" className={`opp-step ${index <= activeIndex ? "is-active" : ""} ${key === stage ? "is-current" : ""}`}
            aria-current={key === stage ? "step" : undefined} disabled={index > 1 && !hasRun} onClick={() => onStep(key)}>
            <span>{index < activeIndex ? <Check size={14} /> : index + 1}</span>
            <strong>{label}</strong>
          </button>
          {index < STEPS.length - 1 && <i />}
        </div>
      ))}
    </nav>
  );
}
