import { useRef, type DragEvent, type ChangeEvent } from "react";

interface UploadDropzoneProps {
  selectedFile: File | null;
  disabled?: boolean;
  validationMessage?: string;
  onFileSelected: (file: File | null) => void;
}

export function UploadDropzone({
  selectedFile,
  disabled = false,
  validationMessage,
  onFileSelected
}: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const describedBy = validationMessage ? "pdf-upload-limits upload-validation-error" : "pdf-upload-limits";

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    onFileSelected(event.dataTransfer.files[0] ?? null);
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    onFileSelected(event.target.files?.[0] ?? null);
    event.target.value = "";
  };

  return (
    <div className="upload-field">
    <div
      className="upload-dropzone"
      onDragOver={(event) => event.preventDefault()}
      onDrop={disabled ? undefined : handleDrop}
      onClick={disabled ? undefined : () => inputRef.current?.click()}
      role="button"
      tabIndex={0}
      aria-disabled={disabled}
      aria-label="Select a PDF resume, maximum 5 MB"
      aria-describedby={describedBy}
      aria-invalid={Boolean(validationMessage)}
      onKeyDown={(event) => {
        if (disabled) {
          return;
        }
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          inputRef.current?.click();
        }
      }}
    >
      <input
        ref={inputRef}
        className="file-input"
        type="file"
        accept="application/pdf,.pdf"
        disabled={disabled}
        onClick={(event) => event.stopPropagation()}
        onChange={handleChange}
      />
      <span className="upload-icon" aria-hidden="true">PDF</span>
      {selectedFile ? (
        <div className="selected-file">
          <strong>{selectedFile.name}</strong>
          <span>Selected file</span>
        </div>
      ) : (
        <div>
          <strong>Drag and drop a PDF here</strong>
          <span>or choose a file from your device</span>
        </div>
      )}
    </div>
    {validationMessage && (
      <p className="upload-validation-error feedback-error" id="upload-validation-error" role="alert">
        {validationMessage}
      </p>
    )}
    </div>
  );
}
