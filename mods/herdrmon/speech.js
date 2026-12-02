// Pure helpers for extracting and formatting the last thing an agent said from `hc read` output.
// Kept dependency-free so Node tests (`tools/spaces.test.mjs`) can exercise it directly.

const ANSI_RE = /[\u001b\u009b]\[[0-9;?]*[ -/]*[@-~]/g;
const RULE_RE = /^\s*[─━═▄▀▬]{8,}\s*$/;
const BRAILLE_SPINNER_RE = /^\s*[\u2800-\u28ff]+\s*(?:Running|Thinking|Generating|Reading|Searching|Planning|Working|Waiting)\b/i;

const CURSOR_FOOTER_RE = [
  /^\s*→\s+(?:Add a follow-up|Plan,|Ask,|Build\b)/i,
  /^\s*\d+\s+tasks?\s*$/i,
  /^\s*(?:Gemini|Claude|GPT|Sonnet|Opus|Haiku|Grok|Kimi|GLM|Composer|Auto)\b.*·.*(?:%|files?\s+edited|Run\s+Everything)/i,
  /^\s*(?:~\/|\/Users\/|\/home\/).*·\s*\S+/,
  /^\s*ctrl\+c to stop\s*$/i,
];

const CLAUDE_FOOTER_RE = [
  /^\s*(?:⏵+|⏸|▸▸)\s.*(?:shift\+tab|auto mode|accept edits|plan mode|bypass)/i,
  /new task\?\s*\/clear|Update available!.*claude-code|\?\s+for\s+shortcuts|esc\s+to\s+interrupt/i,
  /^\s*\d+%\s+context\s+left/i,
];

const TOOL_LINE_RE = [
  /^\s*\$\s+/,
  /^\s*(?:Read|Grepped|Globbed|Listed|Edited|Updated|Created|Wrote|Deleted|Ran|Searching|Reading|Planning)\s+(?:\d+\s+(?:file|glob|grep|shell|command)|["`~./a-zA-Z0-9_-]+\.[a-z0-9]+|lines?\s+\d+)/i,
  /^\s*(?:Globbed|Grepped|Read),\s+/i,
  /^\s*(?:Explored|Waited for|Monitoring)\s+/i,
  /^\s*Finished\s+[A-Z]/,
  /^\s*Thought for\s+\d+/,
  /^\s*…\s+\d+\s+(?:output|input|earlier)/i,
  /^\s*⎿\s+/,
  /^\s*[┌├└│─┬┴┼┐┤┘]{2,}\s*$/,
];

const CLAUDE_MARKER_RE = /^\s*([⏺●])\s+(.*)$/;
const CLAUDE_STOP_RE = /^\s*(?:[⏺●]\s|✻\s|※\s*recap:|❯(?:\s|$)|⎿\s|Ran\s+\d+|Read\s+\d+|Updated\s+|Created\s+|Edited\s+|Searched\s+|Globbed\s+|[─━═]{8,})/;
const CLAUDE_NOISE_RE = /^(?:Compacted while idle\b|(?:Read|Ran|Updated|Created|Wrote|Edited|Searched|Globbed|Listed|Fetched|Deleted|Bash|Edit|Write|Grep|Glob|Shell)\b(?:\s*\(|\s+\d))/;

function stripBottomChrome(lines) {
  let end = lines.length;
  // Drop trailing blank lines and known status/prompt footers.
  while (end > 0) {
    const line = lines[end - 1];
    const trimmed = line.trim();
    if (!trimmed || RULE_RE.test(line) || BRAILLE_SPINNER_RE.test(line)
      || CURSOR_FOOTER_RE.some((re) => re.test(line))
      || CLAUDE_FOOTER_RE.some((re) => re.test(line))) {
      end--;
      continue;
    }
    // Empty prompt line (`❯` or `›`) or bottom input box prompt sandwiched by rules.
    if (/^\s*[❯›]\s*$/.test(line)) {
      end--;
      continue;
    }
    if (/^\s*❯\s+/.test(line) && end < lines.length && RULE_RE.test(lines[end])) {
      end--;
      continue;
    }
    break;
  }
  return lines.slice(0, end);
}

function cleanInlineMarkdown(text) {
  return String(text ?? "")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1");
}

function joinWrappedParagraph(lines) {
  const out = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (/^(?:[•\-*]|\d+[.)])\s+/.test(trimmed)) {
      out.push(trimmed.replace(/^[-*]\s+/, "• "));
    } else if (out.length === 0) {
      out.push(trimmed);
    } else {
      out[out.length - 1] += ` ${trimmed}`;
    }
  }
  return out.join("\n");
}

function extractClaudeBlock(lines, status) {
  // If blocked on a confirmation prompt after the last ⏺, check for a question near the bottom.
  let lastMarkerIdx = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = lines[i].match(CLAUDE_MARKER_RE);
    if (!m) continue;
    if (CLAUDE_NOISE_RE.test(m[2].trim())) continue;
    lastMarkerIdx = i;
    break;
  }

  if (status === "blocked") {
    const tail = lines.slice(Math.max(0, lastMarkerIdx + 1));
    const q = tail.find((l) => /\?\s*$/.test(l.trim()) && !/^\s*(?:❯|⎿|✻|※)/.test(l) && l.trim().length > 8);
    if (q) return q.trim();
  }

  if (lastMarkerIdx >= 0) {
    const m = lines[lastMarkerIdx].match(CLAUDE_MARKER_RE);
    const block = [m[2]];
    for (let i = lastMarkerIdx + 1; i < lines.length; i++) {
      const line = lines[i];
      if (CLAUDE_STOP_RE.test(line)) break;
      if (!line.trim()) {
        // Keep a single blank line separator only if more prose follows inside the same ⏺ block.
        if (block.length && block[block.length - 1] !== "") block.push("");
        continue;
      }
      block.push(line);
    }
    const text = block.join("\n").split(/\n\s*\n/).map((p) => joinWrappedParagraph(p.split("\n"))).filter(Boolean).join("\n");
    if (text) return text;
  }

  // Fallback to ※ recap: if no ⏺ block was in the captured slice.
  for (let i = lines.length - 1; i >= 0; i--) {
    const rm = lines[i].match(/^\s*※\s*recap:\s*(.+)$/i);
    if (rm) {
      const recap = [rm[1]];
      for (let j = i + 1; j < lines.length; j++) {
        if (!lines[j].trim() || CLAUDE_STOP_RE.test(lines[j])) break;
        recap.push(lines[j].trim());
      }
      return recap.join(" ");
    }
  }
  return null;
}

function extractGenericParagraphs(lines) {
  // Walk top-to-bottom separating tool runs from assistant prose paragraphs.
  const runs = []; // each run is array of paragraphs; a tool block breaks runs
  let curRun = [];
  let curPara = [];
  let inTool = false;
  let lastWasBullet = false;

  const flushPara = () => {
    if (curPara.length) {
      const text = joinWrappedParagraph(curPara);
      if (text) curRun.push(text);
      curPara = [];
    }
    lastWasBullet = false;
  };
  const breakRun = () => {
    flushPara();
    if (curRun.length) {
      runs.push(curRun);
      curRun = [];
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushPara();
      inTool = false;
      continue;
    }
    if (/^\s*(?:✻|※\s*recap:|❯)/.test(line) || RULE_RE.test(line) || BRAILLE_SPINNER_RE.test(line)) {
      breakRun();
      inTool = false;
      continue;
    }
    if (TOOL_LINE_RE.some((re) => re.test(line))) {
      breakRun();
      inTool = true;
      continue;
    }
    const indent = line.match(/^(\s*)/)[1].length;
    if (indent >= 4) {
      if (inTool) continue;
      if (lastWasBullet) {
        curPara.push(trimmed);
        continue;
      }
      // Standalone 4-space indented block (tool output / command args).
      breakRun();
      inTool = true;
      continue;
    }
    if (inTool && indent >= 2 && !/^(?:[•\-*]|\d+[.)])\s+/.test(trimmed)) {
      // Wait: a 2-space line after a blank line already reset inTool; without a blank line, keep skipping if it's tool continuation.
      if (curPara.length === 0) continue;
    }
    inTool = false;
    lastWasBullet = /^(?:[•\-*]|\d+[.)])\s+/.test(trimmed);
    curPara.push(trimmed);
  }
  breakRun();

  const lastRun = runs[runs.length - 1];
  if (!lastRun?.length) return "";
  // Prefer the last paragraph; if very short (e.g. a heading + bullet list), include preceding paragraphs from the same run.
  let picked = lastRun[lastRun.length - 1];
  for (let i = lastRun.length - 2; i >= 0 && picked.length < 110; i--) {
    const candidate = `${lastRun[i]}\n${picked}`;
    if (candidate.length > 220) break;
    picked = candidate;
  }
  return picked;
}

export function formatSpeechSnippet(text, maxChars = 190) {
  const cleaned = cleanInlineMarkdown(text)
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
  if (!cleaned) return "";
  if (cleaned.length <= maxChars) return cleaned;
  const slice = cleaned.slice(0, maxChars - 1);
  const cut = Math.max(slice.lastIndexOf(" "), slice.lastIndexOf("\n"));
  return `${(cut > maxChars * 0.55 ? slice.slice(0, cut) : slice).trimEnd()}…`;
}

function extractWorkingFallback(lines) {
  for (let i = lines.length - 1; i >= 0; i--) {
    const t = lines[i].trim();
    if (!t || RULE_RE.test(t) || BRAILLE_SPINNER_RE.test(t) || /^[─━═|┌├└│─┬┴┼┐┤┘]+$/.test(t)) continue;
    if (/^[▎|]\s/.test(t) || /^…\s+\d+\s+/.test(t)) continue;
    if (/^\$\s+/.test(t)) return `Running: ${t.replace(/^\$\s+/, "")}`;
    if (/^(?:Running|Ran|Read|Edited|Created|Updated|Wrote|Grepped|Globbed|Explored|Monitoring|Waited for|Finished)\b/i.test(t)) {
      return t;
    }
  }
  return "";
}

export function extractLastAgentMessage(rawText, { status = "", maxChars = 190 } = {}) {
  if (!rawText || typeof rawText !== "string") return "";
  const rawLines = rawText.replace(ANSI_RE, "").replace(/\r/g, "").split("\n").map((l) => l.replace(/\s+$/, ""));
  const lines = stripBottomChrome(rawLines);
  if (!lines.length) return "";

  const hasClaudeMarkers = lines.some((l) => CLAUDE_MARKER_RE.test(l));
  let picked = hasClaudeMarkers
    ? (extractClaudeBlock(lines, status) ?? extractGenericParagraphs(lines))
    : extractGenericParagraphs(lines);

  if (!picked && status === "working") {
    picked = extractWorkingFallback(lines);
  }

  return formatSpeechSnippet(picked, maxChars);
}

const EXIT_TAG_RE = /^\[exit:(-?\d+)\]\s*$/;

function cleanTermLines(raw) {
  return String(raw ?? "")
    .replace(ANSI_RE, "")
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""));
}

function findOverlapStart(beforeLines, afterLines) {
  const anchor = beforeLines.slice(0, -1).filter((l) => l.trim()).slice(-5);
  if (!anchor.length) return 0;
  for (let i = afterLines.length - anchor.length; i >= 0; i--) {
    let ok = true;
    for (let j = 0; j < anchor.length; j++) {
      if (afterLines[i + j] !== anchor[j]) { ok = false; break; }
    }
    if (ok) return i + anchor.length;
  }
  return 0;
}

function looksLikePrompt(line, beforePrompt) {
  const t = line.trim();
  if (!t) return false;
  if (beforePrompt) {
    const bp = beforePrompt.trim();
    if (bp && t === bp) return true;
    const prefix = bp.slice(0, Math.min(18, bp.length));
    if (prefix.length >= 6 && t.startsWith(prefix) && /[❯$%#›]\s*$/.test(t)) return true;
  }
  return /[❯$%#›]\s*$/.test(t) && t.length <= 120 && /[@:/~]/.test(t);
}

export function extractShellCommandResult(beforeText, afterText, cmd, { tagged = false, busy = false, maxChars = 240 } = {}) {
  const beforeLines = cleanTermLines(beforeText);
  const afterLines = cleanTermLines(afterText);
  if (!afterLines.length) return { finished: !busy && !tagged, exitCode: null, output: "" };

  const beforePrompt = [...beforeLines].reverse().find((l) => l.trim()) ?? "";
  let start = findOverlapStart(beforeLines, afterLines);

  // Advance past the echoed command line if present (search forward from overlap so output containing cmd isn't skipped).
  const needle = String(cmd ?? "").trim();
  if (needle) {
    for (let i = start; i < afterLines.length; i++) {
      if (afterLines[i].includes(needle)) {
        start = i + 1;
        break;
      }
    }
  } else if (start > 0 && afterLines[start] && looksLikePrompt(afterLines[start], beforePrompt)) {
    start++;
  }

  let slice = afterLines.slice(start);
  let exitCode = null;
  let sawTag = false;
  for (let i = slice.length - 1; i >= 0; i--) {
    const m = slice[i].trim().match(EXIT_TAG_RE);
    if (m) {
      exitCode = Number(m[1]);
      sawTag = true;
      slice = slice.slice(0, i);
      break;
    }
  }

  const finished = sawTag || (!tagged && !busy);
  if (!sawTag && finished) {
    while (slice.length && !slice[slice.length - 1].trim()) slice.pop();
    if (slice.length && looksLikePrompt(slice[slice.length - 1], beforePrompt)) {
      slice.pop();
    }
  }

  // Drop empty lines at edges; format up to maxChars preserving newlines.
  while (slice.length && !slice[0].trim()) slice.shift();
  while (slice.length && !slice[slice.length - 1].trim()) slice.pop();

  const rawOut = slice.map((l) => l.trim()).filter(Boolean).join("\n");
  const output = formatSpeechSnippet(rawOut, maxChars);
  return { finished, exitCode, output };
}
