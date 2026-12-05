"use client";

import { useEffect, useRef, useState } from "react";

type LocalRecognition = {
  lang: string;
  processLocally: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};
type RecognitionConstructor = {
  new(): LocalRecognition;
  available?: (options: { langs: string[]; processLocally: true }) => Promise<string>;
};

export default function LocalDictation({ disabled, onTranscript }: { disabled: boolean; onTranscript: (text: string) => void }) {
  const active = useRef<LocalRecognition | null>(null);
  const mounted = useRef(false);
  const [phase, setPhase] = useState<"idle" | "checking" | "recording">("idle");
  const [message, setMessage] = useState("");

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const recognition = active.current;
      if (recognition) {
        recognition.onresult = recognition.onerror = recognition.onend = null;
        recognition.abort();
      }
    };
  }, []);

  async function start() {
    const browser = window as Window & { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
    const Speech = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    const lang = navigator.language || "en-US";
    const unavailable = "On-device dictation is unavailable for this browser or language. Enter the work request in the description field.";
    if (!Speech?.available) { setMessage(unavailable); return; }
    setPhase("checking");
    setMessage("");
    try {
      if (await Speech.available({ langs: [lang], processLocally: true }) !== "available") {
        if (mounted.current) setMessage(unavailable);
        return;
      }
      if (!mounted.current) return;
      const recognition = new Speech();
      if (!("processLocally" in recognition)) {
        setMessage(unavailable);
        return;
      }
      recognition.processLocally = true;
      recognition.lang = lang;
      recognition.onresult = event => {
        const text = Array.from(event.results, result => result[0]?.transcript ?? "").join(" ").trim();
        if (text) {
          onTranscript(text);
          setMessage("Review the transcription and select equipment and priority before creating the request.");
        } else {
          setMessage("No speech was transcribed. Try again or enter a description.");
        }
      };
      recognition.onerror = () => setMessage("Dictation could not finish. Check microphone permissions or enter the description.");
      recognition.onend = () => { active.current = null; setPhase("idle"); };
      active.current = recognition;
      recognition.start();
      setPhase("recording");
      setMessage("Listening on this device.");
    } catch {
      active.current = null;
      if (mounted.current) setMessage("Dictation could not start. Check microphone permissions or enter the description.");
    } finally {
      if (mounted.current && !active.current) setPhase("idle");
    }
  }

  return <div className="space-y-1">
    {phase === "recording" ?
      <button type="button" className="rounded border border-teal-800 px-2 py-1 text-sm text-teal-900" onClick={() => active.current?.stop()}>Stop dictation</button> :
      <button type="button" className="rounded border border-teal-800 px-2 py-1 text-sm text-teal-900"
        disabled={disabled || phase === "checking"} onClick={() => void start()}>{phase === "checking" ? "Checking on-device dictation…" : "Dictate description"}</button>}
    {message && <p role="status" className="text-sm text-slate-700">{message}</p>}
  </div>;
}
