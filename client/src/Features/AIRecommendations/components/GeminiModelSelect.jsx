import RecommendationPicker from "./RecommendationPicker";

export default function GeminiModelSelect({ models, value, onChange, disabled }) {
  return (
    <div className="air-gemini-picker">
      <RecommendationPicker
        label="Gemini model"
        options={[{ value: "auto", label: "Automatic" }, ...models.map((id) => ({ value: id, label: id }))]}
        value={value}
        onChange={onChange}
        disabled={disabled}
      />
    </div>
  );
}
