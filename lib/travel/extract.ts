import { getGateway, type AgentGateway } from "@/lib/agent/gateway";
import { loadPromptTemplate, renderPrompt } from "@/lib/agent/prompts";
import { VaultStore } from "@/lib/vault/store";
import { searchRegions, regionsById } from "./catalog";
import { eventSource, publishCandidates } from "./store";

/** Fail-open for event saving, fail-closed for footprints. No AI result is a visit. */
export async function extractTravel(
  store: VaultStore,
  date: string,
  id: string,
  gateway?: AgentGateway,
) {
  try {
    const source = await eventSource(store, date, id);
    if (!source) return;
    const event = JSON.parse(source.text);
    if (event.start > new Date().toISOString().slice(0, 10)) return;
    const template = await loadPromptTemplate(store, "travel-extract");
    let raw = "";
    for await (const chunk of (gateway ?? getGateway()).chat(
      `travel:${id}:${source.version}`,
      renderPrompt(template, { eventText: source.text })
    )) {
      raw += chunk;
      if (raw.length > 50000) return;
    }
    const match = /^\s*(?:```json\s*)?(\[[\s\S]*\])(?:\s*```)?\s*$/.exec(raw);
    if (!match) return;
    const values = JSON.parse(match[1]);
    if (!Array.isArray(values)) return;
    const candidates = [];
    const text = `${event.title ?? ""}\n${event.note ?? ""}`;
    for (const v of values.slice(0, 10)) {
      if (
        !v ||
        v.actual !== true ||
        v.self !== true ||
        typeof v.evidence !== "string" ||
        !v.evidence.trim() ||
        !text.includes(v.evidence)
      )
        continue;
      if (
        /(计划|打算|想去|希望|明年|明天|准备去|没去|未去|没有去|plan to|want to|wish to|will visit)/i.test(
          text,
        )
      )
        continue;
      const matches =
        typeof v.regionId === "string"
          ? [regionsById.get(v.regionId)].filter(Boolean)
          : typeof v.region === "string"
            ? searchRegions(
                `${v.region} ${typeof v.country === "string" ? v.country : ""}`,
              )
            : [];
      if (matches.length !== 1 || !matches[0]) continue;
      candidates.push({
        regionId: matches[0].id,
        evidence: v.evidence,
        date: v.date === event.start ? event.start : "",
      });
    }
    await publishCandidates(store, source, candidates);
  } catch {
    // AI disabled/unavailable/malformed or vault switched: the event remains saved.
  }
}
