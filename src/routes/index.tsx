import { createFileRoute } from "@tanstack/react-router";
import {
  Activity,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  AudioLines,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Clock3,
  Flame,
  Headphones,
  History,
  Home,
  Mic,
  MicOff,
  Moon,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Sun,
  Target,
  TrendingUp,
  Volume2,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "SpeakTrack AI — English reading practice" },
      {
        name: "description",
        content:
          "Build English reading fluency with timed practice, live speech feedback, and a personal progress history.",
      },
      { property: "og:title", content: "SpeakTrack AI — English reading practice" },
      {
        property: "og:description",
        content:
          "Build English reading fluency with timed practice, live speech feedback, and a personal progress history.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: SpeakTrackApp,
});

type Screen = "overview" | "practice" | "history" | "challenges";
type WordStatus = "pending" | "correct" | "incorrect";
type RecognitionConstructor = new () => SpeechRecognizer;

interface SpeechResult {
  0?: { transcript: string };
  isFinal: boolean;
}

interface SpeechResultEvent {
  results: ArrayLike<SpeechResult>;
}

interface SpeechErrorEvent {
  error: string;
}

interface SpeechRecognizer {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: SpeechErrorEvent) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

interface SpeechWindow extends Window {
  SpeechRecognition?: RecognitionConstructor;
  webkitSpeechRecognition?: RecognitionConstructor;
}

interface SessionResult {
  id: string;
  date: string;
  passageTitle: string;
  attempted: number;
  correct: number;
  incorrect: number;
  wpm: number;
  accuracy: number;
  seconds: number;
  completion: number;
}

interface SavedPassage {
  id: string;
  title: string;
  text: string;
}

const STARTER_TITLE = "The little steps that add up";
const STARTER_PASSAGE =
  "Every morning, Maya walks to the small garden behind her home. She waters the flowers and watches the sunlight move across the leaves. At first, the garden looked empty. She planted one seed, then another. Weeks passed, and tiny green shoots appeared. Maya learned that steady practice can turn small beginnings into something beautiful.";
const SESSION_KEY = "speaktrack.sessions.v1";
const PASSAGES_KEY = "speaktrack.passages.v1";

function wordsFrom(text: string): string[] {
  return text.match(/[a-z0-9]+(?:['’][a-z0-9]+)*/gi) ?? [];
}

function alignWords(expected: string[], heard: string[]): {
  statuses: WordStatus[];
  correct: number;
  incorrect: number;
  attempted: number;
} {
  const rows = expected.length + 1;
  const columns = heard.length + 1;
  const costs = Array.from({ length: rows }, () => Array<number>(columns).fill(0));

  for (let row = 0; row < rows; row += 1) {
    const firstColumn = costs[row];
    if (firstColumn) firstColumn[0] = row;
  }
  const firstRow = costs[0];
  if (firstRow) {
    for (let column = 0; column < columns; column += 1) firstRow[column] = column;
  }

  for (let row = 1; row < rows; row += 1) {
    for (let column = 1; column < columns; column += 1) {
      const currentRow = costs[row];
      const previousRow = costs[row - 1];
      if (!currentRow || !previousRow) continue;
      const substitutionCost =
        expected[row - 1]?.toLocaleLowerCase() === heard[column - 1]?.toLocaleLowerCase()
          ? 0
          : 1;
      currentRow[column] = Math.min(
        (previousRow[column - 1] ?? 0) + substitutionCost,
        (previousRow[column] ?? 0) + 1,
        (currentRow[column - 1] ?? 0) + 1,
      );
    }
  }

  const statuses: WordStatus[] = Array.from({ length: expected.length }, () => "pending");
  let correct = 0;
  let substitutions = 0;
  let extraWords = 0;
  let row = expected.length;
  let column = heard.length;

  while (row > 0 || column > 0) {
    const currentCost = costs[row]?.[column];
    const diagonalCost = costs[row - 1]?.[column - 1];
    const expectedWord = expected[row - 1];
    const heardWord = heard[column - 1];
    const isMatch =
      row > 0 &&
      column > 0 &&
      expectedWord !== undefined &&
      heardWord !== undefined &&
      expectedWord.toLocaleLowerCase() === heardWord.toLocaleLowerCase();
    if (
      row > 0 &&
      column > 0 &&
      currentCost !== undefined &&
      diagonalCost !== undefined &&
      currentCost === diagonalCost + (isMatch ? 0 : 1)
    ) {
      if (isMatch) {
        statuses[row - 1] = "correct";
        correct += 1;
      } else {
        statuses[row - 1] = "incorrect";
        substitutions += 1;
      }
      row -= 1;
      column -= 1;
    } else if (
      row > 0 &&
      currentCost !== undefined &&
      costs[row - 1]?.[column] !== undefined &&
      currentCost === (costs[row - 1]?.[column] ?? 0) + 1
    ) {
      row -= 1;
    } else if (column > 0) {
      extraWords += 1;
      column -= 1;
    } else {
      row -= 1;
    }
  }

  const incorrect = substitutions + extraWords;
  return { statuses, correct, incorrect, attempted: correct + incorrect };
}

function formatTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}`;
}

function safeRead<T>(key: string, fallback: T): T {
  try {
    const value = window.localStorage.getItem(key);
    return value ? (JSON.parse(value) as T) : fallback;
  } catch {
    return fallback;
  }
}

function MetricCard({
  icon: Icon,
  label,
  value,
  suffix,
  helper,
  tone = "primary",
}: {
  icon: typeof Activity;
  label: string;
  value: string;
  suffix?: string;
  helper: string;
  tone?: "primary" | "correct" | "warning" | "blue";
}) {
  const toneClass = {
    primary: "bg-primary/10 text-primary",
    correct: "bg-correct/10 text-correct",
    warning: "bg-warning/10 text-warning",
    blue: "bg-chart-2/10 text-chart-2",
  }[tone];

  return (
    <article className="rounded-2xl border border-border/75 bg-card p-4 shadow-sm sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-muted-foreground">{label}</p>
          <p className="mt-3 flex items-baseline gap-1.5">
            <span className="text-3xl font-semibold tracking-tight text-foreground">{value}</span>
            {suffix ? <span className="text-sm text-muted-foreground">{suffix}</span> : null}
          </p>
        </div>
        <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${toneClass}`}>
          <Icon className="size-[18px]" aria-hidden="true" />
        </span>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">{helper}</p>
    </article>
  );
}

function SpeakTrackApp() {
  const [activeScreen, setActiveScreen] = useState<Screen>("overview");
  const [passageTitle, setPassageTitle] = useState(STARTER_TITLE);
  const [passage, setPassage] = useState(STARTER_PASSAGE);
  const [timerChoice, setTimerChoice] = useState("2");
  const [customMinutes, setCustomMinutes] = useState("3");
  const [remainingSeconds, setRemainingSeconds] = useState(120);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isRunning, setIsRunning] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [speechError, setSpeechError] = useState("");
  const [finalTranscript, setFinalTranscript] = useState("");
  const [interimTranscript, setInterimTranscript] = useState("");
  const [sessions, setSessions] = useState<SessionResult[]>([]);
  const [savedPassages, setSavedPassages] = useState<SavedPassage[]>([]);
  const [passageDialogOpen, setPassageDialogOpen] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftPassage, setDraftPassage] = useState("");
  const [showReport, setShowReport] = useState(false);
  const [selectedReport, setSelectedReport] = useState<SessionResult | null>(null);
  const [darkMode, setDarkMode] = useState(false);
  const recognitionRef = useRef<SpeechRecognizer | null>(null);
  const shouldListenRef = useRef(false);
  const runningRef = useRef(false);
  const reportedRef = useRef(false);
  const metricsRef = useRef({ attempted: 0, correct: 0, incorrect: 0, completion: 0 });
  const elapsedRef = useRef(0);
  const finishRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    const loadedSessions = safeRead<SessionResult[]>(SESSION_KEY, []);
    const loadedPassages = safeRead<SavedPassage[]>(PASSAGES_KEY, []);
    setSessions(loadedSessions);
    setSavedPassages(loadedPassages);
    setDarkMode(window.localStorage.getItem("speaktrack.theme") === "dark");
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    try {
      window.localStorage.setItem("speaktrack.theme", darkMode ? "dark" : "light");
    } catch {
      // The practice app remains usable when storage is disabled.
    }
  }, [darkMode]);

  const expectedWords = useMemo(() => wordsFrom(passage), [passage]);
  const heardWords = useMemo(
    () => wordsFrom(`${finalTranscript} ${interimTranscript}`),
    [finalTranscript, interimTranscript],
  );
  const liveMatch = useMemo(() => alignWords(expectedWords, heardWords), [expectedWords, heardWords]);
  const completion = expectedWords.length
    ? Math.round((liveMatch.correct / expectedWords.length) * 100)
    : 0;
  const currentWpm = elapsedSeconds > 0 ? Math.round((liveMatch.attempted / elapsedSeconds) * 60) : 0;
  const accuracy = liveMatch.attempted
    ? Math.round((liveMatch.correct / liveMatch.attempted) * 100)
    : 0;
  const selectedMinutes =
    timerChoice === "custom" ? Math.max(1, Math.min(60, Number(customMinutes) || 1)) : Number(timerChoice);
  const selectedSeconds = selectedMinutes * 60;
  const displayedSeconds = isRunning || isPaused ? remainingSeconds : selectedSeconds;

  metricsRef.current = {
    attempted: liveMatch.attempted,
    correct: liveMatch.correct,
    incorrect: liveMatch.incorrect,
    completion,
  };
  elapsedRef.current = elapsedSeconds;
  runningRef.current = isRunning;

  const stopRecognition = useCallback(() => {
    shouldListenRef.current = false;
    setIsListening(false);
    try {
      recognitionRef.current?.stop();
    } catch {
      // Recognition may already have stopped after a browser error.
    }
  }, []);

  const finishSession = useCallback(() => {
    if (!hasStarted || reportedRef.current) return;
    reportedRef.current = true;
    runningRef.current = false;
    stopRecognition();
    setIsRunning(false);
    setIsPaused(false);
    const stats = metricsRef.current;
    const seconds = elapsedRef.current;
    const result: SessionResult = {
      id: `${Date.now()}`,
      date: new Date().toISOString(),
      passageTitle,
      attempted: stats.attempted,
      correct: stats.correct,
      incorrect: stats.incorrect,
      wpm: Math.round((stats.attempted / Math.max(seconds, 1)) * 60),
      accuracy: stats.attempted ? Math.round((stats.correct / stats.attempted) * 100) : 0,
      seconds,
      completion: stats.completion,
    };
    setSelectedReport(result);
    setShowReport(true);
    setSessions((previous) => {
      const next = [result, ...previous].slice(0, 40);
      try {
        window.localStorage.setItem(SESSION_KEY, JSON.stringify(next));
      } catch {
        // A full or disabled browser store does not block the final report.
      }
      return next;
    });
  }, [hasStarted, passageTitle, stopRecognition]);

  finishRef.current = finishSession;

  const startRecognition = useCallback(() => {
    if (typeof window === "undefined") return;
    const speechWindow = window as SpeechWindow;
    const Recognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      setSpeechError("Speech recognition is not available in this browser. Try the latest Chrome or Edge to use live listening.");
      return;
    }

    try {
      recognitionRef.current?.abort();
    } catch {
      // A previous recognizer may already be closed.
    }
    const recognition = new Recognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-US";
    recognition.onstart = () => {
      setIsListening(true);
      setSpeechError("");
    };
    recognition.onresult = (event) => {
      const finalParts: string[] = [];
      const interimParts: string[] = [];
      for (let index = 0; index < event.results.length; index += 1) {
        const result = event.results[index];
        const alternative = result?.[0];
        if (!result || !alternative) continue;
        if (result.isFinal) finalParts.push(alternative.transcript);
        else interimParts.push(alternative.transcript);
      }
      setFinalTranscript(finalParts.join(" "));
      setInterimTranscript(interimParts.join(" "));
    };
    recognition.onerror = (event) => {
      const messages: Record<string, string> = {
        "not-allowed": "Microphone access is blocked. Allow microphone access in your browser settings, then try again.",
        "service-not-allowed": "Your browser is not allowing speech recognition. Try Chrome or Edge with microphone access enabled.",
        "audio-capture": "No microphone was found. Connect a microphone and try again.",
        network: "Speech recognition lost its connection. Check your internet connection and resume listening.",
      };
      const message = messages[event.error] ?? "We couldn't hear that clearly. You can keep reading and try speaking again.";
      setSpeechError(message);
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        shouldListenRef.current = false;
        setIsListening(false);
      }
    };
    recognition.onend = () => {
      setIsListening(false);
      if (shouldListenRef.current && runningRef.current) {
        window.setTimeout(() => {
          if (!shouldListenRef.current || !runningRef.current) return;
          try {
            recognition.start();
          } catch {
            // The browser can still be releasing the previous audio stream.
          }
        }, 300);
      }
    };
    recognitionRef.current = recognition;
    shouldListenRef.current = true;
    try {
      recognition.start();
    } catch {
      setSpeechError("The microphone could not start. Check its permission and try again.");
    }
  }, []);

  useEffect(() => {
    if (!isRunning) return;
    const timerId = window.setInterval(() => {
      setElapsedSeconds((value) => value + 1);
      setRemainingSeconds((value) => {
        if (value <= 1) {
          window.clearInterval(timerId);
          finishRef.current();
          return 0;
        }
        return value - 1;
      });
    }, 1000);
    return () => window.clearInterval(timerId);
  }, [isRunning]);

  const startSession = useCallback(
    (durationSeconds = selectedSeconds) => {
      setShowReport(false);
      setSelectedReport(null);
      setFinalTranscript("");
      setInterimTranscript("");
      setSpeechError("");
      setElapsedSeconds(0);
      setRemainingSeconds(durationSeconds);
      setHasStarted(true);
      setIsPaused(false);
      setIsRunning(true);
      reportedRef.current = false;
      runningRef.current = true;
      setActiveScreen("practice");
      startRecognition();
    },
    [selectedSeconds, startRecognition],
  );

  const pauseSession = () => {
    stopRecognition();
    setIsRunning(false);
    setIsPaused(true);
  };

  const resumeSession = () => {
    setIsPaused(false);
    setIsRunning(true);
    runningRef.current = true;
    startRecognition();
  };

  const restartSession = () => {
    stopRecognition();
    setIsRunning(false);
    setIsPaused(false);
    setHasStarted(false);
    setElapsedSeconds(0);
    setRemainingSeconds(selectedSeconds);
    setFinalTranscript("");
    setInterimTranscript("");
    setSpeechError("");
    setShowReport(false);
    setSelectedReport(null);
    reportedRef.current = false;
  };

  const selectPassage = (item: SavedPassage) => {
    stopRecognition();
    setIsRunning(false);
    setIsPaused(false);
    setHasStarted(false);
    setPassageTitle(item.title);
    setPassage(item.text);
    setFinalTranscript("");
    setInterimTranscript("");
    setSpeechError("");
    setPassageDialogOpen(false);
  };

  const saveDraftPassage = () => {
    const text = draftPassage.trim();
    if (!text) return;
    const title = draftTitle.trim() || wordsFrom(text).slice(0, 5).join(" ") || "My passage";
    const item: SavedPassage = { id: `${Date.now()}`, title, text };
    setSavedPassages((previous) => {
      const next = [item, ...previous];
      try {
        window.localStorage.setItem(PASSAGES_KEY, JSON.stringify(next));
      } catch {
        // The text can still be used during this visit if storage is unavailable.
      }
      return next;
    });
    setPassageTitle(title);
    setPassage(text);
    setPassageDialogOpen(false);
    setDraftTitle("");
    setDraftPassage("");
    setActiveScreen("practice");
  };

  const openNewPassage = () => {
    setDraftTitle("");
    setDraftPassage("");
    setPassageDialogOpen(true);
  };

  const downloadReport = (report: SessionResult | null) => {
    if (!report) return;
    const content = [
      "SpeakTrack AI — Reading practice report",
      `Passage: ${report.passageTitle}`,
      `Date: ${new Date(report.date).toLocaleString()}`,
      `Words attempted: ${report.attempted}`,
      `Correct words: ${report.correct}`,
      `Incorrect words: ${report.incorrect}`,
      `Reading speed: ${report.wpm} WPM`,
      `Accuracy: ${report.accuracy}%`,
      `Time taken: ${formatTime(report.seconds)}`,
      `Passage completion: ${report.completion}%`,
    ].join("\n");
    const url = URL.createObjectURL(new Blob([content], { type: "text/plain" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "speaktrack-reading-report.txt";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const navItems: { screen: Screen; label: string; icon: typeof Home }[] = [
    { screen: "overview", label: "Overview", icon: Home },
    { screen: "practice", label: "Reading practice", icon: BookOpen },
    { screen: "history", label: "My history", icon: History },
    { screen: "challenges", label: "Daily challenges", icon: Target },
  ];
  const screenTitle: Record<Screen, string> = {
    overview: "Overview",
    practice: "Reading practice",
    history: "My history",
    challenges: "Daily challenges",
  };
  const totalMinutes = Math.round(sessions.reduce((sum, item) => sum + item.seconds, 0) / 60);
  const recentAverage = sessions.length
    ? Math.round(sessions.slice(0, 5).reduce((sum, item) => sum + item.accuracy, 0) / Math.min(5, sessions.length))
    : 0;

  const renderPracticePanel = () => (
    <section className="overflow-hidden rounded-[26px] border border-border/80 bg-card shadow-sm">
      <div className="border-b border-border/70 px-5 py-5 sm:px-7">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-primary">
                Reading passage
              </span>
              {isRunning ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-correct/10 px-2.5 py-1 text-[11px] font-semibold text-correct">
                  <span className="size-1.5 animate-pulse rounded-full bg-correct" /> LIVE
                </span>
              ) : null}
            </div>
            <h2 className="mt-3 truncate text-xl font-semibold tracking-tight sm:text-2xl">{passageTitle}</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Read aloud at a natural pace. Your words will light up as you go.
            </p>
          </div>
          <div className="shrink-0 rounded-2xl bg-secondary/75 px-3 py-2 text-right sm:px-4 sm:py-3">
            <p className="text-[10px] font-semibold uppercase tracking-[0.15em] text-muted-foreground">Time left</p>
            <p className="mt-1 font-mono text-2xl font-semibold tabular-nums tracking-tight sm:text-3xl">
              {formatTime(displayedSeconds)}
            </p>
          </div>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-muted-foreground" htmlFor="practice-timer">
              Session timer
            </label>
            <Select value={timerChoice} onValueChange={setTimerChoice} disabled={isRunning || isPaused}>
              <SelectTrigger id="practice-timer" className="h-11 w-full rounded-xl bg-background sm:w-[245px]">
                <Clock3 className="mr-2 size-4 text-muted-foreground" aria-hidden="true" />
                <SelectValue placeholder="Choose a timer" />
              </SelectTrigger>
              <SelectContent>
                {[1, 2, 5, 10, 15, 30, 60].map((minutes) => (
                  <SelectItem key={minutes} value={String(minutes)}>
                    {minutes} {minutes === 1 ? "minute" : "minutes"}
                  </SelectItem>
                ))}
                <SelectItem value="custom">Custom timer</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {timerChoice === "custom" ? (
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <span>Minutes</span>
              <input
                aria-label="Custom timer minutes"
                className="h-11 w-24 rounded-xl border border-input bg-background px-3 text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring"
                type="number"
                min={1}
                max={60}
                value={customMinutes}
                disabled={isRunning || isPaused}
                onChange={(event) => setCustomMinutes(event.target.value)}
              />
            </label>
          ) : (
            <button
              type="button"
              onClick={() => setPassageDialogOpen(true)}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-border bg-background px-4 text-sm font-medium text-foreground transition hover:bg-accent"
            >
              <BookOpen className="size-4 text-primary" aria-hidden="true" />
              Choose passage
            </button>
          )}
        </div>
      </div>

      <div className="px-5 py-6 sm:px-7 sm:py-8">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{expectedWords.length} words · Read at your own pace</span>
          <span className="inline-flex items-center gap-2">
            <span className={`size-2 rounded-full ${isListening ? "animate-pulse bg-correct" : "bg-muted-foreground/40"}`} />
            {isListening ? "Listening" : isPaused ? "Paused" : "Microphone ready"}
          </span>
        </div>
        <p className="min-h-[170px] whitespace-pre-wrap text-[17px] leading-[1.95] tracking-[0.005em] text-muted-foreground sm:min-h-[185px] sm:text-[19px]">
          {passage.split(/(\s+)/).map((part, index) => {
            if (!part.trim()) return <span key={`space-${index}`}>{part}</span>;
            const wordIndex = wordsFrom(part).length ? wordsFrom(passage.split(/(\s+)/).slice(0, index).join(" ")).length : -1;
            const status = wordIndex >= 0 ? liveMatch.statuses[wordIndex] : undefined;
            const colorClass =
              status === "correct"
                ? "font-semibold text-correct"
                : status === "incorrect"
                  ? "font-semibold text-incorrect underline decoration-incorrect/50 decoration-2 underline-offset-4"
                  : "text-foreground";
            return (
              <span className={colorClass} key={`word-${index}`}>
                {part}
              </span>
            );
          })}
        </p>

        <div className="mt-6 rounded-2xl border border-border/70 bg-secondary/45 p-4 sm:p-5">
          <div className="mb-2 flex items-center justify-between gap-3 text-xs">
            <span className="font-medium text-foreground">Passage progress</span>
            <span className="font-semibold tabular-nums text-primary">{completion}%</span>
          </div>
          <div
            className="h-2 overflow-hidden rounded-full bg-border/80"
            role="progressbar"
            aria-label="Passage completion"
            aria-valuenow={completion}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className="h-full rounded-full bg-linear-to-r from-primary to-chart-2 transition-[width] duration-300" style={{ width: `${completion}%` }} />
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-correct" />Correct</span>
            <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-incorrect" />Try again</span>
            <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-foreground/35" />Not read yet</span>
          </div>
        </div>

        {speechError ? (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-warning/25 bg-warning/10 px-3.5 py-3 text-sm text-foreground" role="status">
            <CircleHelp className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
            <span>{speechError}</span>
          </div>
        ) : null}

        <div className="mt-5 flex flex-wrap items-center gap-2.5">
          {!isRunning && !isPaused ? (
            <button
              type="button"
              onClick={() => startSession()}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90 focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring"
            >
              <Mic className="size-[17px]" aria-hidden="true" />
              Start speaking
            </button>
          ) : null}
          {isRunning ? (
            <>
              <button
                type="button"
                onClick={pauseSession}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90"
              >
                <Pause className="size-4" aria-hidden="true" /> Pause
              </button>
              <button
                type="button"
                onClick={finishSession}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-border bg-background px-4 text-sm font-medium transition hover:bg-accent"
              >
                Stop session
              </button>
            </>
          ) : null}
          {isPaused ? (
            <>
              <button
                type="button"
                onClick={resumeSession}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90"
              >
                <Play className="size-4" aria-hidden="true" /> Resume
              </button>
              <button
                type="button"
                onClick={finishSession}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-border bg-background px-4 text-sm font-medium transition hover:bg-accent"
              >
                Stop session
              </button>
            </>
          ) : null}
          <button
            type="button"
            onClick={restartSession}
            className="inline-flex size-12 items-center justify-center rounded-xl border border-border bg-background text-muted-foreground transition hover:bg-accent hover:text-foreground"
            aria-label="Restart session"
            title="Restart session"
          >
            <RotateCcw className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={openNewPassage}
            className="ml-auto inline-flex h-11 items-center gap-2 rounded-xl px-2 text-sm font-medium text-primary transition hover:bg-primary/5"
          >
            <Plus className="size-4" aria-hidden="true" /> Add your own passage
          </button>
        </div>
      </div>
    </section>
  );

  const renderMetricsPanel = () => (
    <aside className="space-y-4">
      <section className="rounded-[26px] border border-border/80 bg-card p-5 shadow-sm sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold tracking-tight">Live performance</h2>
            <p className="mt-1 text-xs text-muted-foreground">Updates as you read</p>
          </div>
          <span className="grid size-9 place-items-center rounded-xl bg-primary/10 text-primary">
            <Activity className="size-[17px]" aria-hidden="true" />
          </span>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3">
          {[
            { label: "Words spoken", value: String(liveMatch.attempted), icon: Volume2, color: "text-primary" },
            { label: "Correct", value: String(liveMatch.correct), icon: CheckCircle2, color: "text-correct" },
            { label: "Incorrect", value: String(liveMatch.incorrect), icon: X, color: "text-incorrect" },
            { label: "Remaining", value: String(Math.max(0, expectedWords.length - liveMatch.correct)), icon: ArrowRight, color: "text-muted-foreground" },
          ].map((item) => (
            <div className="rounded-2xl bg-secondary/55 p-3.5" key={item.label}>
              <div className={`flex items-center gap-1.5 text-xs ${item.color}`}>
                <item.icon className="size-3.5" aria-hidden="true" /> {item.label}
              </div>
              <p className="mt-2 text-2xl font-semibold tabular-nums">{item.value}</p>
            </div>
          ))}
        </div>
        <div className="mt-4 space-y-3.5">
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">Reading speed</span>
            <span className="font-semibold tabular-nums">{currentWpm} <span className="text-xs font-normal text-muted-foreground">WPM</span></span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">Accuracy</span>
            <span className="font-semibold tabular-nums">{accuracy}%</span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">Time elapsed</span>
            <span className="font-semibold tabular-nums">{formatTime(elapsedSeconds)}</span>
          </div>
        </div>
      </section>

      <section className="rounded-[26px] border border-border/80 bg-card p-5 shadow-sm sm:p-6">
        <div className="flex items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-xl bg-chart-2/10 text-chart-2">
            <Headphones className="size-[17px]" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-sm font-semibold">A little tip</h2>
            <p className="text-xs text-muted-foreground">Make your practice count</p>
          </div>
        </div>
        <p className="mt-4 text-sm leading-6 text-muted-foreground">
          Slow down for tricky words. Clear, steady reading helps you notice your progress.
        </p>
      </section>
    </aside>
  );

  const renderOverview = () => (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-primary">Your learning space</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">Hello, reader <span aria-hidden="true">✦</span></h1>
          <p className="mt-2 text-sm text-muted-foreground">A few focused minutes can make a real difference.</p>
        </div>
        <button
          type="button"
          onClick={openNewPassage}
          className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-3.5 text-sm font-medium shadow-sm transition hover:bg-accent"
        >
          <Plus className="size-4 text-primary" aria-hidden="true" /> Add your own passage
        </button>
      </div>
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard icon={Volume2} label="Words practiced" value={String(sessions.reduce((sum, item) => sum + item.attempted, 0))} helper="Across your saved sessions" tone="blue" />
        <MetricCard icon={Target} label="Average accuracy" value={`${recentAverage}%`} helper={sessions.length ? "Your latest 5 sessions" : "Your progress starts here"} tone="correct" />
        <MetricCard icon={TrendingUp} label="Practice sessions" value={String(sessions.length)} helper="Keep showing up for yourself" />
        <MetricCard icon={Clock3} label="Minutes practiced" value={String(totalMinutes)} helper="Time spent reading aloud" tone="warning" />
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(300px,0.8fr)]">
        <div className="min-w-0">{renderPracticePanel()}</div>
        {renderMetricsPanel()}
      </div>
      <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(280px,0.75fr)]">
        <section className="rounded-[26px] border border-border/80 bg-card p-5 shadow-sm sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold tracking-tight">Your reading rhythm</h2>
              <p className="mt-1 text-xs text-muted-foreground">Recent practice sessions</p>
            </div>
            <button type="button" onClick={() => setActiveScreen("history")} className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">
              View history <ArrowRight className="size-3.5" aria-hidden="true" />
            </button>
          </div>
          {sessions.length ? (
            <div className="mt-5 flex h-28 items-end gap-2 border-b border-border/70 pb-2">
              {sessions.slice(0, 7).reverse().map((session) => (
                <div className="flex flex-1 flex-col items-center gap-2" key={session.id}>
                  <div className="flex h-20 w-full items-end rounded-t-lg bg-secondary/70">
                    <div className="w-full rounded-t-lg bg-linear-to-t from-primary/70 to-primary" style={{ height: `${Math.max(8, session.accuracy)}%` }} />
                  </div>
                  <span className="text-[10px] text-muted-foreground">{new Date(session.date).toLocaleDateString(undefined, { weekday: "short" })}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="mt-5 flex min-h-28 items-center justify-center rounded-2xl border border-dashed border-border bg-secondary/30 px-5 text-center text-sm text-muted-foreground">
              Finish a reading session and your practice rhythm will appear here.
            </div>
          )}
        </section>
        <section className="relative overflow-hidden rounded-[26px] border border-primary/15 bg-linear-to-br from-primary/10 via-card to-chart-2/10 p-5 shadow-sm sm:p-6">
          <div className="absolute -right-7 -top-8 size-32 rounded-full bg-primary/10 blur-2xl" />
          <div className="relative">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-card/80 px-2.5 py-1 text-[11px] font-semibold text-primary"><Sparkles className="size-3.5" /> A fresh start</span>
            <h2 className="mt-4 max-w-xs text-xl font-semibold leading-snug tracking-tight">Make today a little more fluent.</h2>
            <p className="mt-2 max-w-sm text-sm leading-6 text-muted-foreground">Try a short daily challenge and build a reading habit that sticks.</p>
            <button type="button" onClick={() => setActiveScreen("challenges")} className="mt-4 inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-3.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90">
              Explore challenges <ArrowRight className="size-4" />
            </button>
          </div>
        </section>
      </div>
    </>
  );

  const renderPracticeScreen = () => (
    <>
      <div className="mb-6">
        <p className="text-sm font-medium text-primary">Speak, learn, grow</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">Reading practice</h1>
        <p className="mt-2 text-sm text-muted-foreground">Choose a timer, then read the passage aloud.</p>
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(300px,0.8fr)]">
        <div className="min-w-0">{renderPracticePanel()}</div>
        {renderMetricsPanel()}
      </div>
    </>
  );

  const renderHistory = () => (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-primary">Look how far you’ve come</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">My history</h1>
          <p className="mt-2 text-sm text-muted-foreground">Your reading results are saved in this browser.</p>
        </div>
        <span className="rounded-full bg-secondary px-3 py-1.5 text-xs font-medium text-muted-foreground">{sessions.length} {sessions.length === 1 ? "session" : "sessions"}</span>
      </div>
      {sessions.length ? (
        <div className="overflow-hidden rounded-[26px] border border-border/80 bg-card shadow-sm">
          <div className="hidden grid-cols-[minmax(0,1.5fr)_repeat(4,minmax(90px,0.65fr))_auto] gap-3 border-b border-border px-5 py-3 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground md:grid">
            <span>Passage</span><span>Speed</span><span>Accuracy</span><span>Correct</span><span>Time</span><span />
          </div>
          <div className="divide-y divide-border/70">
            {sessions.map((session) => (
              <div className="grid gap-3 px-5 py-4 md:grid-cols-[minmax(0,1.5fr)_repeat(4,minmax(90px,0.65fr))_auto] md:items-center" key={session.id}>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{session.passageTitle}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{new Date(session.date).toLocaleString()}</p>
                </div>
                <p className="text-sm"><span className="mr-1 text-xs text-muted-foreground md:hidden">Speed </span><strong>{session.wpm}</strong> <span className="text-xs text-muted-foreground">WPM</span></p>
                <p className="text-sm"><span className="mr-1 text-xs text-muted-foreground md:hidden">Accuracy </span><strong>{session.accuracy}%</strong></p>
                <p className="text-sm"><span className="mr-1 text-xs text-muted-foreground md:hidden">Correct </span><strong>{session.correct}</strong> <span className="text-xs text-muted-foreground">words</span></p>
                <p className="text-sm"><span className="mr-1 text-xs text-muted-foreground md:hidden">Time </span><strong>{formatTime(session.seconds)}</strong></p>
                <button type="button" onClick={() => { setSelectedReport(session); setShowReport(true); }} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-border px-3 text-xs font-medium transition hover:bg-accent">
                  View report <ArrowRight className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <section className="flex min-h-[360px] flex-col items-center justify-center rounded-[26px] border border-dashed border-border bg-card px-6 text-center shadow-sm">
          <span className="grid size-14 place-items-center rounded-2xl bg-primary/10 text-primary"><History className="size-6" /></span>
          <h2 className="mt-5 text-lg font-semibold">Your story starts with one session</h2>
          <p className="mt-2 max-w-sm text-sm leading-6 text-muted-foreground">Complete a reading practice to see your speed, accuracy, and progress here.</p>
          <button type="button" onClick={() => setActiveScreen("practice")} className="mt-5 inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90"><Play className="size-4" /> Start practicing</button>
        </section>
      )}
    </>
  );

  const renderChallenges = () => {
    const challengeText = "Learning a new language takes patience. Each day, a few minutes of practice can help you feel more comfortable with new words. Listen carefully, speak clearly, and celebrate every small step forward.";
    const challenge: SavedPassage = { id: "daily-confidence", title: "Small steps, steady progress", text: challengeText };
    return (
      <>
        <div className="mb-6">
          <p className="text-sm font-medium text-primary">One small win at a time</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">Daily challenges</h1>
          <p className="mt-2 text-sm text-muted-foreground">Short prompts to keep your English practice moving.</p>
        </div>
        <section className="relative overflow-hidden rounded-[28px] border border-primary/15 bg-linear-to-br from-primary/10 via-card to-chart-2/10 p-6 sm:p-9">
          <span className="grid size-12 place-items-center rounded-2xl bg-card text-primary shadow-sm"><Flame className="size-6" /></span>
          <p className="mt-6 text-xs font-semibold uppercase tracking-[0.18em] text-primary">Today’s reading challenge</p>
          <h2 className="mt-2 max-w-xl text-2xl font-semibold tracking-tight sm:text-3xl">Small steps, steady progress</h2>
          <p className="mt-3 max-w-2xl text-sm leading-7 text-muted-foreground">Read this short reflection aloud for five minutes. Focus on clear sounds and a steady pace—not perfection.</p>
          <div className="mt-5 flex flex-wrap gap-2 text-xs font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-card px-3 py-1.5"><Clock3 className="size-3.5 text-primary" /> 5 minutes</span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-card px-3 py-1.5"><BookOpen className="size-3.5 text-primary" /> Beginner friendly</span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-card px-3 py-1.5"><Zap className="size-3.5 text-warning" /> Fluency</span>
          </div>
          <button type="button" onClick={() => { setPassageTitle(challenge.title); setPassage(challenge.text); setTimerChoice("5"); setActiveScreen("practice"); startSession(300); }} className="mt-7 inline-flex h-11 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90">
            Start today’s challenge <ArrowRight className="size-4" />
          </button>
        </section>
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          {[
            { title: "Read with expression", description: "Practice a short story and notice how your voice changes with punctuation.", tag: "Pronunciation", icon: AudioLines },
            { title: "Build a steady rhythm", description: "Choose a familiar passage and read it smoothly from beginning to end.", tag: "Fluency", icon: TrendingUp },
          ].map((item) => (
            <article key={item.title} className="rounded-[24px] border border-border/80 bg-card p-5 shadow-sm">
              <span className="grid size-10 place-items-center rounded-xl bg-secondary text-primary"><item.icon className="size-[18px]" /></span>
              <h3 className="mt-4 font-semibold">{item.title}</h3>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">{item.description}</p>
              <span className="mt-4 inline-flex rounded-full bg-secondary px-2.5 py-1 text-[11px] font-medium text-muted-foreground">{item.tag}</span>
            </article>
          ))}
        </div>
      </>
    );
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex min-h-screen max-w-[1680px]">
        <aside className="sticky top-0 hidden h-screen w-[248px] shrink-0 flex-col border-r border-border/75 bg-card/75 px-4 py-6 md:flex">
          <button type="button" onClick={() => setActiveScreen("overview")} className="mb-9 flex items-center gap-3 px-2 text-left">
            <span className="grid size-10 place-items-center rounded-[14px] bg-linear-to-br from-primary to-chart-2 text-primary-foreground shadow-sm"><AudioLines className="size-5" /></span>
            <span className="min-w-0">
              <span className="block text-[15px] font-bold tracking-tight">SpeakTrack <span className="text-primary">AI</span></span>
              <span className="mt-0.5 block text-[10px] font-medium uppercase tracking-[0.15em] text-muted-foreground">Find your fluent</span>
            </span>
          </button>

          <p className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Workspace</p>
          <nav className="space-y-1" aria-label="Main navigation">
            {navItems.map((item) => {
              const isActive = activeScreen === item.screen;
              return (
                <button
                  type="button"
                  key={item.screen}
                  onClick={() => setActiveScreen(item.screen)}
                  aria-current={isActive ? "page" : undefined}
                  className={`flex h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium transition ${isActive ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-secondary hover:text-foreground"}`}
                >
                  <item.icon className="size-[17px]" aria-hidden="true" />
                  {item.label}
                  {item.screen === "challenges" ? <span className="ml-auto size-1.5 rounded-full bg-chart-2" /> : null}
                </button>
              );
            })}
          </nav>

          <div className="mt-auto rounded-2xl border border-primary/10 bg-linear-to-br from-primary/10 to-chart-2/10 p-4">
            <span className="grid size-9 place-items-center rounded-xl bg-card text-primary"><Mic className="size-4" /></span>
            <p className="mt-3 text-sm font-semibold">Your practice, your pace</p>
            <p className="mt-1.5 text-xs leading-5 text-muted-foreground">Take a breath, find your rhythm, and keep going.</p>
            <button type="button" onClick={() => setActiveScreen("practice")} className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">Go to practice <ArrowRight className="size-3.5" /></button>
          </div>
          <div className="mt-4 flex items-center justify-between border-t border-border/70 px-2 pt-4 text-[11px] text-muted-foreground">
            <span>SpeakTrack AI</span><span>v1.0</span>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          <header className="sticky top-0 z-20 flex h-[68px] items-center justify-between border-b border-border/70 bg-background/90 px-4 backdrop-blur-xl sm:px-7 lg:px-9">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-linear-to-br from-primary to-chart-2 text-primary-foreground md:hidden"><AudioLines className="size-[18px]" /></span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{screenTitle[activeScreen]}</p>
                <p className="hidden text-[11px] text-muted-foreground sm:block">Make a little progress today</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="hidden items-center gap-1.5 rounded-full bg-correct/10 px-2.5 py-1.5 text-[11px] font-medium text-correct sm:inline-flex"><span className="size-1.5 rounded-full bg-correct" /> Ready to practice</span>
              <button
                type="button"
                onClick={() => setDarkMode((value) => !value)}
                className="grid size-10 place-items-center rounded-xl border border-border bg-card text-muted-foreground transition hover:bg-accent hover:text-foreground"
                aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"}
                title={darkMode ? "Switch to light mode" : "Switch to dark mode"}
              >
                {darkMode ? <Sun className="size-[17px]" /> : <Moon className="size-[17px]" />}
              </button>
            </div>
          </header>

          <main className="mx-auto max-w-[1420px] px-4 py-6 sm:px-7 sm:py-8 lg:px-9 lg:py-9">
            {activeScreen === "overview" ? renderOverview() : null}
            {activeScreen === "practice" ? renderPracticeScreen() : null}
            {activeScreen === "history" ? renderHistory() : null}
            {activeScreen === "challenges" ? renderChallenges() : null}
            <footer className="mt-10 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-5 text-[11px] text-muted-foreground">
              <span>Little by little, a little becomes a lot.</span>
              <span className="inline-flex items-center gap-1"><Check className="size-3.5 text-correct" /> Your progress stays in this browser</span>
            </footer>
          </main>
        </div>
      </div>

      {passageDialogOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/35 p-4 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget) setPassageDialogOpen(false); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="passage-dialog-title" className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-[26px] border border-border bg-card p-5 shadow-xl sm:p-7">
            <div className="flex items-start justify-between gap-4">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-semibold text-primary"><BookOpen className="size-3.5" /> Your reading library</span>
                <h2 id="passage-dialog-title" className="mt-3 text-xl font-semibold tracking-tight">Add your own passage</h2>
                <p className="mt-1 text-sm text-muted-foreground">Paste any English reading material you’d like to practice.</p>
              </div>
              <button type="button" onClick={() => setPassageDialogOpen(false)} aria-label="Close passage library" className="grid size-9 shrink-0 place-items-center rounded-xl text-muted-foreground transition hover:bg-accent hover:text-foreground"><X className="size-4" /></button>
            </div>

            {savedPassages.length ? (
              <div className="mt-5">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Saved passages</p>
                <div className="flex gap-2 overflow-x-auto pb-2">
                  {savedPassages.map((item) => (
                    <button type="button" key={item.id} onClick={() => selectPassage(item)} className="max-w-[200px] shrink-0 rounded-xl border border-border bg-background px-3 py-2 text-left transition hover:border-primary/35 hover:bg-primary/5">
                      <span className="block truncate text-xs font-semibold">{item.title}</span>
                      <span className="mt-1 block text-[10px] text-muted-foreground">{wordsFrom(item.text).length} words · Use passage</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="mt-5 space-y-3">
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium text-muted-foreground">Passage title</span>
                <input value={draftTitle} onChange={(event) => setDraftTitle(event.target.value)} placeholder="e.g. A story about courage" className="h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm outline-none placeholder:text-muted-foreground/70 focus-visible:ring-3 focus-visible:ring-ring" />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium text-muted-foreground">Your passage</span>
                <textarea value={draftPassage} onChange={(event) => setDraftPassage(event.target.value)} placeholder="Paste your reading passage here…" rows={8} className="w-full resize-y rounded-xl border border-input bg-background px-3.5 py-3 text-sm leading-6 outline-none placeholder:text-muted-foreground/70 focus-visible:ring-3 focus-visible:ring-ring" />
              </label>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button type="button" onClick={() => { setDraftTitle(""); setDraftPassage(""); }} className="inline-flex h-10 items-center gap-1.5 rounded-xl px-2 text-sm text-muted-foreground transition hover:bg-accent hover:text-foreground"><RotateCcw className="size-3.5" /> Clear text</button>
                <div className="flex gap-2">
                  <button type="button" disabled={!draftPassage.trim()} onClick={saveDraftPassage} className="inline-flex h-10 items-center gap-2 rounded-xl border border-border px-3.5 text-sm font-medium transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-45"><Check className="size-4" /> Save & use</button>
                  <button type="button" onClick={() => selectPassage({ id: "draft", title: draftTitle.trim() || "My passage", text: draftPassage.trim() })} disabled={!draftPassage.trim()} className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-3.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-45">Use this passage <ArrowRight className="size-4" /></button>
                </div>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-between rounded-xl bg-secondary/60 px-3.5 py-3 text-xs text-muted-foreground">
              <span>Or start with our sample passage</span>
              <button type="button" onClick={() => selectPassage({ id: "starter", title: STARTER_TITLE, text: STARTER_PASSAGE })} className="inline-flex items-center gap-1 font-semibold text-primary hover:underline">Load sample <ArrowRight className="size-3.5" /></button>
            </div>
          </section>
        </div>
      ) : null}

      {showReport && selectedReport ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-foreground/40 p-4 backdrop-blur-sm">
          <section role="dialog" aria-modal="true" aria-labelledby="report-title" className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-[28px] border border-border bg-card p-5 shadow-2xl sm:p-7">
            <div className="flex items-start justify-between gap-4">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-correct/10 px-2.5 py-1 text-[11px] font-semibold text-correct"><CheckCircle2 className="size-3.5" /> Session complete</span>
                <h2 id="report-title" className="mt-3 text-2xl font-semibold tracking-tight">A great step forward.</h2>
                <p className="mt-1 text-sm text-muted-foreground">{selectedReport.passageTitle}</p>
              </div>
              <button type="button" aria-label="Close performance report" onClick={() => setShowReport(false)} className="grid size-9 place-items-center rounded-xl text-muted-foreground transition hover:bg-accent hover:text-foreground"><X className="size-4" /></button>
            </div>
            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {[
                { label: "Words attempted", value: selectedReport.attempted, unit: "words" },
                { label: "Correct words", value: selectedReport.correct, unit: "words" },
                { label: "Incorrect words", value: selectedReport.incorrect, unit: "words" },
                { label: "Reading speed", value: selectedReport.wpm, unit: "WPM" },
                { label: "Accuracy", value: selectedReport.accuracy, unit: "%" },
                { label: "Time taken", value: formatTime(selectedReport.seconds), unit: "" },
              ].map((item) => (
                <div key={item.label} className="rounded-2xl bg-secondary/65 p-3.5">
                  <p className="text-[11px] text-muted-foreground">{item.label}</p>
                  <p className="mt-2 text-xl font-semibold tabular-nums">{item.value}<span className="ml-1 text-xs font-medium text-muted-foreground">{item.unit}</span></p>
                </div>
              ))}
            </div>
            <div className="mt-5 rounded-2xl border border-border/70 p-4">
              <div className="flex items-center justify-between text-sm"><span className="font-medium">Passage completion</span><span className="font-semibold text-primary">{selectedReport.completion}%</span></div>
              <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-secondary"><div className="h-full rounded-full bg-linear-to-r from-primary to-chart-2" style={{ width: `${selectedReport.completion}%` }} /></div>
              <p className="mt-3 text-xs text-muted-foreground">{selectedReport.correct} of {expectedWords.length} words matched in this passage.</p>
            </div>
            <div className="mt-5 flex flex-wrap gap-2.5">
              <button type="button" onClick={() => { setShowReport(false); startSession(selectedSeconds); }} className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90"><RotateCcw className="size-4" /> Practice again</button>
              <button type="button" onClick={() => downloadReport(selectedReport)} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-border px-4 text-sm font-medium transition hover:bg-accent"><ArrowDownToLine className="size-4" /> Download</button>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}