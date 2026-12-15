import RecommendationPicker from "./RecommendationPicker";

export default function GeminiModelSelect({ models, value, onChange, disabled }) {
  return (
    <div className="air-gemini-picker">
      <RecommendationPicker
        label="AI model"
        insetScrollbar
        options={[{ value: "auto", label: "Automatic (try enabled models in order)" }, ...models.map((model) => ({ value: model.id, label: model.label || model.id }))]}
        value={value}
        onChange={onChange}
        disabled={disabled}
      />
    </div>
  );
}
