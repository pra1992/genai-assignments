import { create } from "zustand";

interface UiState {
  isCandidateModalOpen: boolean;
  setCandidateModalOpen: (open: boolean) => void;
}

export const useUiStore = create<UiState>((set) => ({
  isCandidateModalOpen: false,
  setCandidateModalOpen: (isCandidateModalOpen) => set({ isCandidateModalOpen })
}));
