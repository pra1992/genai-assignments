import { create } from "zustand";
import type {
  ResumeIngestionError,
  ResumeIngestionSuccess
} from "../types/ingestion.types";

import {
  loadIngestedFingerprints,
  saveIngestedFingerprints
} from "../services/fileFingerprint";

interface IngestionState {
  ingestedFingerprints: string[];
  markIngested: (fingerprint: string) => void;
  selectedFile: File | null;
  isUploading: boolean;
  uploadProgress: number;
  successResult: ResumeIngestionSuccess | null;
  error: ResumeIngestionError | null;
  setSelectedFile: (file: File | null) => void;
  startUpload: () => void;
  setUploadProgress: (progress: number) => void;
  setUploadSuccess: (result: ResumeIngestionSuccess) => void;
  setUploadError: (error: ResumeIngestionError) => void;
  resetIngestion: () => void;
}

export const useIngestionStore = create<IngestionState>((set, get) => ({
  ingestedFingerprints: loadIngestedFingerprints(),
  markIngested: (fingerprint) => {
    const next = Array.from(new Set([...get().ingestedFingerprints, fingerprint]));
    saveIngestedFingerprints(next);
    set({ ingestedFingerprints: next });
  },
  selectedFile: null,
  isUploading: false,
  uploadProgress: 0,
  successResult: null,
  error: null,
  setSelectedFile: (file) =>
    set({
      selectedFile: file,
      isUploading: false,
      uploadProgress: 0,
      successResult: null,
      error: null
    }),
  startUpload: () =>
    set({
      isUploading: true,
      uploadProgress: 0,
      successResult: null,
      error: null
    }),
  setUploadProgress: (progress) =>
    set({
      uploadProgress: Math.max(0, Math.min(100, progress))
    }),
  setUploadSuccess: (result) =>
    set({
      isUploading: false,
      uploadProgress: 100,
      successResult: result,
      error: null
    }),
  setUploadError: (error) =>
    set({
      isUploading: false,
      uploadProgress: 0,
      successResult: null,
      error
    }),
  resetIngestion: () =>
    set({
      selectedFile: null,
      isUploading: false,
      uploadProgress: 0,
      successResult: null,
      error: null
    })
}));
