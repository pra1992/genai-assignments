interface UploadResultProps {
  fileName?: string;
  onUploadAnother: () => void;
}

const RESULT_ITEMS = [
  "Resume uploaded successfully",
  "Embedding generated successfully",
  "MongoDB ingestion completed",
  "Vector search ready"
];

export function UploadResult({ fileName, onUploadAnother }: UploadResultProps) {
  return (
    <section className="upload-result feedback-success" role="status" aria-labelledby="ingestion-result-heading">
      <h2 id="ingestion-result-heading">Resume ingestion completed</h2>
      {fileName && <p className="result-file">{fileName}</p>}
      <ul className="result-list">
        {RESULT_ITEMS.map((item) => (
          <li key={item}>
            <span aria-hidden="true">✓</span> {item}
          </li>
        ))}
      </ul>
      <button className="upload-button" type="button" onClick={onUploadAnother}>
        Upload Another Resume
      </button>
    </section>
  );
}
