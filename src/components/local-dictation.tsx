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
type DictationCapture = { recognition: LocalRecognition | null; transcript: string };

function abortRecognition(recognition: LocalRecognition | null) {
  if (!recognition) return;
  recognition.onresult = recognition.onerror = recognition.onend = null;
  recognition.abort();
}

export default function LocalDictation({ disabled, onCaptureChange, onTranscript }: {
  disabled: boolean;
  onCaptureChange: (pending: boolean) => void;
  onTranscript: (text: string) => void;
}) {
  const active = useRef<DictationCapture | null>(null);
  const [phase, setPhase] = useState<"idle" | "checking" | "recording">("idle");
  const [message, setMessage] = useState("");

  useEffect(() => () => {
    const capture = active.current;
    active.current = null;
    if (capture) {
      abortRecognition(capture.recognition);
      onCaptureChange(false);
    }
  }, [onCaptureChange]);

  function finish(capture: DictationCapture, nextMessage: string) {
    if (active.current !== capture) return;
    active.current = null;
    setPhase("idle");
    setMessage(nextMessage);
    onCaptureChange(false);
  }

  function cancel() {
    const capture = active.current;
    if (!capture) return;
    finish(capture, "Dictation canceled.");
    abortRecognition(capture.recognition);
  }

  async function start() {
    if (disabled || active.current) return;
    const browser = window as Window & { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
    const Speech = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    const lang = navigator.language || "en-US";
    const unavailable = "On-device dictation is unavailable for this browser or language. Enter the work request in the description field.";
    if (!Speech?.available) { setMessage(unavailable); return; }
    const capture: DictationCapture = { recognition: null, transcript: "" };
    active.current = capture;
    onCaptureChange(true);
    setPhase("checking");
    setMessage("");
    try {
      if (await Speech.available({ langs: [lang], processLocally: true }) !== "available") {
        finish(capture, unavailable);
        return;
      }
      if (active.current !== capture) return;
      const recognition = new Speech();
      if (!("processLocally" in recognition)) {
        finish(capture, unavailable);
        return;
      }
      recognition.processLocally = true;
      recognition.lang = lang;
      recognition.onresult = event => {
        if (active.current === capture) capture.transcript = Array.from(event.results, result => result[0]?.transcript ?? "").join(" ").trim();
      };
      recognition.onerror = () => finish(capture, "Dictation could not finish. Check microphone permissions or enter the description.");
      recognition.onend = () => {
        if (active.current !== capture) return;
        if (capture.transcript) {
          onTranscript(capture.transcript);
          finish(capture, "Review the transcription and select equipment and priority before creating the request.");
        } else {
          finish(capture, "No speech was transcribed. Try again or enter a description.");
        }
      };
      capture.recognition = recognition;
      recognition.start();
      if (active.current === capture) {
        setPhase("recording");
        setMessage("Listening on this device.");
      }
    } catch {
      finish(capture, "Dictation could not start. Check microphone permissions or enter the description.");
    }
  }

  return <div className="space-y-1">
    <div className="flex flex-wrap gap-2">
      {phase === "recording" ?
        <button type="button" className="rounded border border-teal-800 px-2 py-1 text-sm text-teal-900" onClick={() => active.current?.recognition?.stop()}>Stop dictation</button> :
        <button type="button" className="rounded border border-teal-800 px-2 py-1 text-sm text-teal-900"
          disabled={disabled || phase === "checking"} onClick={() => void start()}>{phase === "checking" ? "Checking on-device dictation…" : "Dictate description"}</button>}
      {phase !== "idle" && <button type="button" className="rounded border border-slate-400 px-2 py-1 text-sm text-slate-700" onClick={cancel}>Cancel dictation</button>}
    </div>
    {message && <p role="status" className="text-sm text-slate-700">{message}</p>}
  </div>;
}
