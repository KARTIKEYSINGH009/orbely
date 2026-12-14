// Phase 4 governed organisational memory. Pure ranking, prompt
// context, and validation; no database access. Facts carry
// provenance and are never silently edited (corrections supersede).
// Only active, workspace-visible facts may reach an agent prompt;
// leaders-only facts are excluded here and at the query.

import { titleSimilarity } from "@/lib/memory";

export type MemoryFact = {
  id: string;
  fact: string;
  source_type: string;
  visibility: string;
  status: string;
  created_at: string;
  created_by_member_id: string | null;
  supersedes_id: string | null;
  correction_note: string | null;
};

export type RankedMemoryFact = {
  fact: MemoryFact;
  score: number;
};

const MEMORY_HEADER =
  "Workspace memory (facts recorded by your team; they may be wrong or outdated, and the task instructions win on any conflict):";

// Rank active workspace facts against the task text. Zero overlap
// returns empty on purpose: irrelevant memory is noise that can
// distract the model from the actual task.
export function rankFactsForTask(
  facts: MemoryFact[],
  taskText: string,
  limit = 5
): RankedMemoryFact[] {
  if (!taskText.trim() || limit <= 0) return [];
  const scored: RankedMemoryFact[] = [];
  for (const fact of facts) {
    if (fact.status !== "active" || fact.visibility !== "workspace") {
      continue;
    }
    const score = titleSimilarity(taskText, fact.fact);
    if (score > 0) scored.push({ fact, score });
  }
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.fact.created_at.localeCompare(a.fact.created_at);
  });
  return scored.slice(0, limit);
}

function formatDateYmd(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  return date.toISOString().slice(0, 10);
}

// Prompt block with provenance per fact. Whole lines drop when they
// would exceed maxChars, so facts are never cut mid-sentence; a
// single oversized first fact is truncated with an ellipsis marker.
export function buildMemoryContext(
  ranked: RankedMemoryFact[],
  maxChars = 1600
): string | null {
  if (ranked.length === 0) return null;
  const lines: string[] = [MEMORY_HEADER];
  let currentLength = MEMORY_HEADER.length;

  for (let i = 0; i < ranked.length; i++) {
    const { fact } = ranked[i];
    const provenance = `(source: ${fact.source_type}, recorded ${formatDateYmd(fact.created_at)})`;
    const fullLine = `- ${fact.fact} ${provenance}`;
    const candidateLength = currentLength + 1 + fullLine.length;

    if (candidateLength <= maxChars) {
      lines.push(fullLine);
      currentLength = candidateLength;
      continue;
    }

    if (i === 0) {
      const suffix = `... ${provenance}`;
      const availableForFact =
        maxChars - (currentLength + 1 + 2 + suffix.length);
      if (availableForFact > 0) {
        const truncatedFact = fact.fact
          .slice(0, availableForFact)
          .trimEnd();
        lines.push(`- ${truncatedFact}${suffix}`);
      } else {
        const fallbackRoom = Math.max(10, maxChars - currentLength - 1);
        const clipped = fullLine
          .slice(0, Math.max(1, fallbackRoom - 3))
          .trimEnd();
        lines.push(`${clipped}...`);
      }
    }
    break;
  }

  return lines.join("\n");
}

export function validateFactInput(
  raw: string
): { ok: true; fact: string } | { ok: false; error: string } {
  const normalized = raw.trim().replace(/\s+/g, " ");
  if (normalized.length === 0) {
    return { ok: false, error: "Fact cannot be empty." };
  }
  if (normalized.length > 2000) {
    return { ok: false, error: "Fact must be 2000 characters or fewer." };
  }
  return { ok: true, fact: normalized };
}
