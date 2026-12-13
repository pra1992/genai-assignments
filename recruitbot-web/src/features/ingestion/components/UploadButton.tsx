interface UploadButtonProps {
  disabled: boolean;
  isUploading?: boolean;
  onClick: () => void;
}

export function UploadButton({ disabled, isUploading = false, onClick }: UploadButtonProps) {
  return (
    <button className="upload-button" type="button" disabled={disabled} onClick={onClick}>
      {isUploading ? "Uploading..." : "Upload Resume"}
    </button>
  );
}
