import { create } from "zustand";

export interface Bubble {
  id: string;
  role: "user" | "assistant";
  text: string;
  /** An assistant bubble that is still being streamed. */
  streaming?: boolean;
  error?: boolean;
}

export const MAX_BUBBLES = 50; // F-12: the last 50

interface ChatState {
  bubbles: Bubble[];
  /** Waiting for the answer (the wave shows `thinking`). */
  busy: boolean;
  /** Current assistant line for the subtitle (F-13). */
  subtitle: string;
  /** Efi's finished answers in this session: the memory hint waits for the first one (design §2a). */
  turns: number;
  setHistory: (b: Bubble[]) => void;
  addUser: (text: string) => string;
  startAssistant: () => string;
  /** `subtitle` false: the speech player shows it when the sentence starts sounding. */
  appendAssistant: (id: string, sentence: string, subtitle?: boolean) => void;
  setSubtitle: (text: string) => void;
  finishAssistant: (id: string) => void;
  addError: (text: string) => void;
  setBusy: (v: boolean) => void;
  clear: () => void;
}

let seq = 0;
const nextId = () => `local-${++seq}`;
const trim = (b: Bubble[]) => b.slice(-MAX_BUBBLES);

export const useChat = create<ChatState>((set) => ({
  bubbles: [],
  busy: false,
  subtitle: "",
  turns: 0,
  setHistory: (bubbles) => set({ bubbles: trim(bubbles) }),
  addUser: (text) => {
    const id = nextId();
    set((s) => ({ bubbles: trim([...s.bubbles, { id, role: "user", text }]), subtitle: "" }));
    return id;
  },
  startAssistant: () => {
    const id = nextId();
    set((s) => ({ bubbles: trim([...s.bubbles, { id, role: "assistant", text: "", streaming: true }]) }));
    return id;
  },
  appendAssistant: (id, sentence, subtitle = true) =>
    set((s) => ({
      bubbles: s.bubbles.map((b) => (b.id === id ? { ...b, text: b.text ? `${b.text} ${sentence}` : sentence } : b)),
      subtitle: subtitle ? sentence : s.subtitle,
    })),
  setSubtitle: (subtitle) => set({ subtitle }),
  finishAssistant: (id) =>
    set((s) => ({
      bubbles: s.bubbles.flatMap((b) => (b.id !== id ? [b] : b.text ? [{ ...b, streaming: false }] : [])),
      turns: s.turns + 1,
    })),
  addError: (text) =>
    set((s) => ({ bubbles: trim([...s.bubbles, { id: nextId(), role: "assistant", text, error: true }]), subtitle: text })),
  setBusy: (busy) => set({ busy }),
  clear: () => set({ bubbles: [], subtitle: "", busy: false }),
}));
